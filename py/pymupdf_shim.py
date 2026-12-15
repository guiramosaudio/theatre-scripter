"""Substituto mínimo do PyMuPDF para rodar o importador do Theatre Scripter no navegador.

Os dados de cada PDF são extraídos antes, em JavaScript (pdf.js), e registrados
em DOCS[caminho] no formato do "rawdict" do PyMuPDF.
"""
import base64 as _b64
import json as _json

TEXT_PRESERVE_LIGATURES = 1
TEXT_PRESERVE_WHITESPACE = 2
TEXT_PRESERVE_IMAGES = 4
TEXT_INHIBIT_SPACES = 8
TEXT_DEHYPHENATE = 16
TEXT_PRESERVE_SPANS = 32
TEXT_MEDIABOX_CLIP = 64
TEXT_CID_FOR_UNKNOWN_UNICODE = 128
__version__ = "1.28.2-shim"
VersionBind = __version__

DOCS = {}


def register(path, data):
    if isinstance(data, (str, bytes)):
        data = _json.loads(data)
    DOCS[path] = data


class Point:
    def __init__(self, x=0.0, y=0.0):
        if not isinstance(x, (int, float)):
            x, y = x[0], x[1]
        self.x, self.y = float(x), float(y)

    def __iter__(self):
        return iter((self.x, self.y))

    def __getitem__(self, i):
        return (self.x, self.y)[i]

    def __repr__(self):
        return f"Point({self.x}, {self.y})"


class Rect:
    def __init__(self, *a):
        if len(a) == 1:
            a = tuple(a[0])
        if len(a) == 2:
            a = (a[0][0], a[0][1], a[1][0], a[1][1])
        if not a:
            a = (0, 0, 0, 0)
        self.x0, self.y0, self.x1, self.y1 = (float(v) for v in a)

    width = property(lambda s: abs(s.x1 - s.x0))
    height = property(lambda s: abs(s.y1 - s.y0))
    tl = property(lambda s: Point(s.x0, s.y0))
    br = property(lambda s: Point(s.x1, s.y1))
    top_left = tl
    bottom_right = br
    is_empty = property(lambda s: s.x0 >= s.x1 or s.y0 >= s.y1)
    is_infinite = property(lambda s: False)

    def get_area(self, *a):
        return self.width * self.height

    def contains(self, o):
        if isinstance(o, Point) or (isinstance(o, (tuple, list)) and len(o) == 2):
            x, y = o[0], o[1]
            return self.x0 <= x < self.x1 and self.y0 <= y < self.y1
        o = Rect(o)
        return self.x0 <= o.x0 and self.y0 <= o.y0 and o.x1 <= self.x1 and o.y1 <= self.y1

    __contains__ = contains

    def intersects(self, o):
        o = Rect(o)
        return not (o.x1 <= self.x0 or o.x0 >= self.x1 or o.y1 <= self.y0 or o.y0 >= self.y1)

    def intersect(self, o):
        o = Rect(o)
        self.x0, self.y0 = max(self.x0, o.x0), max(self.y0, o.y0)
        self.x1, self.y1 = min(self.x1, o.x1), min(self.y1, o.y1)
        return self

    def include_rect(self, o):
        o = Rect(o)
        self.x0, self.y0 = min(self.x0, o.x0), min(self.y0, o.y0)
        self.x1, self.y1 = max(self.x1, o.x1), max(self.y1, o.y1)
        return self

    def __or__(self, o):
        return Rect(self).include_rect(o)

    def __and__(self, o):
        return Rect(self).intersect(o)

    def __iter__(self):
        return iter((self.x0, self.y0, self.x1, self.y1))

    def __getitem__(self, i):
        return (self.x0, self.y0, self.x1, self.y1)[i]

    def __len__(self):
        return 4

    def __eq__(self, o):
        try:
            return tuple(self) == tuple(Rect(o))
        except Exception:
            return False

    def __hash__(self):
        return hash(tuple(self))

    def __bool__(self):
        return not self.is_empty

    def __repr__(self):
        return f"Rect({self.x0}, {self.y0}, {self.x1}, {self.y1})"


IRect = Rect


class Pixmap:
    """Não rasteriza aqui: guarda um marcador que o JavaScript troca pela imagem real."""

    def __init__(self, page, dpi, clip):
        self._page, self._dpi = page, dpi or 72
        self._clip = Rect(clip) if clip is not None else Rect(page.rect)
        z = self._dpi / 72
        self.width = int(round(self._clip.width * z))
        self.height = int(round(self._clip.height * z))
        self.w, self.h = self.width, self.height
        self.n = 3
        self.samples = b""

    def tobytes(self, output="png", jpg_quality=95):
        c = self._clip
        tag = f"TSPIX|{self._page.number}|{c.x0:.3f}|{c.y0:.3f}|{c.x1:.3f}|{c.y1:.3f}|{self._dpi}|{output}|{jpg_quality}"
        return tag.encode("ascii")


class Annot:
    pass


class Page:
    def __init__(self, doc, index):
        self.parent = doc
        self.number = index
        self._d = doc._data["pages"][index]
        self.rect = Rect(0, 0, self._d["width"], self._d["height"])
        self.mediabox = self.cropbox = self.rect
        self.rotation = 0

    def bound(self):
        return Rect(self.rect)

    def get_text(self, option="text", flags=None, clip=None, sort=False, **kw):
        if option in ("rawdict", "dict"):
            blocks = []
            for b in self._d["blocks"]:
                lines = []
                for ln in b["lines"]:
                    spans = []
                    for sp in ln["spans"]:
                        s = {
                            "size": sp["size"], "flags": sp["flags"], "font": sp["font"],
                            "color": sp["color"], "ascender": 0.9, "descender": -0.2,
                            "alpha": 255, "char_flags": 16,
                        }
                        chars = [{"c": c["c"], "bbox": tuple(c["bbox"]), "origin": tuple(c["origin"])} for c in sp["chars"]]
                        if chars:
                            s["origin"] = chars[0]["origin"]
                            xs = [c["bbox"] for c in chars]
                            s["bbox"] = (min(x[0] for x in xs), min(x[1] for x in xs), max(x[2] for x in xs), max(x[3] for x in xs))
                        if option == "rawdict":
                            s["chars"] = chars
                        else:
                            s["text"] = "".join(c["c"] for c in chars)
                        spans.append(s)
                    lines.append({"spans": spans, "wmode": 0, "dir": tuple(ln["dir"]), "bbox": tuple(ln["bbox"])})
                blocks.append({"type": 0, "number": len(blocks), "bbox": tuple(b["bbox"]), "lines": lines})
            return {"width": self.rect.width, "height": self.rect.height, "blocks": blocks}
        if option == "text":
            out = []
            for b in self._d["blocks"]:
                for ln in b["lines"]:
                    out.append("".join(c["c"] for sp in ln["spans"] for c in sp["chars"]))
            return "\n".join(out) + ("\n" if out else "")
        if option in ("words", "blocks"):
            return []
        raise ValueError("get_text: opção não suportada: " + str(option))

    def get_drawings(self, extended=False):
        out = []
        for d in self._d["drawings"]:
            r = Rect(d["rect"])
            out.append({
                "rect": r, "fill": tuple(d["fill"]) if d.get("fill") else None,
                "color": tuple(d["color"]) if d.get("color") else None,
                "type": "f" if d.get("fill") else "s", "items": [], "width": 1.0,
                "fill_opacity": 1.0, "stroke_opacity": 1.0, "even_odd": False,
            })
        return out

    def get_images(self, full=False):
        return [(i + 1, 0, 0, 0, 8, "DeviceRGB", "", f"Im{i}", "DCTDecode") for i, _ in enumerate(self._d["images"])]

    def get_image_rects(self, item, transform=False):
        xref = item[0] if isinstance(item, (tuple, list)) else item
        try:
            return [Rect(self._d["images"][int(xref) - 1])]
        except (IndexError, ValueError, TypeError):
            return []

    def get_pixmap(self, matrix=None, dpi=None, colorspace=None, clip=None, alpha=False, annots=True, **kw):
        return Pixmap(self, dpi, clip)

    def annots(self, types=None):
        return iter(())

    def first_annot(self):
        return None

    def get_label(self):
        return self._d.get("label") or ""

    def get_contents(self):
        return []


class Document:
    def __init__(self, filename=None, stream=None, filetype=None, **kw):
        self.name = filename or ""
        if filename is None and stream is None:
            self._data = {"pages": []}
        else:
            if filename not in DOCS:
                raise RuntimeError(f"no such file: '{filename}'")
            self._data = DOCS[filename]
        self.is_closed = False
        self.metadata = {}
        self.is_pdf = True
        self.needs_pass = False
        self.is_encrypted = False

    page_count = property(lambda s: len(s._data["pages"]))

    def __len__(self):
        return self.page_count

    def __getitem__(self, i):
        n = self.page_count
        if i < 0:
            i += n
        if not 0 <= i < n:
            raise IndexError("page not in document")
        return Page(self, i)

    def load_page(self, i=0):
        return self[i]

    def __iter__(self):
        for i in range(self.page_count):
            yield Page(self, i)

    def pages(self, start=0, stop=None, step=1):
        for i in range(start, self.page_count if stop is None else stop, step):
            yield Page(self, i)

    def close(self):
        self.is_closed = True

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()

    def xref_object(self, xref, compressed=False):
        return ""

    def insert_pdf(self, *a, **kw):
        pass

    def update_stream(self, *a, **kw):
        pass

    def get_toc(self, simple=True):
        return []

    def get_page_labels(self):
        return []


open = Document
Matrix = lambda *a: a  # noqa: E731
