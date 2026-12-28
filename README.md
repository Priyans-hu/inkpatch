# inkpatch

A PDF editor that runs on your own machine. Click a line of text, patch it, save a new copy.

## Run

Needs [uv](https://docs.astral.sh/uv/) and Node 20.19+. Tested on macOS (fallback fonts come from `/System/Library/Fonts`).

    (cd web && npm install && npm run build)   # once, and after UI changes
    uv run --python 3.13 server.py             # http://127.0.0.1:8765

For UI work, keep the server running and use `npm run dev` in `web/`.
The UI is React with [shadcn/ui](https://ui.shadcn.com); fonts and icons are bundled, nothing loads from a CDN.

## Features

- Edit, delete and add text, using the PDF's own font where possible
- Find and replace; quick jumps to emails, phones, dates, links and amounts
- Highlight, boxes (recolourable), images
- Rotate and delete pages, undo and redo, password-protected PDFs
- Every save and download is a new file with its own dates and ID; originals are never modified

## Tools panel

- Redact (patterns, any word, an area, or one line): content is removed, not just covered
- Privacy check: metadata, comments, attachments, scripts, invisible and covered text
- Merge, extract and drag-to-reorder pages; move and resize boxes and images
- Sign (draw or type), fill form fields, watermark
- OCR (macOS Vision, needs `swiftc`), tables to CSV, compare, compress, password

## Limits

- No text reflow. Scanned pages have no editable text.
- A letter missing from the embedded font switches that line to a lookalike.
- Editing a visible link does not change its target.
- A filled box hides content but does not remove it.

## Test

    uv run --python 3.13 test_server.py [some.pdf]
    uv run --python 3.13 test_tools.py

Saved copies go to `saved/`. Uses [PyMuPDF](https://pymupdf.readthedocs.io/) (AGPL-3.0).

## Licence

AGPL-3.0 (see `LICENSE`). PDF handling uses PyMuPDF, which is AGPL-3.0.
