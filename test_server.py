# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["pymupdf>=1.24.10"]
# ///
"""Run: uv run test_server.py [some.pdf]  (the input is only read)."""

import base64
import shutil
import sys
import tempfile
from pathlib import Path
from collections import Counter

import fitz

import server


def make_sample():
    doc = fitz.open()
    for rotation in (0, 90):
        page = doc.new_page()
        page.draw_rect(fitz.Rect(40, 40, 400, 140), color=None, fill=(0.8, 0.9, 1))
        for i, line in enumerate(["Line one stays", "Invoice total $100", "Line three stays"]):
            page.insert_text((50, 70 + i * 11), line, fontsize=11)
        page.draw_line((50, 84), (300, 84))
        page.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(50, 72, 200, 82), "uri": "https://example.com"})
        page.set_rotation(rotation)
    return doc.tobytes()


def session(data):
    return server.open_upload(data, "sample.pdf", "")["id"]


def edit(sid, page, old, new):
    s = server.docs[sid]
    seg = next(x for x in server.segments(s.doc[page]) if x["text"] == old)
    return server.apply_action(s, {"action": "edit", "page": page, "segment": seg["id"], "oldText": old, "text": new})


sid = session(make_sample())
for p in (0, 1):
    edit(sid, p, "Invoice total $100", "Invoice total ₹250")
s = server.docs[sid]
for page in s.doc:
    text = page.get_text()
    assert "₹250" in text and "$100" not in text, text
    assert "Line one stays" in text and "Line three stays" in text, text
    assert len(page.get_links()) == 1
    assert len(page.get_drawings()) == 2
server.apply_action(s, {"action": "undo"})
assert "$100" in s.doc[1].get_text()
server.apply_action(s, {"action": "redo"})
assert "₹250" in s.doc[1].get_text()
server.apply_action(s, {"action": "replaceAll", "find": "stays", "replace": "kept", "matchCase": False})
assert "stays" not in s.doc[0].get_text() and "Line one kept" in s.doc[0].get_text()
server.apply_action(s, {"action": "add", "page": 1, "x": 100, "y": 300, "text": "Added here", "size": 12,
                        "color": "#ff0000", "bold": False, "italic": False})
added = next(x for x in server.page_info(s.doc[1])["segments"] if x["text"] == "Added here")
assert abs(added["box"][0] - 100) < 5 and added["box"][2] - added["box"][0] > added["box"][3] - added["box"][1], added
assert fitz.open("pdf", s.output()).page_count == 2
red = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 40, 20), False)
red.set_rect(red.irect, (255, 0, 0))
red.set_rect(fitz.IRect(0, 0, 20, 20), (0, 255, 0))  # left half green, to check it stays upright
png = base64.b64encode(red.tobytes("png")).decode()
for p in (0, 1):  # page 1 is rotated
    server.apply_action(s, {"action": "image", "page": p, "rect": [100, 400, 180, 440], "data": png})
    server.apply_action(s, {"action": "box", "page": p, "rect": [300, 400, 360, 440], "color": "#0000ff",
                            "fill": "#ffff00", "width": 2})
    pix = s.doc[p].get_pixmap()
    assert pix.pixel(110, 420) == (0, 255, 0) and pix.pixel(170, 420) == (255, 0, 0), (p, pix.pixel(110, 420))
    assert pix.pixel(330, 420) == (255, 255, 0) and pix.pixel(300, 420) == (0, 0, 255), (p, pix.pixel(330, 420))
    box = next(x for x in server.boxes(s.doc[p]) if x["kind"] == "box")
    assert abs(box["box"][0] - 300) < 3 and box["fill"] == "#ffff00" and box["color"] == "#0000ff", box
    server.apply_action(s, {"action": "editBox", "page": p, "box": box["id"], "color": "#ff0000", "fill": "#00ff00", "width": 4})
    pix = s.doc[p].get_pixmap()
    assert pix.pixel(330, 420) == (0, 255, 0) and pix.pixel(301, 420) == (255, 0, 0), (p, pix.pixel(330, 420))
edit(sid, 0, "Line one kept", "Line one again")
assert s.doc[0].get_pixmap().pixel(170, 420) == (255, 0, 0)
assert len([x for x in server.boxes(s.doc[0]) if x["kind"] == "box"]) == 1, "box lost by a text edit"
assert len([x for x in server.boxes(fitz.open("pdf", s.output())[0]) if x["kind"] == "box"]) == 1, "box lost on save"
server.apply_action(s, {"action": "deleteBox", "page": 0, "box": next(x for x in server.boxes(s.doc[0]) if x["kind"] == "box")["id"]})
assert not [x for x in server.boxes(s.doc[0]) if x["kind"] == "box"]
server.SAVED = Path(tempfile.mkdtemp(dir="."))
first, second = server.save_new("a.pdf", b"1"), server.save_new("a.pdf", b"2")
assert first != second and first.read_bytes() == b"1" and second.read_bytes() == b"2"
shutil.rmtree(server.SAVED)
old = fitz.open("pdf", make_sample())
old.set_metadata({"title": "Keep me", "creationDate": "D:20200101000000", "modDate": "D:20200101000000"})
sid = session(old.tobytes())
before = fitz.open("pdf", server.docs[sid].doc.tobytes())
new = fitz.open("pdf", server.docs[sid].output())
assert new.metadata["title"] == "Keep me"
assert new.metadata["creationDate"] == new.metadata["modDate"] > "D:2026", new.metadata
first_id = lambda d: d.xref_get_key(-1, "ID")[1].split(">")[0]
assert first_id(new) != first_id(before)
print("synthetic: OK")

if len(sys.argv) > 1:
    original = open(sys.argv[1], "rb").read()
    sid = session(original)
    s = server.docs[sid]
    segs = server.segments(s.doc[0])
    chars = lambda t: Counter("".join(t.split()))
    before, failures, fallbacks = chars(s.doc[0].get_text()), [], 0
    for i, seg in enumerate(segs):
        s.doc = fitz.open("pdf", original)
        new = seg["text"][::-1].strip()
        fallbacks += "lookalike" in edit(sid, 0, seg["text"], new)
        lost = (before - chars(seg["text"]) + chars(new)) - chars(s.doc[0].get_text())
        if lost:
            failures.append((seg["text"], dict(lost)))
    print(f"{sys.argv[1]}: edited {len(segs)} runs, {len(failures)} damaged neighbours, {fallbacks} font fallbacks")
    for f in failures[:8]:
        print("  ", f)
