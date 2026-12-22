# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["pymupdf>=1.24.10"]
# ///
import base64
import shutil

import fitz

import server
import tools


def sample():
    doc = fitz.open()
    for n in range(2):
        page = doc.new_page()
        for i, line in enumerate([f"Page {n + 1} heading", "Mail jane@example.com today", "PAN ABCDE1234F", "Keep this line"]):
            page.insert_text((50, 70 + i * 13), line, fontsize=11)
    return doc


def open_doc(doc):
    return server.docs[server.open_upload(doc.tobytes(), "t.pdf", "")["id"]]


def do(s, **data):
    return server.apply_action(s, data)


def ask(s, tool, **data):
    return tools.query(s, tool, data, s.output, server.new_name)


b64 = lambda data: base64.b64encode(data).decode()
s = open_doc(sample())

# redaction removes text and keeps neighbours
assert len(ask(s, "matches", kinds=["email", "pan"], text="")["matches"]) == 4
do(s, action="redact", kinds=["email", "pan"], text="")
text = fitz.open("pdf", s.output())[0].get_text()
assert "jane@" not in text and "ABCDE1234F" not in text and "Keep this line" in text and "Page 1 heading" in text, text
do(s, action="undo")
assert "jane@" in s.doc[0].get_text()

# pages
do(s, action="reorder", order=[1, 0])
assert "Page 2" in s.doc[0].get_text()
do(s, action="merge", data=b64(sample().tobytes()))
assert s.doc.page_count == 4
part = fitz.open("pdf", base64.b64decode(ask(s, "extract", pages="1,3-4")["data"]))
assert part.page_count == 3

# images move and resize, and are flattened on export; rotated page stays upright
pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 40, 20), False)
pix.set_rect(pix.irect, (255, 0, 0))
pix.set_rect(fitz.IRect(0, 0, 20, 20), (0, 255, 0))
for number in (0, 1):
    if number:
        do(s, action="rotatePage", page=number)
    do(s, action="image", page=number, rect=[100, 300, 180, 340], data=b64(pix.tobytes("png")))
    shape = next(x for x in server.boxes(s.doc[number]) if x["kind"] == "image")
    do(s, action="move", page=number, shape=shape["id"], rect=[200, 400, 360, 480])
    out = fitz.open("pdf", s.output())[number]
    shot = out.get_pixmap()
    assert not list(out.annots()), "image not flattened"
    assert shot.pixel(220, 440) == (0, 255, 0) and shot.pixel(340, 440) == (255, 0, 0), (number, shot.pixel(220, 440))

# privacy
dirty = sample()
dirty.set_metadata({"author": "Jane", "title": "Secret"})
dirty.embfile_add("a.txt", b"hello")
dirty[0].add_text_annot((300, 300), "a comment")
dirty[0].draw_rect(fitz.Rect(45, 85, 250, 100), fill=(0, 0, 0))
s = open_doc(dirty)
report = ask(s, "privacy")
keys = [i["key"] for i in report["items"]]
assert {"metadata", "comments", "attachments"} <= set(keys) and report["covered"] > 5, report
do(s, action="sanitize", keys=keys)
assert ask(s, "privacy")["items"] == [], ask(s, "privacy")

# compare, watermark, compress, protect, tables
s = open_doc(sample())
changed = sample()
changed[0].insert_text((50, 300), "extra words")
assert ask(s, "compare", data=b64(changed.tobytes()))["pages"][0]["changes"][0]["was"] == "extra words"
do(s, action="watermark", text="DRAFT", color="#ff0000", opacity=0.3)
assert "DRAFT" in s.doc[1].get_text()
assert ask(s, "compress", level="small")["data"]
assert fitz.open("pdf", base64.b64decode(ask(s, "protect", password="pass1234")["data"])).needs_pass
grid = fitz.open()
page = grid.new_page()
for y in (50, 70, 90):
    page.draw_line((50, y), (250, y))
for x in (50, 150, 250):
    page.draw_line((x, 50), (x, 90))
for i, word in enumerate(["name", "qty", "pen", "=2+2"]):
    page.insert_text((60 + 100 * (i % 2), 64 + 20 * (i // 2)), word)
csv_text = base64.b64decode(ask(open_doc(grid), "tables")["data"]).decode("utf-8-sig")
assert "pen" in csv_text and "'=2+2" in csv_text, csv_text

# forms
form = fitz.open()
page = form.new_page()
widget = fitz.Widget()
widget.field_type, widget.field_name, widget.rect = fitz.PDF_WIDGET_TYPE_TEXT, "name", fitz.Rect(50, 50, 250, 70)
page.add_widget(widget)
s = open_doc(form)
field = server.page_info(s.doc[0])["fields"][0]
do(s, action="field", page=0, field=field["id"], value="Jane")
assert server.page_info(fitz.open("pdf", s.output())[0])["fields"][0]["value"] == "Jane"

# OCR on an image-only page
if shutil.which("swiftc"):
    source = fitz.open()
    source.new_page().insert_text((60, 100), "Scanned hello world", fontsize=28)
    scan = fitz.open()
    scan.new_page().insert_image(scan[0].rect, pixmap=source[0].get_pixmap(dpi=150))
    s = open_doc(scan)
    do(s, action="ocr")
    assert "hello" in s.doc[0].get_text().lower(), s.doc[0].get_text()
    print("ocr: OK")
print("tools: OK")
