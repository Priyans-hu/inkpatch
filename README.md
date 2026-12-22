# inkpatch

A PDF editor that runs on your own machine. Click a line of text, patch it, save a new copy.

## Run

Needs [uv](https://docs.astral.sh/uv/). Tested on macOS (fallback fonts come from `/System/Library/Fonts`).

    uv run --python 3.13 server.py   # http://127.0.0.1:8765

## Features

- Edit, delete and add text, using the PDF's own font where possible
- Find and replace; quick jumps to emails, phones, dates, links and amounts
- Highlight, boxes (recolourable), images
- Rotate and delete pages, undo and redo, password-protected PDFs
- Every save and download is a new file with its own dates and ID; originals are never modified

## Limits

- No text reflow. Scanned pages have no editable text.
- A letter missing from the embedded font switches that line to a lookalike.
- Editing a visible link does not change its target.
- A filled box hides content but does not remove it.

## Test

    uv run --python 3.13 test_server.py [some.pdf]

Saved copies go to `saved/`. Uses [PyMuPDF](https://pymupdf.readthedocs.io/) (AGPL-3.0).
