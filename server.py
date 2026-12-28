# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["pymupdf>=1.24.10"]
# ///
"""Local PDF editor. Run: uv run server.py  ->  http://127.0.0.1:8765"""

import json
import re
import threading
import uuid
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

import fitz

import tools
from fonts import original_font

HOST, PORT = "127.0.0.1", 8765
ROOT = Path(__file__).parent
SAVED = ROOT / "saved"
WEB = (ROOT / "web" / "dist").resolve()
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2"}
# tried in order: Helvetica has the rupee sign, Arial Unicode has most scripts
SYSTEM_FONTS = Path("/System/Library/Fonts")
UNICODE_FONTS = [SYSTEM_FONTS / f for f in ("Helvetica.ttc", "Supplemental/Arial Unicode.ttf")]
MAX_BYTES = 100 * 1024 * 1024
UNDO_LIMIT = 30
BOX_TAG = "pdf-editor-box"

docs = {}
lock = threading.Lock()  # PyMuPDF is not thread-safe


def mark_as_new(doc):
    """Own dates and ID for the copy. Title, author, creator etc. are kept."""
    now = fitz.get_pdf_now()
    doc.set_metadata(doc.metadata | {"creationDate": now, "modDate": now})
    doc.del_xml_metadata()  # XMP would still carry the original's dates and ID
    new_id = uuid.uuid4().hex.upper()
    doc.xref_set_key(-1, "ID", f"[<{new_id}><{new_id}>]")


class Session:
    def __init__(self, name, doc):
        self.name, self.doc = name, doc
        self.undo, self.redo = [], []
        self.images = {}
        self.version = 0

    def snapshot(self):
        self.undo.append(self.doc.tobytes())
        del self.undo[:-UNDO_LIMIT]
        self.redo.clear()

    def restore(self, source, target):
        if not source:
            raise ValueError("Nothing to undo" if source is self.undo else "Nothing to redo")
        target.append(self.doc.tobytes())
        self.doc = fitz.open("pdf", source.pop())

    def output(self):
        copy = fitz.open("pdf", self.doc.tobytes())
        tools.flatten_images(self, copy)
        copy.subset_fonts()  # system fonts are embedded whole otherwise
        mark_as_new(copy)
        return copy.tobytes(garbage=4, deflate=True, no_new_id=True)


# ---------- reading ----------

def segments(page):
    """Text runs: adjacent same-style spans on a line are merged into one unit."""
    out = []
    flags = fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES & ~fitz.TEXT_PRESERVE_LIGATURES
    for b_no, block in enumerate(page.get_text("dict", flags=flags)["blocks"]):
        for l_no, line in enumerate(block.get("lines", [])):
            run = None
            for s in line["spans"]:
                style = (s["font"], round(s["size"], 1), s["color"], s["flags"] & 18)
                if run and run["style"] == style and abs(s["bbox"][0] - run["bbox"][2]) < s["size"] * 0.6:
                    gap = s["bbox"][0] - run["bbox"][2]
                    if gap > s["size"] * 0.15 and not run["text"].endswith(" ") and not s["text"].startswith(" "):
                        run["text"] += " "
                    run["text"] += s["text"]
                    run["bbox"] |= fitz.Rect(s["bbox"])
                    continue
                run = {
                    "style": style,
                    "text": s["text"],
                    "bbox": fitz.Rect(s["bbox"]),
                    "origin": fitz.Point(s["origin"]),
                    "font": s["font"],
                    "size": s["size"],
                    "color": "#%06x" % s["color"],
                    "bold": bool(s["flags"] & 16) or "bold" in s["font"].lower(),
                    "italic": bool(s["flags"] & 2) or "italic" in s["font"].lower(),
                    "serif": bool(s["flags"] & 4) or "roman" in s["font"].lower(),
                    "mono": bool(s["flags"] & 8),
                    "dir": line["dir"],
                    "line": (b_no, l_no),
                }
                out.append(run)
    out = [r for r in out if r["text"].strip()]
    for i, r in enumerate(out):
        r["id"] = i
    return out


def page_info(page):
    segs = [
        {k: s[k] for k in ("id", "text", "size", "color", "bold", "italic", "font")}
        | {"box": list(s["bbox"] * page.rotation_matrix)}
        for s in segments(page)
    ]
    return {"width": page.rect.width, "height": page.rect.height, "segments": segs, "boxes": boxes(page),
            "fields": tools.fields(page)}


def hex_colour(values):
    return "#" + "".join(f"{round(v * 255):02x}" for v in values) if values and len(values) == 3 else None


def boxes(page):
    """Movable shapes: our boxes and placed images."""
    out = []
    for a in page.annots():
        title = a.info["title"]
        if title not in (BOX_TAG, tools.IMAGE_TAG):
            continue
        shape = {"id": a.xref, "kind": "box" if title == BOX_TAG else "image",
                 "box": list(a.rect * page.rotation_matrix), "color": None, "fill": None, "width": 0}
        if title == BOX_TAG:
            shape |= {"color": hex_colour(a.colors["stroke"]), "fill": hex_colour(a.colors["fill"]),
                      "width": max(a.border.get("width", 0), 0)}
        out.append(shape)
    return out


def style_box(annot, data):
    width = float(data["width"])
    stroke = rgb(data["color"]) if width > 0 else []
    fill = rgb(data["fill"]) if data.get("fill") else []
    if not stroke and not fill:
        raise ValueError("Give the box a border or a fill")
    annot.set_border(width=width)
    annot.set_colors(stroke=stroke, fill=fill)
    annot.update()


def doc_info(sid):
    s = docs[sid]
    return {
        "id": sid,
        "name": s.name,
        "version": s.version,
        "canUndo": bool(s.undo),
        "canRedo": bool(s.redo),
        "pages": [page_info(p) for p in s.doc],
    }


# ---------- writing ----------

def rgb(value):
    n = int(value.lstrip("#"), 16)
    return ((n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255)


def covers(font, text):
    for c in text:
        if c.isspace():
            continue
        if not font.has_glyph(ord(c)) or font.glyph_bbox(ord(c)).is_empty:
            return False
    return True


def base14(st):
    family = "cour" if st["mono"] else "tiro" if st["serif"] else "helv"
    variants = {
        "helv": ("helv", "hebo", "heit", "hebi"),
        "tiro": ("tiro", "tibo", "tiit", "tibi"),
        "cour": ("cour", "cobo", "coit", "cobi"),
    }[family]
    return variants[int(st["bold"]) + 2 * int(st["italic"])]


def pick_font(doc, page, st, text):
    """Original embedded font if it has every glyph, else a lookalike, else a Unicode font."""
    wanted = st.get("font")
    if wanted and not st.get("restyled"):
        font = original_font(doc, page, wanted, text)
        if font:
            return "orig", None, font, False
        for xref, ext, _type, basefont, *_ in page.get_fonts(full=True):
            if basefont.split("+")[-1] != wanted or ext == "n/a":
                continue
            buf = doc.extract_font(xref)[3]
            if not buf:
                continue
            try:
                font = fitz.Font(fontbuffer=buf)
            except Exception:
                continue
            if covers(font, text):
                return f"E{xref}", buf, font, False
    lookalike = bool(wanted) and not st.get("restyled")
    name = base14(st)
    if all(ord(c) < 256 for c in text):
        return name, None, fitz.Font(name), lookalike
    family = "Courier New" if st["mono"] else "Times New Roman" if st["serif"] else "Arial"
    style = " ".join(w for w, on in (("Bold", st["bold"]), ("Italic", st["italic"])) if on)
    styled = SYSTEM_FONTS / "Supplemental" / f"{family} {style}".strip()
    for i, path in enumerate([styled.parent / f"{styled.name}.ttf", *UNICODE_FONTS]):
        if path.exists():
            buf = path.read_bytes()
            font = fitz.Font(fontbuffer=buf)
            if covers(font, text):
                if i and st["bold"]:  # generic fallback is regular weight: thicken it
                    return f"FuniB{i}", buf, font, lookalike
                return f"Funi{i}{int(st['serif'])}{int(st['mono'])}{int(st['bold'])}{int(st['italic'])}", buf, font, lookalike
    raise ValueError("No available font can draw some of these characters")


def angle_of(direction):
    x, y = direction
    if abs(x) >= abs(y):
        return 0 if x >= 0 else 180
    return 90 if y < 0 else 270


def fix_text_layer(doc, xref):
    """Fonts that share one glyph for space/NBSP and hyphen/soft hyphen copy out as the wrong one."""
    kind, value = doc.xref_get_key(xref, "ToUnicode")
    if kind != "xref":
        return
    ref = int(value.split()[0])
    cmap = doc.xref_stream(ref)
    fixed = re.sub(rb"(?m)^(<\w{4}>) <00a0>$", rb"\1 <0020>", cmap)
    fixed = re.sub(rb"(?m)^(<\w{4}>) <00ad>$", rb"\1 <002d>", fixed)
    if fixed != cmap:
        doc.update_stream(ref, fixed)


def put_text(page, origin, text, font_choice, size, color, angle):
    name, buf, font, _fallback = font_choice
    if name == "orig":
        return font.draw(page, origin, text, size, rgb(color), angle)
    if buf:
        fix_text_layer(page.parent, page.insert_font(fontname=name, fontbuffer=buf))
    bold = {"render_mode": 2, "border_width": 0.03, "fill": rgb(color)} if name.startswith("FuniB") else {}
    page.insert_text(origin, text, fontname=name, fontsize=size, color=rgb(color), rotate=angle, **bold)


def fitted_size(page, seg, others, text, font, size):
    """Shrink (down to 75%) only when the new text would hit the next run or the page edge."""
    if angle_of(seg["dir"]) != 0:
        return size, False
    limit = (page.rect * page.derotation_matrix).x1 - 8
    for o in others:
        if o["id"] != seg["id"] and o["bbox"].x0 >= seg["bbox"].x1 - 1:
            if o["bbox"].y0 < seg["origin"].y - 2 < o["bbox"].y1:
                limit = min(limit, o["bbox"].x0 - 2)
    room = max(limit - seg["origin"].x, seg["bbox"].width)
    width = font.text_length(text, fontsize=size)
    if width <= room + 0.5:
        return size, False
    scaled = max(size * room / width, size * 0.75)
    return scaled, font.text_length(text, fontsize=scaled) > room + 0.5


def erase_rect(seg):
    """A thin band through the glyphs, so tight neighbouring lines are not removed."""
    b, o, size = seg["bbox"], seg["origin"], seg["size"]
    lo, hi, pad = size * 0.2, size * 0.4, min(0.5, size * 0.05)
    angle = angle_of(seg["dir"])
    if angle == 0:
        return fitz.Rect(b.x0 + pad, o.y - hi, b.x1 - pad, o.y - lo)
    if angle == 180:
        return fitz.Rect(b.x0 + pad, o.y + lo, b.x1 - pad, o.y + hi)
    if angle == 90:
        return fitz.Rect(o.x - hi, b.y0 + pad, o.x - lo, b.y1 - pad)
    return fitz.Rect(o.x + lo, b.y0 + pad, o.x + hi, b.y1 - pad)


def rewrite(doc, page, changes):
    """changes: list of (segment, new_text, style_overrides)."""
    everything = segments(page)
    links = page.get_links()
    jobs, warnings = [], set()
    for seg, text, over in changes:
        st = {**seg, **over}
        st["restyled"] = any(k in over and over[k] != seg[k] for k in ("bold", "italic"))
        if text:
            choice = pick_font(doc, page, st, text)
            size, overflow = fitted_size(page, seg, everything, text, choice[2], float(st["size"]))
            if choice[3]:
                warnings.add("original font lacks some characters, used a lookalike")
            if overflow:
                warnings.add("new text is longer than the space, check for overlap")
            jobs.append((seg["origin"], text, choice, size, st["color"], angle_of(seg["dir"])))
        page.add_redact_annot(erase_rect(seg), fill=False)
    page.apply_redactions(
        images=fitz.PDF_REDACT_IMAGE_NONE,
        graphics=fitz.PDF_REDACT_LINE_ART_NONE,
    )
    for job in jobs:
        put_text(page, *job)
    remaining = [fitz.Rect(l["from"]) for l in page.get_links()]
    for link in links:
        if fitz.Rect(link["from"]) not in remaining:
            link.pop("xref", None)
            link.pop("id", None)
            page.insert_link(link)
    return warnings


def find_segment(page, data):
    for seg in segments(page):
        if seg["id"] == data["segment"] and seg["text"] == data["oldText"]:
            return seg
    raise ValueError("The page changed, click the text again")


def replace_all(s, data):
    find, repl = data["find"], data["replace"]
    if not find:
        raise ValueError("Type something to find")
    pattern = re.compile(re.escape(find), 0 if data.get("matchCase") else re.IGNORECASE)
    total, warnings = 0, set()
    for page in s.doc:
        changes = []
        for seg in segments(page):
            new, n = pattern.subn(lambda _: repl, seg["text"])
            if n:
                total += n
                changes.append((seg, new, {}))
        if changes:
            warnings |= rewrite(s.doc, page, changes)
    if not total:
        raise ValueError(f"'{find}' not found")
    return total, warnings


def apply_action(s, data):
    action = data["action"]
    if action in ("undo", "redo"):
        if action == "undo":
            s.restore(s.undo, s.redo)
        else:
            s.restore(s.redo, s.undo)
        return ""
    before = s.doc.tobytes()
    redo_before = list(s.redo)
    s.snapshot()
    try:
        message = mutate(s, data)
    except Exception:
        s.doc = fitz.open("pdf", before)
        s.undo.pop()
        s.redo = redo_before
        raise
    return message


def mutate(s, data):
    action = data["action"]
    if action == "replaceAll":
        total, warnings = replace_all(s, data)
        return "; ".join([f"Replaced {total}", *warnings])
    if action in ("redact", "sanitize", "watermark", "ocr", "reorder", "merge", "field", "move"):
        return tools.mutate(s, data)
    page = s.doc[data["page"]]
    if action == "edit":
        seg = find_segment(page, data)
        over = {k: data[k] for k in ("size", "color", "bold", "italic") if k in data}
        return "; ".join(rewrite(s.doc, page, [(seg, data["text"], over)]))
    if action == "highlight":
        seg = find_segment(page, data)
        page.add_highlight_annot(seg["bbox"])
    elif action == "add":
        if not data["text"].strip():
            raise ValueError("Type some text first")
        st = {"bold": data["bold"], "italic": data["italic"], "serif": False, "mono": False}
        choice = pick_font(s.doc, page, st, data["text"])
        point = fitz.Point(data["x"], data["y"]) * page.derotation_matrix
        put_text(page, point, data["text"], choice, float(data["size"]), data["color"], page.rotation)
    elif action in ("box", "image"):
        rect = (fitz.Rect(data["rect"]) * page.derotation_matrix).normalize()
        if rect.width < 2 or rect.height < 2:
            raise ValueError("Too small, drag a larger area")
        if action == "box":
            annot = page.add_rect_annot(rect)
            annot.set_info(title=BOX_TAG)
            style_box(annot, data)
        else:
            tools.add_image(s, page, rect, data["data"])
    elif action in ("editBox", "deleteBox"):
        annot = page.load_annot(data["box"])
        if action == "editBox":
            style_box(annot, data)
        else:
            page.delete_annot(annot)
    elif action == "rotatePage":
        page.set_rotation((page.rotation + 90) % 360)
    elif action == "deletePage":
        if s.doc.page_count == 1:
            raise ValueError("Cannot delete the only page")
        s.doc.delete_page(data["page"])
    else:
        raise ValueError("Unknown action")
    return ""


# ---------- http ----------

def open_upload(body, name, password):
    doc = fitz.open(stream=body, filetype="pdf")
    if doc.needs_pass:
        if not password or not doc.authenticate(password):
            return {"needsPassword": True}
        doc = fitz.open("pdf", doc.tobytes(encryption=fitz.PDF_ENCRYPT_NONE))
    sid = uuid.uuid4().hex
    docs[sid] = Session(name, doc)
    return doc_info(sid)


def new_name(name):
    return f"{Path(name).stem}-edited-{datetime.now():%Y%m%d-%H%M%S}.pdf"


def save_new(name, data):
    """Always a fresh file: nothing that already exists is ever overwritten."""
    SAVED.mkdir(exist_ok=True)
    path, n = SAVED / new_name(name), 2
    while True:
        try:
            with path.open("xb") as handle:
                handle.write(data)
            return path
        except FileExistsError:
            path, n = SAVED / f"{Path(new_name(name)).stem}-{n}.pdf", n + 1


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, code, body, ctype="application/json", headers=()):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in headers:
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def local_only(self):
        # blocks DNS-rebinding reads from other sites
        return self.headers.get("Host") in (f"{HOST}:{PORT}", f"localhost:{PORT}")

    def send_web(self, path):
        """Files of the built UI, and nothing outside its folder."""
        file = (WEB / (path.lstrip("/") or "index.html")).resolve()
        if file.is_relative_to(WEB) and file.is_file() and file.suffix in TYPES:
            return self.send(200, file.read_bytes(), TYPES[file.suffix])
        if path == "/":
            return self.send(503, b"UI not built. Run: cd web && npm install && npm run build", "text/plain")
        self.send(404, {"error": "not found"})

    def do_GET(self):
        url = urlparse(self.path)
        parts = url.path.strip("/").split("/")
        if not self.local_only():
            return self.send(403, {"error": "forbidden"})
        if parts[0] not in ("page", "download"):
            return self.send_web(url.path)
        try:
            with lock:
                if parts[0] == "page":
                    s = docs[parts[1]]
                    zoom = min(float(parse_qs(url.query).get("zoom", ["2"])[0]), 5)
                    png = s.doc[int(parts[2])].get_pixmap(matrix=fitz.Matrix(zoom, zoom)).tobytes("png")
                    return self.send(200, png, "image/png")
                if parts[0] == "download":
                    s = docs[parts[1]]
                    filename = quote(new_name(s.name))
                    return self.send(200, s.output(), "application/pdf",
                                     [("Content-Disposition", f"attachment; filename*=UTF-8''{filename}")])
        except (KeyError, IndexError):
            return self.send(404, {"error": "File not open any more, upload it again"})
        self.send(404, {"error": "not found"})

    def do_POST(self):
        url = urlparse(self.path)
        parts = url.path.strip("/").split("/")
        # the custom header cannot be sent cross-origin without a preflight, which we never allow
        if not self.local_only() or self.headers.get("X-Editor") != "1":
            return self.send(403, {"error": "forbidden"})
        length = int(self.headers.get("Content-Length", 0))
        if length > MAX_BYTES:
            return self.send(413, {"error": "File is larger than 100 MB"})
        body = self.rfile.read(length)
        try:
            with lock:
                if parts[0] == "upload":
                    name = parse_qs(url.query).get("name", ["document.pdf"])[0]
                    password = unquote(self.headers.get("X-Password", ""))
                    return self.send(200, open_upload(body, Path(name).name, password))
                sid = parts[1]
                s = docs[sid]
                if parts[0] == "action":
                    message = apply_action(s, json.loads(body))
                    s.version += 1
                    return self.send(200, doc_info(sid) | {"message": message})
                if parts[0] == "tool":
                    return self.send(200, tools.query(s, parts[2], json.loads(body or b"{}"), s.output, new_name))
                if parts[0] == "save":
                    return self.send(200, {"path": str(save_new(s.name, s.output()))})
        except KeyError:
            return self.send(404, {"error": "File not open any more, upload it again"})
        except Exception as e:
            return self.send(400, {"error": str(e)})
        self.send(404, {"error": "not found"})


if __name__ == "__main__":
    print(f"PDF editor: http://{HOST}:{PORT}")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
