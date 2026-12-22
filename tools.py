"""Redaction, privacy clean-up, forms, pages, OCR, compare, export."""

import base64
import csv
import difflib
import io
import json
import re
import subprocess
import tempfile
from pathlib import Path

import fitz

ROOT = Path(__file__).parent
IMAGE_TAG = "pdf-editor-image"
PATTERNS = {
    "email": r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+",
    "phone": r"(?<!\w)\+?\d[\d ()-]{8,}\d(?!\w)",
    "card": r"(?<!\d)(?:\d[ -]?){12,15}\d(?!\d)",
    "aadhaar": r"(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)",
    "pan": r"\b[A-Z]{5}\d{4}[A-Z]\b",
}
FORM_TYPES = {
    fitz.PDF_WIDGET_TYPE_TEXT: "text",
    fitz.PDF_WIDGET_TYPE_CHECKBOX: "checkbox",
    fitz.PDF_WIDGET_TYPE_COMBOBOX: "choice",
    fitz.PDF_WIDGET_TYPE_LISTBOX: "choice",
}


def decode_pdf(data):
    doc = fitz.open(stream=base64.b64decode(data), filetype="pdf")
    if doc.needs_pass:
        raise ValueError("That PDF is password protected. Open and save it here first.")
    return doc


def view_rect(page, rect):
    return (fitz.Rect(rect) * page.derotation_matrix).normalize()


# ---------- images that can be moved: stamps while editing, flattened on export ----------

def upright(data, rotation):
    """Pre-rotate so the picture looks upright on a rotated page."""
    if not rotation:
        return data
    pix = fitz.Pixmap(data)
    w, h = (pix.height, pix.width) if rotation in (90, 270) else (pix.width, pix.height)
    canvas = fitz.open()
    page = canvas.new_page(width=w, height=h)
    page.insert_image(page.rect, stream=data, rotate=rotation)
    return page.get_pixmap(alpha=True).tobytes("png")


def add_image(session, page, rect, data):
    data = upright(base64.b64decode(data), page.rotation)
    annot = page.add_stamp_annot(rect, stamp=data)
    annot.set_info(title=IMAGE_TAG)
    annot.update()
    session.images[annot.xref] = data


def flatten_images(session, doc):
    for page in doc:
        for annot in [a for a in page.annots() if a.info["title"] == IMAGE_TAG]:
            data = session.images.get(annot.xref)
            if data:
                page.wrap_contents()
                page.insert_image(annot.rect, stream=data)
                page.delete_annot(annot)


# ---------- forms ----------

def fields(page):
    out = []
    for w in page.widgets() or []:
        kind = FORM_TYPES.get(w.field_type)
        if not kind:
            continue
        value = w.field_value
        if kind == "checkbox":
            value = value not in (False, None, "", "Off")
        options = [o[0] if isinstance(o, (list, tuple)) else o for o in w.choice_values or []]
        out.append({"id": w.xref, "name": w.field_name, "type": kind, "value": value,
                    "options": options, "box": list(w.rect * page.rotation_matrix)})
    return out


def fill_field(page, data):
    for widget in page.widgets():
        if widget.xref == data["field"]:
            widget.field_value = data["value"]
            widget.update()
            return
    raise ValueError("Form field not found")


# ---------- redaction ----------

def pattern_for(data):
    parts = [PATTERNS[k] for k in data.get("kinds", [])]
    if data.get("text", "").strip():
        parts.append(re.escape(data["text"].strip()))
    if not parts:
        raise ValueError("Pick something to redact")
    return re.compile("|".join(f"(?:{p})" for p in parts), re.IGNORECASE)


def find_matches(doc, data):
    """[(page number, [rects], matched text)]"""
    pattern, out = pattern_for(data), []
    for page in doc:
        seen = {m.group(0).strip() for m in pattern.finditer(page.get_text())}
        for text in sorted(seen, key=len, reverse=True):
            rects = page.search_for(text)
            if rects:
                out.append((page.number, rects, text))
    return out


def black_out(page, rects, shrink):
    """Remove text, image pixels, annotations, links and form fields under each rect."""
    for rect in rects:
        cut = fitz.Rect(rect)
        if shrink:  # keep the lines above and below
            cut.y0 += rect.height * 0.25
            cut.y1 -= rect.height * 0.2
        for annot in [a for a in page.annots() if a.rect.intersects(cut)]:
            page.delete_annot(annot)
        for widget in [w for w in page.widgets() or [] if w.rect.intersects(cut)]:
            page.delete_widget(widget)
        for link in [l for l in page.get_links() if l["from"].intersects(cut)]:
            page.delete_link(link)
        page.add_redact_annot(cut, fill=False)
    page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_PIXELS)
    page.wrap_contents()
    for rect in rects:
        page.draw_rect(rect, color=None, fill=(0, 0, 0))


def redact(doc, data):
    if data.get("areas"):
        for area in data["areas"]:
            page = doc[area["page"]]
            black_out(page, [view_rect(page, area["rect"])], area.get("line", False))
        return "Redacted. The content underneath is removed from saved copies."
    matches = find_matches(doc, data)
    if not matches:
        raise ValueError("Nothing matched")
    by_page = {}
    for number, rects, _ in matches:
        by_page.setdefault(number, []).extend(rects)
    for number, rects in by_page.items():
        black_out(doc[number], rects, True)
    message = f"Redacted {sum(len(r) for r in by_page.values())} places"
    pattern = pattern_for(data)
    if any(pattern.search(p.get_text()) for p in doc):
        message += "; some matches remain (split across lines?), redact them by area"
    hidden = " ".join([*map(str, doc.metadata.values()), *(t[1] for t in doc.get_toc())])
    if pattern.search(hidden):
        message += "; also found in document details or bookmarks, run the privacy check"
    return message


# ---------- privacy ----------

def privacy_report(doc):
    personal = {k: v for k, v in doc.metadata.items() if k in ("title", "author", "subject", "keywords") and v}
    comments = invisible = covered = scripts = 0
    for page in doc:
        comments += sum(1 for a in page.annots() if not a.info["title"].startswith("pdf-editor"))
        fills = [(d["seqno"], d["rect"]) for d in page.get_drawings()
                 if d.get("fill") is not None and (d.get("fill_opacity") or 1) >= 1]
        for span in page.get_texttrace():
            box = fitz.Rect(span["bbox"])
            centre = (box.tl + box.br) / 2
            if span["type"] == 3 or span["opacity"] == 0:
                invisible += len(span["chars"])
            elif any(seq > span["seqno"] and centre in rect for seq, rect in fills):
                covered += len(span["chars"])
    for xref in range(1, doc.xref_length()):
        scripts += doc.xref_get_key(xref, "S")[1] == "/JavaScript"
    items = [
        ("metadata", "Title, author, subject, keywords", ", ".join(f"{k}: {v}" for k, v in personal.items())),
        ("xmp", "Extended (XMP) metadata", "present" if doc.get_xml_metadata() else ""),
        ("comments", "Comments and annotations", comments or ""),
        ("attachments", "Attached files", doc.embfile_count() or ""),
        ("javascript", "Scripts", scripts or ""),
        ("hidden", "Invisible text (includes OCR layers)", f"{invisible} characters" if invisible else ""),
    ]
    return {
        "items": [{"key": k, "label": label, "found": str(found)} for k, label, found in items if found],
        "covered": covered,
    }


def sanitize(doc, keys):
    if not keys:
        raise ValueError("Nothing selected")
    if "metadata" in keys:
        doc.set_metadata(doc.metadata | {"title": "", "author": "", "subject": "", "keywords": ""})
    if "comments" in keys:
        for page in doc:
            for annot in [a for a in page.annots() if not a.info["title"].startswith("pdf-editor")]:
                page.delete_annot(annot)
    doc.scrub(attached_files="attachments" in keys, embedded_files="attachments" in keys,
              javascript="javascript" in keys, hidden_text="hidden" in keys, xml_metadata="xmp" in keys,
              clean_pages=False, metadata=False, redactions=False, remove_links=False,
              reset_fields=False, reset_responses=False, thumbnails=False)


# ---------- pages ----------

def watermark(doc, data):
    text = data["text"].strip()
    if not text:
        raise ValueError("Type the watermark text")
    font = fitz.Font("hebo")
    colour = tuple(int(data["color"][i:i + 2], 16) / 255 for i in (1, 3, 5))
    for page in doc:
        size = min(page.rect.width * 0.95 / font.text_length(text, 1), 120)
        centre = fitz.Point(page.rect.width / 2, page.rect.height / 2) * page.derotation_matrix
        start = centre - (font.text_length(text, size) / 2, -size * 0.35)
        page.wrap_contents()
        page.insert_text(start, text, fontname="hebo", fontsize=size, color=colour,
                         fill_opacity=float(data["opacity"]), morph=(centre, fitz.Matrix(45 + page.rotation)))


def ocr_binary():
    binary = ROOT / ".bin" / "ocr"
    source = ROOT / "ocr.swift"
    if not binary.exists() or binary.stat().st_mtime < source.stat().st_mtime:
        binary.parent.mkdir(exist_ok=True)
        try:
            subprocess.run(["swiftc", "-O", str(source), "-o", str(binary)], check=True, capture_output=True, timeout=300)
        except (OSError, subprocess.SubprocessError):
            raise ValueError("OCR needs Apple's command line tools: xcode-select --install")
    return str(binary)


def ocr(doc):
    """Add an invisible text layer to pages that have none."""
    pages = [p for p in doc if not p.get_text().strip()]
    if not pages:
        raise ValueError("Every page already has searchable text")
    font, words = fitz.Font("helv"), 0
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        for page in pages:
            image = Path(tmp) / f"{page.number}.png"
            page.get_pixmap(dpi=220).save(image)
            run = subprocess.run([ocr_binary(), str(image)], check=True, capture_output=True, timeout=120)
            page.wrap_contents()
            for line in json.loads(run.stdout):
                width, height = line["w"] * page.rect.width, line["h"] * page.rect.height
                length = font.text_length(line["text"], 1)
                if not length:
                    continue
                point = fitz.Point(line["x"] * page.rect.width, line["y"] * page.rect.height + height * 0.8)
                page.insert_text(point * page.derotation_matrix, line["text"], fontname="helv",
                                 fontsize=width / length, render_mode=3, rotate=page.rotation)
                words += len(line["text"].split())
    if not words:
        raise ValueError("No text recognised")
    return f"OCR added {words} searchable words (copy and search, the picture is unchanged)"


def mutate(session, data):
    """Undoable actions. Returns a message."""
    doc, action = session.doc, data["action"]
    if action == "redact":
        return redact(doc, data)
    if action == "sanitize":
        sanitize(doc, data["keys"])
        return "Removed. Save or download to get the cleaned copy."
    if action == "watermark":
        watermark(doc, data)
    elif action == "ocr":
        return ocr(doc)
    elif action == "reorder":
        if sorted(data["order"]) != list(range(doc.page_count)):
            raise ValueError("Bad page order")
        doc.select(data["order"])
    elif action == "merge":
        other = decode_pdf(data["data"])
        doc.insert_pdf(other)
        return f"Added {other.page_count} pages at the end"
    elif action == "field":
        fill_field(doc[data["page"]], data)
    elif action == "move":
        page = doc[data["page"]]
        annot = page.load_annot(data["shape"])
        annot.set_rect(view_rect(page, data["rect"]))
        annot.update()
    else:
        raise ValueError("Unknown action")
    return ""


# ---------- read-only reports and exports ----------

def page_numbers(spec, count):
    out = []
    for part in spec.replace(" ", "").split(","):
        match = re.fullmatch(r"(\d+)(?:-(\d+))?", part)
        if not match:
            raise ValueError("Use pages like 1-3,5")
        first, last = int(match[1]), int(match[2] or match[1])
        if not 1 <= first <= last <= count:
            raise ValueError(f"Pages must be between 1 and {count}")
        out.extend(range(first - 1, last))
    return out


def as_file(name, data, mime="application/pdf"):
    return {"name": name, "mime": mime, "data": base64.b64encode(data).decode()}


def compare(doc, other):
    pages = []
    for number in range(max(doc.page_count, other.page_count)):
        mine = doc[number].get_text("words") if number < doc.page_count else []
        theirs = other[number].get_text("words") if number < other.page_count else []
        changes = []
        matcher = difflib.SequenceMatcher(a=[w[4] for w in theirs], b=[w[4] for w in mine], autojunk=False)
        for tag, i1, i2, j1, j2 in matcher.get_opcodes():
            if tag == "equal":
                continue
            matrix = doc[number].rotation_matrix if number < doc.page_count else None
            changes.append({
                "was": " ".join(w[4] for w in theirs[i1:i2]),
                "now": " ".join(w[4] for w in mine[j1:j2]),
                "boxes": [list(fitz.Rect(w[:4]) * matrix) for w in mine[j1:j2]],
            })
        if changes:
            pages.append({"page": number, "changes": changes})
    return {"pages": pages}


def tables_csv(doc):
    out, count = io.StringIO(), 0
    writer = csv.writer(out)
    for page in doc:
        for table in page.find_tables().tables:
            count += 1
            writer.writerow([f"# page {page.number + 1}, table {count}"])
            for row in table.extract():
                # a leading =+-@ would run as a formula in a spreadsheet
                writer.writerow(["'" + c if c and c[0] in "=+-@" else c for c in row])
            writer.writerow([])
    if not count:
        raise ValueError("No tables found")
    return out.getvalue().encode("utf-8-sig"), count


def query(session, name, data, output, new_name):
    doc = session.doc
    if name == "privacy":
        return privacy_report(doc)
    if name == "matches":
        return {"matches": [
            {"page": n, "text": text, "boxes": [list(r * doc[n].rotation_matrix) for r in rects]}
            for n, rects, text in find_matches(doc, data)
        ]}
    if name == "compare":
        return compare(doc, decode_pdf(data["data"]))
    stem = Path(new_name(session.name)).stem
    if name == "tables":
        body, count = tables_csv(doc)
        return as_file(f"{stem}.csv", body, "text/csv") | {"note": f"{count} table(s) exported"}
    if name == "extract":
        source, part = fitz.open("pdf", output()), fitz.open()
        for number in page_numbers(data["pages"], source.page_count):
            part.insert_pdf(source, from_page=number, to_page=number)
        return as_file(f"{stem}-pages.pdf", part.tobytes(garbage=4, deflate=True))
    if name == "compress":
        full = output()
        small = fitz.open("pdf", full)
        dpi, quality = (150, 75) if data.get("level") == "medium" else (96, 55)
        small.rewrite_images(dpi_threshold=dpi + 10, dpi_target=dpi, quality=quality)
        small.subset_fonts()
        body = small.tobytes(garbage=4, deflate=True, use_objstms=1, no_new_id=True)
        body = min(body, full, key=len)
        return as_file(f"{stem}-small.pdf", body) | {
            "note": f"{len(full) / 1024:.0f} KB to {len(body) / 1024:.0f} KB"}
    if name == "protect":
        if len(data.get("password", "")) < 4:
            raise ValueError("Use at least 4 characters")
        locked = fitz.open("pdf", output())
        body = locked.tobytes(garbage=4, deflate=True, encryption=fitz.PDF_ENCRYPT_AES_256,
                              user_pw=data["password"], owner_pw=data["password"])
        return as_file(f"{stem}-protected.pdf", body) | {"note": "Protected with AES-256"}
    raise ValueError("Unknown tool")
