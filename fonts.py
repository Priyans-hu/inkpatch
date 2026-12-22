"""Write new text with a font already inside the PDF (Type0 / Identity-H subsets, e.g. LaTeX, Word)."""

import math
import re


def _resolve(doc, xref, key):
    kind, value = doc.xref_get_key(xref, key)
    if kind == "xref":
        return doc.xref_object(int(value.split()[0]), compressed=True)
    return value


def _to_unicode(cmap):
    out = {}
    hexes = lambda s: re.findall(r"<([0-9A-Fa-f]+)>", s)
    decode = lambda h: bytes.fromhex(h).decode("utf-16-be", "ignore")
    for block in re.findall(r"beginbfchar(.*?)endbfchar", cmap, re.S):
        pairs = hexes(block)
        for cid, uni in zip(pairs[::2], pairs[1::2]):
            out.setdefault(decode(uni), int(cid, 16))
    for block in re.findall(r"beginbfrange(.*?)endbfrange", cmap, re.S):
        for lo, hi, dest in re.findall(r"<(\w+)>\s*<(\w+)>\s*(<\w+>|\[.*?\])", block, re.S):
            for i, cid in enumerate(range(int(lo, 16), int(hi, 16) + 1)):
                if dest.startswith("["):
                    out.setdefault(decode(hexes(dest)[i]), cid)
                else:
                    first = decode(dest[1:-1])
                    out.setdefault(first[:-1] + chr(ord(first[-1]) + i), cid)
    return out


def _widths(array):
    tokens = re.findall(r"\[|\]|-?[\d.]+", array.strip()[1:-1])
    out, i = {}, 0
    while i < len(tokens):
        first = int(tokens[i])
        if tokens[i + 1] == "[":
            end = tokens.index("]", i + 2)
            for n, w in enumerate(tokens[i + 2:end]):
                out[first + n] = float(w)
            i = end + 1
        else:
            for cid in range(first, int(tokens[i + 1]) + 1):
                out[cid] = float(tokens[i + 2])
            i += 3
    return out


class Original:
    def __init__(self, doc, xref):
        self.xref = xref
        cmap_ref = doc.xref_get_key(xref, "ToUnicode")[1]
        self.cids = _to_unicode(doc.xref_stream(int(cmap_ref.split()[0])).decode("latin-1"))
        child = int(re.search(r"(\d+) 0 R", _resolve(doc, xref, "DescendantFonts")).group(1))
        widths = _resolve(doc, child, "W")
        self.widths = _widths(widths) if widths.startswith("[") else {}
        default = doc.xref_get_key(child, "DW")[1]
        self.default = float(default) if default != "null" else 1000.0

    def covers(self, text):
        return all(c.isspace() or c in self.cids for c in text)

    def text_length(self, text, fontsize):
        units = sum(
            self.widths.get(self.cids[c], self.default) if c in self.cids else 333 for c in text
        )
        return units * fontsize / 1000

    def draw(self, page, origin, text, size, color, angle):
        doc = page.parent
        parts, run = [], ""
        for c in text:
            if c in self.cids:
                run += f"{self.cids[c]:04X}"
            else:  # TeX fonts have no space glyph: move the cursor instead
                parts.append(f"<{run}> -333")
                run = ""
        parts.append(f"<{run}>")
        name = f"EdF{self.xref}"
        _add_font_resource(doc, page.xref, name, self.xref)
        point = origin * ~page.transformation_matrix
        cos, sin = round(math.cos(math.radians(angle))), round(math.sin(math.radians(angle)))
        stream = (
            f"q BT /{name} {size:.3f} Tf {' '.join(f'{v:.3f}' for v in color)} rg "
            f"{cos} {sin} {-sin} {cos} {point.x:.3f} {point.y:.3f} Tm [{' '.join(parts)}] TJ ET Q\n"
        )
        page.wrap_contents()
        new = doc.get_new_xref()
        doc.update_object(new, "<<>>")
        doc.update_stream(new, stream.encode())
        refs = " ".join(f"{x} 0 R" for x in [*page.get_contents(), new])
        doc.xref_set_key(page.xref, "Contents", f"[{refs}]")


def _add_font_resource(doc, page_xref, name, font_xref):
    xref, path = page_xref, ""
    for key in ("Resources", "Font"):
        kind, value = doc.xref_get_key(xref, path + key)
        if kind == "xref":
            xref, path = int(value.split()[0]), ""
        elif kind == "dict" or key == "Font":
            path += key + "/"
        else:
            raise ValueError("inherited resources")
    doc.xref_set_key(xref, path + name, f"{font_xref} 0 R")


def original_font(doc, page, wanted, text):
    for xref, _ext, kind, basefont, _res, encoding, *_ in page.get_fonts(full=True):
        if kind != "Type0" or encoding != "Identity-H" or basefont.split("+")[-1].removesuffix("-Identity-H") != wanted:
            continue
        try:
            if doc.xref_get_key(page.xref, "Resources")[0] == "null":
                return None
            font = Original(doc, xref)
        except Exception:
            continue
        if font.covers(text):
            return font
    return None
