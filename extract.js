// Lê um PDF com pdf.js e produz, por página, a estrutura que o importador
// original (PyMuPDF "rawdict" + get_drawings + imagens) espera.
// Funciona no navegador e no Node (recebe o módulo pdfjs como parâmetro).

const BOLD_RE = /bold|black|heavy|semibold|demibold|extrabold|ultrabold|[-,]?bd\b/i;
const ITALIC_RE = /italic|oblique|[-,]it\b/i;
const SERIF_RE = /times|georgia|garamond|serif(?!.*sans)|roman|minion|palatino|cambria|book ?antiqua|courier/i;
const MONO_RE = /courier|mono|consol/i;

function mul(m, n) { // m x n  (PDF row-vector convention)
  return [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const arr6 = (a) => [a[0], a[1], a[2], a[3], a[4], a[5]];
const hexToInt = (h) => (typeof h === 'string' && h[0] === '#') ? parseInt(h.slice(1, 7), 16) : 0;
const hexToRgb = (h) => { const v = hexToInt(h); return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]; };

export async function extractPdf(pdfjs, data, onProgress) {
  const task = pdfjs.getDocument({ data, isEvalSupported: false, fontExtraProperties: true, standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.2.108/standard_fonts/' });
  const doc = await task.promise;
  const OPS = pdfjs.OPS;
  const pages = [];
  let labels = null;
  try { labels = await doc.getPageLabels(); } catch { labels = null; }
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const ol = await page.getOperatorList();
    pages.push(processPage(page, vp, ol, OPS, labels ? labels[i - 1] || '' : ''));
    page.cleanup();
    if (onProgress) onProgress(i, doc.numPages);
  }
  await task.destroy();
  return { pages };
}

function fontInfo(page, name, cache) {
  if (cache[name]) return cache[name];
  let fo = null;
  try { fo = page.commonObjs.get(name); } catch { fo = null; }
  const full = (fo && fo.name) || name || '';
  let asc = fo && typeof fo.ascent === 'number' ? fo.ascent : 0.9;
  let desc = fo && typeof fo.descent === 'number' ? fo.descent : -0.2;
  if (!(asc > 0.3 && asc < 1.5)) asc = 0.9;
  if (!(desc < 0 && desc > -0.6)) desc = -0.2;
  const base = full.split('+').pop();
  let flags = 0;
  if (BOLD_RE.test(base) || (fo && (fo.bold || fo.black))) flags |= 16;
  if (ITALIC_RE.test(base) || (fo && fo.italic)) flags |= 2;
  if (SERIF_RE.test(base) && !/sans/i.test(base)) flags |= 4;
  if (MONO_RE.test(base)) flags |= 8;
  const fm = fo && fo.fontMatrix ? fo.fontMatrix : [0.001, 0, 0, 0.001, 0, 0];
  const isType3 = !!(fo && fo.isType3Font);
  return (cache[name] = { name: full, asc, desc, flags, fm, isType3 });
}

function processPage(page, vp, ol, OPS, label) {
  const W = vp.width, H = vp.height;
  const pageM = arr6(vp.transform); // user space -> MuPDF page space (y para baixo)
  const fonts = {};
  const chars = []; // {c, x0,y0,x1,y1, ox,oy, dir:[dx,dy], size, font, flags, color}
  const drawings = [];
  const images = [];

  let gs = { ctm: [1, 0, 0, 1, 0, 0], fill: '#000000', stroke: '#000000', font: null, size: 0, cs: 0, ws: 0, hs: 1, lead: 0, rise: 0, mode: 0 };
  const stack = [];
  let tm = [1, 0, 0, 1, 0, 0], tlm = [1, 0, 0, 1, 0, 0];
  const clone = (g) => ({ ...g, ctm: g.ctm.slice() });

  const fn = ol.fnArray, args = ol.argsArray;
  for (let k = 0; k < fn.length; k++) {
    const op = fn[k], a = args[k];
    switch (op) {
      case OPS.save: stack.push(clone(gs)); break;
      case OPS.restore: if (stack.length) gs = stack.pop(); break;
      case OPS.transform: gs.ctm = mul(arr6(a), gs.ctm); break;
      case OPS.paintFormXObjectBegin:
        stack.push(clone(gs));
        if (a && a[0]) gs.ctm = mul(arr6(a[0]), gs.ctm);
        break;
      case OPS.paintFormXObjectEnd: if (stack.length) gs = stack.pop(); break;
      case OPS.setFillRGBColor: gs.fill = typeof a[0] === 'string' ? a[0] : rgbHex(a); break;
      case OPS.setStrokeRGBColor: gs.stroke = typeof a[0] === 'string' ? a[0] : rgbHex(a); break;
      case OPS.setFillGray: gs.fill = grayHex(a[0]); break;
      case OPS.setStrokeGray: gs.stroke = grayHex(a[0]); break;
      case OPS.setGState:
        for (const [key, val] of (a[0] || [])) {
          if (key === 'Font' && val) { gs.font = val[0]; gs.size = val[1]; }
        }
        break;
      case OPS.beginText: tm = [1, 0, 0, 1, 0, 0]; tlm = [1, 0, 0, 1, 0, 0]; break;
      case OPS.setFont: gs.font = a[0]; gs.size = a[1]; break;
      case OPS.setCharSpacing: gs.cs = a[0]; break;
      case OPS.setWordSpacing: gs.ws = a[0]; break;
      case OPS.setHScale: gs.hs = a[0] / 100; break;
      case OPS.setLeading: gs.lead = a[0]; break;
      case OPS.setTextRise: gs.rise = a[0]; break;
      case OPS.setTextRenderingMode: gs.mode = a[0]; break;
      case OPS.setTextMatrix: tm = arr6(a[0] && a[0].length === 6 ? a[0] : a); tlm = tm.slice(); break;
      case OPS.moveText: tlm = mul([1, 0, 0, 1, a[0], a[1]], tlm); tm = tlm.slice(); break;
      case OPS.setLeadingMoveText: gs.lead = -a[1]; tlm = mul([1, 0, 0, 1, a[0], a[1]], tlm); tm = tlm.slice(); break;
      case OPS.nextLine: tlm = mul([1, 0, 0, 1, 0, -gs.lead], tlm); tm = tlm.slice(); break;
      case OPS.nextLineShowText:
        tlm = mul([1, 0, 0, 1, 0, -gs.lead], tlm); tm = tlm.slice();
        tm = showText(a[0]); break;
      case OPS.nextLineSetSpacingShowText:
        gs.ws = a[0]; gs.cs = a[1];
        tlm = mul([1, 0, 0, 1, 0, -gs.lead], tlm); tm = tlm.slice();
        tm = showText(a[2]); break;
      case OPS.showText:
      case OPS.showSpacedText:
        tm = showText(a[0]); break;
      case OPS.constructPath: addPath(a); break;
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject:
      case OPS.paintJpegXObject: {
        const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => apply(pageM, ...apply(gs.ctm, x, y)));
        const r = bbox(pts);
        if (r[2] - r[0] > 1 && r[3] - r[1] > 1) images.push(r);
        break;
      }
      default: break;
    }
  }

  function showText(glyphs) {
    if (!gs.font || !glyphs) return tm;
    const f = fontInfo(page, gs.font, fonts);
    const fs = gs.size, hs = gs.hs;
    let m = tm;
    const visible = gs.mode !== 3 && gs.mode !== 7;
    for (const g of glyphs) {
      if (typeof g === 'number') { m = mul([1, 0, 0, 1, -g / 1000 * fs * hs, 0], m); continue; }
      if (!g) continue;
      const w = f.isType3 ? (g.width || 0) * f.fm[0] : (g.width || 0) / 1000;
      const adv = (w * fs + gs.cs + (g.isSpace ? gs.ws : 0)) * hs;
      if (visible) {
        const trm = mul([fs * hs, 0, 0, fs, 0, gs.rise], mul(m, gs.ctm));
        const full = mul(trm, pageM);
        const gw = w;
        const corners = [[0, f.desc], [gw, f.desc], [0, f.asc], [gw, f.asc]].map(([x, y]) => apply(full, x, y));
        const o = apply(full, 0, 0), e = apply(full, gw || 0.0001, 0);
        let dx = e[0] - o[0], dy = e[1] - o[1];
        const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
        const size = Math.hypot(full[2], full[3]);
        const b = bbox(corners);
        const uni = g.unicode != null ? g.unicode : '';
        const text = uni === '' && g.isSpace ? ' ' : uni;
        if (text !== '') {
          const cs = [...text];
          // ligaduras e glifos com várias letras: divide a largura
          const step = (b[2] - b[0]) / cs.length;
          cs.forEach((c, idx) => {
            const horiz = Math.abs(dx) >= Math.abs(dy);
            const cb = horiz && cs.length > 1 ? [b[0] + step * idx, b[1], b[0] + step * (idx + 1), b[3]] : b;
            chars.push({ c, b: cb, o, dir: [dx, dy], size, font: f.name, flags: f.flags, color: hexToInt(gs.fill) });
          });
        }
      }
      m = mul([1, 0, 0, 1, adv, 0], m);
    }
    return m;
  }

  function addPath(a) {
    const paintOp = a[0];
    const data = a[1] && a[1][0];
    if (!data) return;
    const fillOps = [OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke];
    const strokeOps = [OPS.stroke, OPS.closeStroke];
    const isFill = fillOps.includes(paintOp), isStroke = strokeOps.includes(paintOp) || paintOp === OPS.fillStroke || paintOp === OPS.eoFillStroke || paintOp === OPS.closeFillStroke || paintOp === OPS.closeEOFillStroke;
    if (!isFill && !isStroke) return;
    const pts = [];
    let i = 0;
    while (i < data.length) {
      const t = data[i];
      if (t === 0 || t === 1) { pts.push([data[i + 1], data[i + 2]]); i += 3; }
      else if (t === 2) { pts.push([data[i + 1], data[i + 2]], [data[i + 3], data[i + 4]], [data[i + 5], data[i + 6]]); i += 7; }
      else if (t === 3) { pts.push([data[i + 1], data[i + 2]], [data[i + 3], data[i + 4]]); i += 5; }
      else { i += 1; }
    }
    if (!pts.length) return;
    const r = bbox(pts.map(([x, y]) => apply(pageM, ...apply(gs.ctm, x, y))));
    drawings.push({ rect: r, fill: isFill ? hexToRgb(gs.fill) : null, color: isStroke ? hexToRgb(gs.stroke) : null });
  }

  return { width: W, height: H, label, blocks: buildLines(chars), drawings, images };
}

function rgbHex(a) {
  const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + h(a[0]) + h(a[1]) + h(a[2]);
}
function grayHex(g) { const v = Math.round((g > 1 ? g / 255 : g) * 255); return rgbHex([v, v, v]); }
function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}

// Agrupa caracteres em linhas (como o MuPDF): mesma direção, mesma linha de base
// e próximos uns dos outros. Dentro da linha, divide em spans por fonte/tamanho/cor.
function buildLines(chars) {
  const lines = [];
  let cur = null;
  for (const ch of chars) {
    if (cur) {
      const last = cur.chars[cur.chars.length - 1];
      const sameDir = Math.abs(ch.dir[0] - cur.dir[0]) < 0.02 && Math.abs(ch.dir[1] - cur.dir[1]) < 0.02;
      // distância perpendicular à linha de base e avanço ao longo dela
      const vx = ch.o[0] - cur.o[0], vy = ch.o[1] - cur.o[1];
      const perp = Math.abs(vx * -cur.dir[1] + vy * cur.dir[0]);
      const lastEnd = last.b;
      const gap = Math.abs(cur.dir[0]) >= Math.abs(cur.dir[1])
        ? (cur.dir[0] > 0 ? ch.b[0] - lastEnd[2] : lastEnd[0] - ch.b[2])
        : (cur.dir[1] > 0 ? ch.b[1] - lastEnd[3] : lastEnd[1] - ch.b[3]);
      const sz = Math.max(ch.size, last.size);
      if (sameDir && perp < sz * 0.3 && gap > -sz * 0.6 && gap < sz * 1.0) { cur.chars.push(ch); continue; }
    }
    cur = { chars: [ch], dir: ch.dir, o: ch.o };
    lines.push(cur);
  }
  const blocks = [];
  for (const ln of lines) {
    const spans = [];
    let sp = null;
    for (const ch of ln.chars) {
      if (!sp || sp.font !== ch.font || Math.abs(sp.size - ch.size) > 0.01 || sp.color !== ch.color || sp.flags !== ch.flags) {
        sp = { font: ch.font, size: round(ch.size), flags: ch.flags, color: ch.color, chars: [] };
        spans.push(sp);
      }
      sp.chars.push({ c: ch.c, bbox: ch.b.map(round), origin: ch.o.map(round) });
    }
    const all = ln.chars.map((c) => c.b);
    const b = [Math.min(...all.map((x) => x[0])), Math.min(...all.map((x) => x[1])), Math.max(...all.map((x) => x[2])), Math.max(...all.map((x) => x[3]))];
    const line = { bbox: b.map(round), dir: [round(ln.dir[0]), round(ln.dir[1])], wmode: 0, spans };
    blocks.push({ type: 0, bbox: line.bbox, lines: [line] });
  }
  return blocks;
}
const round = (v) => Math.round(v * 1000) / 1000;
