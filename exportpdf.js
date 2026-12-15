// Gera os PDFs "Roteiro de som" e "Snapshots" no navegador, seguindo os modelos
// Typst do app original (roteiro.typ e snapshots.typ).
import { PDFDocument, StandardFonts, rgb, LineCapStyle } from './vendor/pdf-lib.esm.min.js';

const CM = 28.3464567;
const A4 = [595.2756, 841.8898];

function hex(c, fallback = [0, 0, 0]) {
  if (typeof c !== 'string') return rgb(...fallback);
  let h = c.trim().replace('#', '');
  if (/^rgba?\(/i.test(c)) {
    const m = c.match(/[\d.]+/g) || [];
    return rgb((+m[0] || 0) / 255, (+m[1] || 0) / 255, (+m[2] || 0) / 255);
  }
  if (h.length === 3) h = h.split('').map((x) => x + x).join('');
  if (!/^[0-9a-f]{6}/i.test(h)) return rgb(...fallback);
  return rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
}
const luma = (v) => rgb(v / 255, v / 255, v / 255);
const isNone = (c) => c == null || c === '' || c === 'transparent' || c === 'none';

class Fonts {
  constructor(pdf) { this.pdf = pdf; this.cache = {}; this.ok = {}; }
  async init() {
    const names = {
      helv: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
      times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
      cour: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
    };
    for (const [k, list] of Object.entries(names)) this.cache[k] = await Promise.all(list.map((n) => this.pdf.embedFont(n)));
  }
  get(family, bold, italic) {
    const f = String(family || '').toLowerCase();
    const k = /courier|mono|consol/.test(f) ? 'cour' : /times|georgia|garamond|serif|roman|palatino|cambria|book/.test(f) && !/sans/.test(f) ? 'times' : 'helv';
    return this.cache[k][(bold ? 1 : 0) + (italic ? 2 : 0)];
  }
  // Troca caracteres que as fontes padrão do PDF não têm.
  clean(font, s) {
    let out = '';
    for (const ch of String(s)) {
      const key = font.name + ch;
      if (this.ok[key] === undefined) {
        try { font.encodeText(ch); this.ok[key] = ch; } catch { this.ok[key] = SUBST[ch] ?? (ch.normalize('NFD').replace(/[̀-ͯ]/g, '') || '?'); }
        if (this.ok[key] !== ch) { try { font.encodeText(this.ok[key]); } catch { this.ok[key] = '?'; } }
      }
      out += this.ok[key];
    }
    return out;
  }
}
const SUBST = { ' ': ' ', ' ': ' ', ' ': ' ', '‐': '-', '‑': '-', '−': '-', '→': '->', '←': '<-', '•': '•', '♪': '', '♫': '', '″': '"', '′': "'", '·': '·' };

// ---------------- texto com estilos: quebra em linhas ----------------
// run = {text, font, size, color, mark, italic?}
function layoutRuns(fonts, runs, width) {
  const lines = [];
  let line = { items: [], w: 0, h: 0, asc: 0 };
  const push = () => { lines.push(line); line = { items: [], w: 0, h: 0, asc: 0 }; };
  for (const r of runs) {
    const parts = String(r.text).split('\n');
    parts.forEach((part, pi) => {
      if (pi > 0) { if (!line.items.length) line.h = Math.max(line.h, r.size); push(); }
      const tokens = part.match(/\S+|\s+/g) || [];
      for (let tok of tokens) {
        const isSpace = /^\s+$/.test(tok);
        if (isSpace && !line.items.length) continue;
        tok = fonts.clean(r.font, isSpace ? ' ' : tok);
        let w = r.font.widthOfTextAtSize(tok, r.size);
        if (!isSpace && line.w + w > width && line.items.length) {
          // tira espaço do fim da linha
          const last = line.items[line.items.length - 1];
          if (last && last.space) { line.w -= last.w; line.items.pop(); }
          push();
        }
        if (!isSpace && w > width) { // palavra maior que a coluna: quebra por letra
          let chunk = '';
          for (const ch of tok) {
            const cw = r.font.widthOfTextAtSize(chunk + ch, r.size);
            if (cw > width - line.w && chunk) { addItem(line, r, chunk); push(); chunk = ch; } else chunk += ch;
          }
          tok = chunk; w = r.font.widthOfTextAtSize(tok, r.size);
        }
        addItem(line, r, tok, isSpace);
      }
    });
  }
  if (line.items.length || !lines.length) push();
  for (const l of lines) {
    const last = l.items[l.items.length - 1];
    if (last && last.space) { l.w -= last.w; l.items.pop(); }
    if (!l.h) l.h = runs[0]?.size || 11;
  }
  return lines;
  function addItem(ln, r, t, space = false) {
    const w = r.font.widthOfTextAtSize(t, r.size);
    const prev = ln.items[ln.items.length - 1];
    if (prev && prev.r === r && prev.space === space) { prev.t += t; prev.w += w; }
    else ln.items.push({ r, t, w, space });
    ln.w += w; ln.h = Math.max(ln.h, r.size);
  }
}
const pitch = (size) => size * 1.22; // altura de cap + entrelinha de 0,5em (como no Typst)

function drawLine(page, line, x, yTop) {
  // yTop = topo da linha (coordenada PDF, de baixo para cima)
  const base = yTop - line.h * 0.72;
  let cx = x;
  for (const it of line.items) {
    const r = it.r;
    if (r.mark) {
      const fill = r.mark === 'sfx' ? hex('#D8B4FE') : hex('#FDE047');
      page.drawRectangle({ x: cx, y: base - r.size * 0.25, width: it.w, height: r.size * 1.05, color: fill });
    }
    cx += it.w;
  }
  cx = x;
  for (const it of line.items) {
    const r = it.r;
    if (!it.space || r.mark) {
      if (!it.space) page.drawText(it.t, { x: cx, y: base, size: r.size, font: r.font, color: r.color });
      if (r.mark) {
        const col = r.mark === 'sfx' ? hex('#6B21A8') : rgb(0, 0, 0);
        page.drawLine({ start: { x: cx, y: base - 2 }, end: { x: cx + it.w, y: base - 2 }, thickness: 1.5, color: col });
      }
    }
    cx += it.w;
  }
}

function roundRect(page, x, y, w, h, r, opts) {
  r = Math.min(r, w / 2, h / 2);
  const k = 0.5523 * r;
  // caminho SVG com y para baixo; drawSvgPath usa (x, y) como canto superior esquerdo
  const d = `M ${r} 0 L ${w - r} 0 C ${w - r + k} 0 ${w} ${r - k} ${w} ${r} L ${w} ${h - r} C ${w} ${h - r + k} ${w - r + k} ${h} ${w - r} ${h} L ${r} ${h} C ${r - k} ${h} 0 ${h - r + k} 0 ${h - r} L 0 ${r} C 0 ${r - k} ${r - k} 0 ${r} 0 Z`;
  page.drawSvgPath(d, { x, y: y + h, ...opts });
}

function noteIcon(page, x, base, size, color) {
  // ♪ desenhado (as fontes padrão do PDF não têm esse símbolo)
  const s = size;
  page.drawEllipse({ x: x + s * 0.22, y: base + s * 0.1, xScale: s * 0.2, yScale: s * 0.14, color });
  page.drawLine({ start: { x: x + s * 0.4, y: base + s * 0.12 }, end: { x: x + s * 0.4, y: base + s * 0.78 }, thickness: s * 0.07, color });
  page.drawLine({ start: { x: x + s * 0.4, y: base + s * 0.78 }, end: { x: x + s * 0.62, y: base + s * 0.58 }, thickness: s * 0.07, color, lineCap: LineCapStyle.Round });
  return s * 0.75;
}

// ================= Roteiro =================
async function roteiro(data) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(String(data.title || 'Roteiro'));
  pdf.setCreator('Theatre Scripter (web)');
  const fonts = new Fonts(pdf); await fonts.init();
  const [PW, PH] = A4;
  const M = { top: 1.6 * CM, bottom: 1.6 * CM, left: 0.8 * CM, right: 0.8 * CM };
  const lay = data.layout || { left: 3.5, right: 19 };
  const gutter = 0.35 * CM;
  const leftW = Math.max(0.8, (lay.left ?? 3.5) - 0.8 - 0.35) * CM;
  const rightW = Math.max(0.8, 21 - (lay.right ?? 19) - 0.8 - 0.35) * CM;
  const contentW = PW - M.left - M.right;
  const midX = M.left + leftW + gutter;
  const midW = contentW - leftW - rightW - 2 * gutter;
  const sideX = midX + midW + gutter;
  const BASE = 11, EM = BASE;
  const nums = data.numbers || {};
  const vcaN = nums.vca || { font: 'Helvetica', size: 11 };
  const cueN = nums.cue || { font: 'Helvetica', size: 11 };
  const qs = nums.q || { font: 'Helvetica', size: 30, show: true, color: '#000000' };
  const helv = fonts.get('Helvetica'), helvB = fonts.get('Helvetica', true);

  const pages = [];
  let page, y;
  const newPage = () => { page = pdf.addPage([PW, PH]); pages.push(page); y = PH - M.top; };
  const bottomY = M.bottom;
  newPage();
  const atTop = () => Math.abs(y - (PH - M.top)) < 0.5;
  const need = (h) => { if (y - h < bottomY && !atTop()) newPage(); };

  // Título
  const title = String(data.title || '');
  {
    const lines = layoutRuns(fonts, [{ text: title, font: helvB, size: 18, color: rgb(0, 0, 0) }], contentW);
    for (const ln of lines) { drawLine(page, ln, M.left + (contentW - ln.w) / 2, y); y -= pitch(18); }
    if (data.subtitle) {
      const sl = layoutRuns(fonts, [{ text: String(data.subtitle), font: helv, size: 10, color: luma(90) }], contentW);
      for (const ln of sl) { drawLine(page, ln, M.left + (contentW - ln.w) / 2, y); y -= pitch(10); }
    }
    y -= 0.6 * CM;
  }

  const styleFont = (st, italic) => fonts.get(st.font, !!st.bold, !!(st.italic || italic));

  let prevWasCue = false, lastBelow = 0;
  for (const it of data.items || []) {
    if (it.k === 'break') { if (!atTop()) newPage(); prevWasCue = false; continue; }

    if (it.k === 'cover') {
      if (!it.image) continue;
      try {
        const b64 = it.image.slice(it.image.indexOf(',') + 1);
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const img = /^data:image\/png/.test(it.image) ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
        const w = midW, h = img.height * (w / img.width);
        const hh = Math.min(h, PH - M.top - M.bottom);
        const ww = h > hh ? img.width * (hh / img.height) : w;
        need(hh);
        page.drawImage(img, { x: midX + (midW - ww) / 2, y: y - hh, width: ww, height: hh });
        y -= hh + 0.9 * EM; lastBelow = 0.9 * EM;
      } catch { /* imagem inválida: ignora */ }
      continue;
    }

    if (it.k === 'front') {
      if (it.heading) y -= 0.5 * EM;
      const f = fonts.get('Helvetica', !!(it.bold || it.heading), !!it.italic);
      for (const raw of String(it.t || '').split('\n')) {
        const parts = raw.split(/\s*\.{4,}\s*/);
        if (parts.length >= 2) {
          need(pitch(BASE));
          const left = fonts.clean(f, parts[0]), right = fonts.clean(f, parts.slice(1).join(' '));
          const base = y - BASE * 0.72;
          const lw = f.widthOfTextAtSize(left, BASE), rw = f.widthOfTextAtSize(right, BASE);
          page.drawText(left, { x: midX, y: base, size: BASE, font: f });
          page.drawText(right, { x: midX + midW - rw, y: base, size: BASE, font: f });
          const dw = f.widthOfTextAtSize('.', BASE);
          const n = Math.max(0, Math.floor((midW - lw - rw - 6) / dw));
          if (n) page.drawText('.'.repeat(n), { x: midX + midW - rw - 3 - n * dw, y: base, size: BASE, font: f });
          y -= BASE * 1.25;
        } else {
          for (const ln of layoutRuns(fonts, [{ text: raw, font: f, size: BASE, color: rgb(0, 0, 0) }], midW)) {
            need(pitch(BASE)); drawLine(page, ln, midX, y); y -= BASE * 1.25;
          }
        }
      }
      y -= 0.25 * EM; lastBelow = 0.25 * EM; prevWasCue = false;
      continue;
    }

    if (it.k === 'cue') {
      const bs = it.bar || { font: 'Helvetica', size: 13, color: '#FFFFFF', bold: true, italic: false, upper: true, bg: null, align: 'left' };
      const fill = !isNone(bs.bg) ? hex(bs.bg) : it.sfx ? hex('#3B0764') : rgb(0, 0, 0);
      const f = styleFont(bs);
      const indent = it.follow ? 2.5 * EM : 0;
      const label = bs.upper ? String(it.label || '').toLocaleUpperCase() : String(it.label || '');
      const innerW = midW - 16 - indent;
      const lines = layoutRuns(fonts, [{ text: label, font: f, size: bs.size || 13, color: hex(bs.color, [1, 1, 1]) }], innerW);
      const textH = lines.reduce((a, l, i) => a + (i ? pitch(l.h) : l.h * 0.72), 0) + (lines[lines.length - 1].h * 0.28);
      const barH = textH + 12;
      // margem: Q grande + caixa do número + "SFX"
      const compact = !!(it.attached || it.followed);
      const nf = fonts.get(cueN.font, true);
      const nsize = cueN.size || 11;
      const ntext = fonts.clean(nf, String(it.n || ''));
      const nboxW = ntext ? nf.widthOfTextAtSize(ntext, nsize) + 12 : 0;
      const nboxH = ntext ? nsize * 0.72 + 8 : 0;
      const sfxW = it.sfx ? helvB.widthOfTextAtSize('SFX', 7) : 0;
      const numStackH = compact ? Math.max(nboxH, it.sfx ? 7 : 0) : nboxH + (it.sfx ? (nboxH ? 2 : 0) + 7 * 0.72 : 0);
      const showQ = qs.show !== false && !it.hideQ;
      const qf = fonts.get(qs.font, true), qsize = qs.size || 30;
      const qH = showQ ? qsize * 0.72 : 0;
      const marginH = Math.max(numStackH, qH);
      const rowH = Math.max(barH, marginH);
      if (it.attached) y += 0.9 * EM - 0.0; // cola na faixa de cima
      need(rowH);
      const top = y;
      // faixa
      page.drawRectangle({ x: midX, y: top - barH, width: midW, height: barH, color: fill });
      let ly = top - 6;
      for (const ln of lines) {
        const al = bs.align || 'left';
        const x = al === 'center' ? midX + 8 + indent + (innerW - ln.w) / 2 : al === 'right' ? midX + midW - 8 - ln.w : midX + 8 + indent;
        drawLine(page, ln, x, ly); ly -= pitch(ln.h);
      }
      // número
      const right = M.left + leftW;
      const cy = top - Math.min(barH, rowH) / 2; // centro vertical (alinhado à faixa)
      let stackW = compact ? nboxW + (it.sfx ? (nboxW ? 3 : 0) + sfxW : 0) : Math.max(nboxW, sfxW);
      const stackTop = cy + numStackH / 2;
      if (compact) {
        let x = right;
        if (ntext) {
          x -= nboxW;
          roundRect(page, x, stackTop - nboxH, nboxW, nboxH, 3, { color: hex('#171717') });
          page.drawText(ntext, { x: x + 6, y: stackTop - nboxH + 4, size: nsize, font: nf, color: rgb(1, 1, 1) });
          x -= 3;
        }
        if (it.sfx) page.drawText('SFX', { x: x - sfxW, y: cy - 7 * 0.36, size: 7, font: helvB, color: hex('#7E22CE') });
      } else {
        if (ntext) {
          roundRect(page, right - nboxW, stackTop - nboxH, nboxW, nboxH, 3, { color: hex('#171717') });
          page.drawText(ntext, { x: right - nboxW + 6, y: stackTop - nboxH + 4, size: nsize, font: nf, color: rgb(1, 1, 1) });
        }
        if (it.sfx) page.drawText('SFX', { x: right - sfxW, y: stackTop - nboxH - (nboxH ? 2 : 0) - 7 * 0.72, size: 7, font: helvB, color: hex('#7E22CE') });
      }
      if (showQ) {
        const qw = qf.widthOfTextAtSize('Q', qsize);
        page.drawText('Q', { x: right - stackW - 4 - qw, y: cy - qH / 2, size: qsize, font: qf, color: hex(qs.color || '#000000') });
      }
      y = top - rowH - 0.9 * EM; lastBelow = 0.9 * EM; prevWasCue = true;
      continue;
    }

    // ----- bloco de texto -----
    const s = it.style || {};
    const size = s.size || 11;
    const color = hex(s.color || '#000000');
    const runs = [];
    let prefixW = 0;
    for (const sp of it.spans || []) {
      const t = s.upper ? String(sp.t).toLocaleUpperCase() : String(sp.t);
      runs.push({ text: t, font: styleFont(s, sp.italic), size, color, mark: sp.mark || null });
    }
    if (!runs.length) continue;
    if (it.prefix) prefixW = size * 0.75 + size * 0.28;
    const frame = it.frame || null;
    const hasBg = !isNone(s.bg);
    let padX = 0, padY = 0;
    if (frame === 'lyric') { padY = 4; }
    else if (frame === 'song') { padX = hasBg ? 6 : 0; padY = 3; }
    else if (hasBg && s.fit) { padX = 4; padY = 3; }
    else if (hasBg) { padX = 4; padY = 2; }
    const al = s.align || 'left';
    const vcas = it.vcas || [];
    const vf = fonts.get(vcaN.font, true), vsize = vcaN.size || 11;
    const vboxes = vcas.map((v) => { const t = fonts.clean(vf, String(v)); return { t, w: vf.widthOfTextAtSize(t, vsize) + 8, h: vsize * 0.72 + 6 }; });
    const vW = vboxes.reduce((a, b) => a + b.w, 0) + Math.max(0, vboxes.length - 1) * 3;
    const inlineV = al !== 'left' && vboxes.length > 0;
    const avail = midW - 2 * padX - prefixW - (inlineV ? vW + 6 : 0);
    const lines = layoutRuns(fonts, runs, Math.max(20, avail));
    const lineH = (ln, i) => (i === 0 ? ln.h * 0.72 + ln.h * 0.28 : pitch(ln.h));
    const textW = Math.max(...lines.map((l) => l.w)) + prefixW + (inlineV ? vW + 6 : 0);
    const below = it.tight ? 0.25 * EM : 0.9 * EM;
    const boxW = frame === 'lyric' || frame === 'song' || (hasBg && !s.fit) ? midW : textW + 2 * padX;
    const boxX = frame || (hasBg && !s.fit) ? midX : al === 'center' ? midX + (midW - boxW) / 2 : al === 'right' ? midX + midW - boxW : midX;

    // quebra entre páginas linha a linha
    let i = 0; let first = true;
    while (i < lines.length) {
      if (first) need(lineH(lines[0], 0) + 2 * padY);
      // quantas linhas cabem nesta página
      let h = padY, j = i;
      while (j < lines.length) {
        const lh = lineH(lines[j], j - i);
        if (y - (h + lh + padY) < bottomY && j > i) break;
        h += lh; j++;
      }
      h += padY;
      const top = y;
      // fundo / moldura
      if (frame === 'lyric' && hasBg) page.drawRectangle({ x: boxX, y: top - h, width: boxW, height: h, color: hex(s.bg) });
      else if (frame === 'song') {
        if (hasBg) roundRect(page, boxX, top - h, boxW, h, 3, { color: hex(s.bg) });
        if (it.line !== false && j === lines.length) page.drawLine({ start: { x: boxX, y: top - h }, end: { x: boxX + boxW, y: top - h }, thickness: 1.5, color: hex('#7DD3FC') });
      } else if (hasBg) roundRect(page, boxX, top - h, boxW, h, 3, { color: hex(s.bg) });
      // linhas
      let ly = top - padY;
      for (let k = i; k < j; k++) {
        const ln = lines[k];
        if (k > i) ly -= pitch(ln.h) - ln.h; // entrelinha
        const extra = (k === 0 ? prefixW : 0) + (k === 0 && inlineV ? vW + 6 : 0);
        const wTot = ln.w + (k === 0 ? extra : prefixW);
        let x = frame || (hasBg && !s.fit) ? boxX + padX : boxX + padX;
        if (al === 'center') x = boxX + (boxW - wTot) / 2;
        else if (al === 'right') x = boxX + boxW - padX - wTot;
        if (k === 0 && inlineV) {
          drawVcas(page, vboxes, x, ly, vf, vsize, data);
          x += vW + 6;
        }
        if (k === 0 && it.prefix) noteIcon(page, x, ly - ln.h * 0.72, size, hex('#0EA5E9'));
        drawLine(page, ln, x + prefixW, ly);
        ly -= ln.h;
      }
      // margem (VCAs) e página do original, só no primeiro/último pedaço
      if (first && !inlineV && vboxes.length) drawVcas(page, vboxes, M.left + leftW - vW, top, vf, vsize, data);
      if (j === lines.length && it.page != null && it.page !== '') {
        const t = fonts.clean(helvB, `p. ${it.page}`);
        page.drawText(t, { x: sideX, y: top - h + 2, size: 9, font: helvB, color: luma(110) });
      }
      y = top - h;
      i = j; first = false;
      if (i < lines.length) newPage();
    }
    y -= below; lastBelow = below; prevWasCue = false;
  }

  // cabeçalho e rodapé
  const total = pages.length;
  pages.forEach((p, idx) => {
    const g = luma(110);
    const t = fonts.clean(helv, title);
    p.drawText(t, { x: M.left, y: PH - M.top + 14, size: 8, font: helv, color: g });
    const r = fonts.clean(helv, idx === 0 ? (data.labels?.generated || 'Documento gerado por Theatre Scripter by Paulo Altafim Sound Design.') : (data.subtitle || ''));
    if (r) p.drawText(r, { x: PW - M.right - helv.widthOfTextAtSize(r, 8), y: PH - M.top + 14, size: 8, font: helv, color: g });
    const f = `${idx + 1} / ${total}`;
    p.drawText(f, { x: PW - M.right - helv.widthOfTextAtSize(f, 8), y: M.bottom - 20, size: 8, font: helv, color: g });
  });
  return pdf.save();
}

function drawVcas(page, boxes, x, yTop, vf, vsize, data) {
  const col = hex(data.vcaColor || '#DC2626');
  let cx = x;
  for (const b of boxes) {
    roundRect(page, cx, yTop - b.h, b.w, b.h, 3, { borderColor: col, borderWidth: 1, color: !isNone(data.vcaBg) ? hex(data.vcaBg) : undefined });
    page.drawText(b.t, { x: cx + 4, y: yTop - b.h + 3, size: vsize, font: vf, color: col });
    cx += b.w + 3;
  }
}

// ================= Snapshots =================
async function snapshots(data) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${data.title || ''} — Snapshots`);
  pdf.setCreator('Theatre Scripter (web)');
  const fonts = new Fonts(pdf); await fonts.init();
  const [PW, PH] = [A4[1], A4[0]];
  const M = { top: 1.4 * CM, bottom: 1.3 * CM, x: 1 * CM };
  const S = 7.5;
  const helv = fonts.get('Helvetica'), helvB = fonts.get('Helvetica', true), helvI = fonts.get('Helvetica', false, true), helvBI = fonts.get('Helvetica', true, true);
  const n = data.vcaCount || 0;
  const extras = data.extraColumns || [];
  const m = extras.length;
  const rows = data.rows || [];
  const labels = data.labels || { name: 'NOME', notes: 'NOTAS' };
  const IX = 3, IY = 4;
  const W = PW - 2 * M.x;
  const autoW = (vals, font) => Math.max(...vals.map((v) => font.widthOfTextAtSize(fonts.clean(font, String(v ?? '')), S))) + 2 * IX;
  const c0 = autoW(['Q', ...rows.map((r) => r.number)], helvB);
  const c1 = autoW(['MIDI', ...rows.map((r) => r.midi)], helvB);
  const fixed = c0 + c1 + 3.6 * CM + m * 1.6 * CM + 2.6 * CM;
  const fr = n ? Math.max(0.6 * CM, (W - fixed) / n) : 0;
  const cols = [c0, c1, 3.6 * CM, ...Array(n).fill(fr), ...Array(m).fill(1.6 * CM), 2.6 * CM];
  const xs = []; { let x = M.x; for (const w of cols) { xs.push(x); x += w; } }
  const center = (x) => x <= 1 || (x >= 3 && x < 3 + n + m);

  const pages = [];
  let page, y;
  const header = [{ t: 'Q' }, { t: 'MIDI' }, { t: labels.name }, ...Array.from({ length: n }, (_, i) => ({ t: `VCA ${i + 1}` })), ...extras.map((t) => ({ t })), { t: labels.notes }]
    .map((c) => ({ ...c, font: helvB, color: rgb(1, 1, 1) }));

  const cellLines = (cell, width) => layoutRuns(fonts, cell.runs || [{ text: cell.t ?? '', font: cell.font || helv, size: S, color: cell.color || rgb(0, 0, 0) }], Math.max(4, width - 2 * IX));
  const drawRow = (cells, fillFor) => {
    // cells: [{t, font, color, span, fill, align}]
    let ci = 0; const laid = [];
    for (const c of cells) {
      const span = c.span || 1;
      const w = cols.slice(ci, ci + span).reduce((a, b) => a + b, 0);
      laid.push({ c, x: xs[ci], w, col: ci, lines: cellLines(c, w) });
      ci += span;
    }
    const h = Math.max(...laid.map((l) => l.lines.reduce((a, ln, i) => a + (i ? pitch(ln.h) : ln.h), 0))) + 2 * IY;
    return { laid, h, fillFor };
  };
  const paint = (row) => {
    for (const l of row.laid) {
      const fill = l.c.fill || row.fillFor;
      if (fill) page.drawRectangle({ x: l.x, y: y - row.h, width: l.w, height: row.h, color: fill });
      page.drawRectangle({ x: l.x, y: y - row.h, width: l.w, height: row.h, borderColor: luma(190), borderWidth: 0.4 });
      const textH = l.lines.reduce((a, ln, i) => a + (i ? pitch(ln.h) : ln.h), 0);
      let ly = y - (row.h - textH) / 2;
      const al = l.c.align || (center(l.col) ? 'center' : 'left');
      for (const ln of l.lines) {
        const x = al === 'center' ? l.x + (l.w - ln.w) / 2 : l.x + IX;
        drawLine(page, ln, x, ly); ly -= pitch(ln.h);
      }
    }
    y -= row.h;
  };
  const headRow = drawRow(header, hex('#262626'));
  const newPage = () => { page = pdf.addPage([PW, PH]); pages.push(page); y = PH - M.top; paint(headRow); };
  newPage();

  rows.forEach((r, idx) => {
    const yIdx = idx + 1;
    const fillFor = r.kind === 'playback' ? hex('#F5F3FF') : r.kind === 'unrecalled' ? hex('#FFFBEB') : yIdx % 2 === 0 ? luma(247) : rgb(1, 1, 1);
    const cells = [
      { t: r.number, font: helvB }, { t: r.midi, font: helv }, { t: r.name, font: helvB },
    ];
    if (n > 0) {
      if (r.follow) {
        const runs = [{ text: 'Follow last cue', font: helvB, size: S, color: hex('#0C4A6E') }];
        if (r.kind === 'playback' && r.trigger) runs.push({ text: '   ' + r.trigger, font: helvI, size: S, color: hex('#0C4A6E') });
        cells.push({ runs, span: n, align: 'left', fill: hex('#E0F2FE') });
      } else if (r.kind === 'playback') {
        cells.push({ t: r.trigger, font: helvI, color: luma(80), span: n, align: 'left' });
      } else {
        for (let i = 0; i < n; i++) cells.push({ t: (r.vcas || [])[i] ?? '', font: helvB });
      }
    }
    for (let i = 0; i < m; i++) cells.push({ t: (r.extras || [])[i] ?? '', font: helv });
    cells.push({ t: r.note, font: helv });
    const row = drawRow(cells, fillFor);
    if (y - row.h < M.bottom) newPage();
    paint(row);
  });
  void helvBI;

  const total = pages.length;
  pages.forEach((p, idx) => {
    const g = luma(110);
    const t = fonts.clean(helv, `${data.title || ''} — Snapshots Overview`);
    p.drawText(t, { x: M.x, y: PH - M.top + 12, size: 8, font: helv, color: g });
    const r = fonts.clean(helv, idx === 0 ? (labels.generated || '') : (data.subtitle || ''));
    if (r) p.drawText(r, { x: PW - M.x - helv.widthOfTextAtSize(r, 8), y: PH - M.top + 12, size: 8, font: helv, color: g });
    const f = `${idx + 1} / ${total}`;
    p.drawText(f, { x: PW - M.x - helv.widthOfTextAtSize(f, 8), y: M.bottom - 18, size: 8, font: helv, color: g });
  });
  return pdf.save();
}

export async function exportPdf(template, data) {
  if (template === 'snapshots') return snapshots(data);
  if (template === 'roteiro') return roteiro(data);
  throw new Error('Modelo de PDF desconhecido: ' + template);
}
