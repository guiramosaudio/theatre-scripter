// Apple Pencil no modo show do Theatre Scripter (versão navegador / iPad).
// Camada independente do app: desenha por cima do roteiro, presa às falas (blocos data-block).
// Só a Pencil desenha; o dedo continua rolando. As anotações ficam guardadas no iPad
// (localStorage), por projeto, e o arquivo .tscript não é alterado.

const LS = 'tsink:';
let docKey = 'sem-projeto';
let strokes = [];          // {id, a: blockId, p: [[dx,dy],...], rw, c, w, o}
let undoStack = [];
let tool = 'pen';          // pen | hl | eraser
let color = '#e11d48';
let penOn = true, inkVisible = true, inShow = false;
let paper = null, svg = null, live = null, cur = null;
let drawWithFinger = false;

// ---- qual projeto está aberto (para separar as anotações) ----
const _text = Blob.prototype.text;
Blob.prototype.text = async function () {
  const t = await _text.call(this);
  try {
    if (t.length > 200 && t.slice(0, 400).includes('roteiro-de-som')) {
      const j = JSON.parse(t);
      const k = j?.document?.id || j?.project?.name;
      if (k) setDoc(String(k));
    }
  } catch { /* não é projeto */ }
  return t;
};
function setDoc(k) {
  docKey = k; undoStack = [];
  try { strokes = JSON.parse(localStorage.getItem(LS + k) || '[]'); } catch { strokes = []; }
  render();
}
function persist() { try { localStorage.setItem(LS + docKey, JSON.stringify(strokes)); } catch { toast('Sem espaço para guardar as anotações'); } }

// ---- estilos e barra de ferramentas ----
const css = `
.tsi-svg{position:absolute;left:0;top:0;pointer-events:none;z-index:30;overflow:visible}
.tsi-bar{position:fixed;right:14px;top:50%;transform:translateY(-50%);z-index:2147482000;display:none;flex-direction:column;gap:8px;
  background:rgba(23,23,23,.88);padding:10px 8px;border-radius:18px;box-shadow:0 8px 30px rgba(0,0,0,.25);-webkit-user-select:none;user-select:none}
.tsi-bar.on{display:flex}
.tsi-bar button{width:44px;height:44px;border-radius:12px;border:0;background:transparent;color:#fff;font:600 18px -apple-system,system-ui,sans-serif;
  display:flex;align-items:center;justify-content:center;touch-action:manipulation;cursor:pointer}
.tsi-bar button.sel{background:rgba(255,255,255,.22)}
.tsi-bar .dot{width:22px;height:22px;border-radius:50%;border:2px solid rgba(255,255,255,.9)}
.tsi-bar hr{border:0;border-top:1px solid rgba(255,255,255,.2);margin:2px 4px}
.tsi-bar button.off{opacity:.45}
.tsi-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#171717;color:#fff;padding:9px 14px;border-radius:12px;
  z-index:2147483001;font:13px -apple-system,system-ui,sans-serif}
`;
const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

const COLORS = [['#e11d48', 'Vermelho'], ['#2563eb', 'Azul'], ['#16a34a', 'Verde']];
const bar = document.createElement('div'); bar.className = 'tsi-bar';
bar.innerHTML = `
  <button data-k="pen" title="Pencil ligada/desligada">✏️</button>
  <hr>
  ${COLORS.map(([c, n]) => `<button data-c="${c}" title="${n}"><span class="dot" style="background:${c}"></span></button>`).join('')}
  <button data-t="hl" title="Marca-texto"><span class="dot" style="background:#facc15;border-radius:5px"></span></button>
  <button data-t="eraser" title="Borracha">⌫</button>
  <hr>
  <button data-k="undo" title="Desfazer">↶</button>
  <button data-k="eye" title="Mostrar/esconder anotações">👁</button>
  <button data-k="more" title="Mais opções">⋯</button>`;
document.body.appendChild(bar);
bar.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.c) { tool = 'pen'; color = b.dataset.c; penOn = true; }
  else if (b.dataset.t) { tool = b.dataset.t; penOn = true; }
  else if (b.dataset.k === 'pen') penOn = !penOn;
  else if (b.dataset.k === 'undo') doUndo();
  else if (b.dataset.k === 'eye') { inkVisible = !inkVisible; render(); }
  else if (b.dataset.k === 'more') moreMenu();
  paintBar();
});
function paintBar() {
  bar.querySelectorAll('button').forEach((b) => b.classList.remove('sel', 'off'));
  const q = (s) => bar.querySelector(s);
  q('[data-k=pen]').classList.toggle('off', !penOn);
  if (penOn) {
    if (tool === 'pen') q(`[data-c="${color}"]`)?.classList.add('sel');
    else q(`[data-t=${tool}]`)?.classList.add('sel');
  }
  q('[data-k=eye]').classList.toggle('off', !inkVisible);
}
let toastT;
function toast(t) {
  let el = document.querySelector('.tsi-toast');
  if (!el) { el = document.createElement('div'); el.className = 'tsi-toast'; document.body.appendChild(el); }
  el.textContent = t; clearTimeout(toastT); toastT = setTimeout(() => el.remove(), 2200);
}
async function ask(msg) { return window.__TS?.confirm ? window.__TS.confirm(msg) : true; }
async function moreMenu() {
  const opts = [
    ['finger', drawWithFinger ? 'Desenhar só com a Pencil' : 'Desenhar também com o dedo'],
    ['export', 'Exportar anotações (arquivo)'],
    ['import', 'Importar anotações (arquivo)'],
    ['clear', 'Apagar todas as anotações deste projeto'],
  ];
  const r = await pick('Anotações com a Pencil', opts);
  if (r === 'finger') { drawWithFinger = !drawWithFinger; toast(drawWithFinger ? 'O dedo também desenha (role com dois dedos)' : 'Só a Pencil desenha'); }
  if (r === 'export') {
    const blob = new Blob([JSON.stringify({ format: 'tsink', doc: docKey, strokes })], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `Anotacoes - ${docKey}.tsink.json`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  if (r === 'import') {
    const inp = document.createElement('input'); inp.type = 'file';
    inp.onchange = async () => {
      try { const j = JSON.parse(await inp.files[0].text()); if (Array.isArray(j.strokes)) { undoStack.push(strokes); strokes = j.strokes; persist(); render(); toast(`${strokes.length} anotações importadas`); } }
      catch { toast('Arquivo de anotações inválido'); }
    };
    inp.click();
  }
  if (r === 'clear' && strokes.length && await ask(`Apagar as ${strokes.length} anotações deste projeto?`)) { undoStack.push(strokes); strokes = []; persist(); render(); }
}
function pick(title, opts) {
  return new Promise((res) => {
    const v = document.createElement('div'); v.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:2147483000;display:flex;align-items:center;justify-content:center';
    const box = document.createElement('div'); box.style.cssText = 'background:#fff;color:#171717;border-radius:14px;padding:16px;min-width:280px;font:15px -apple-system,system-ui,sans-serif;display:flex;flex-direction:column;gap:8px';
    box.innerHTML = `<b style="margin-bottom:4px">${title}</b>` + opts.map(([k, l]) => `<button data-v="${k}" style="text-align:left;border:0;border-radius:10px;padding:11px 12px;background:#f1f1f1;font:inherit">${l}</button>`).join('') +
      `<button data-v="" style="border:0;border-radius:10px;padding:11px;background:#171717;color:#fff;font:inherit;font-weight:600">Fechar</button>`;
    v.appendChild(box); document.body.appendChild(v);
    v.onclick = (e) => { const b = e.target.closest('button'); if (b || e.target === v) { v.remove(); res(b?.dataset.v || null); } };
  });
}
function doUndo() { if (!undoStack.length) return; strokes = undoStack.pop(); persist(); render(); }

// ---- desenho ----
const NS = 'http://www.w3.org/2000/svg';
function ensureLayer() {
  const p = document.querySelector('[data-paper]');
  if (!p) { svg?.remove(); svg = null; paper = null; return null; }
  if (p !== paper || !svg || !svg.isConnected) {
    paper = p; svg?.remove();
    svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'tsi-svg');
    document.body.appendChild(svg);
  }
  const r = paper.getBoundingClientRect();
  const left = r.left + scrollX, top = r.top + scrollY;
  const sty = { left: left + 'px', top: top + 'px', width: r.width + 'px', height: r.height + 'px' };
  for (const [k, v] of Object.entries(sty)) if (svg.style[k] !== v) svg.style[k] = v;
  return { left, top, w: r.width };
}
const blockCache = new Map();
function blockEl(id) {
  let el = blockCache.get(id);
  if (!el || !el.isConnected) { el = document.querySelector(`[data-block="${CSS.escape(id)}"]`); if (el) blockCache.set(id, el); }
  return el;
}
function pathD(s, L) {
  const el = blockEl(s.a); if (!el) return null;
  const r = el.getBoundingClientRect();
  const ox = r.left + scrollX - L.left, oy = r.top + scrollY - L.top, k = L.w / (s.rw || L.w);
  let d = '';
  s.p.forEach(([x, y], i) => { d += (i ? 'L' : 'M') + (ox + x * k).toFixed(1) + ' ' + (oy + y * k).toFixed(1); });
  if (s.p.length === 1) d += 'l0.1 0';
  return { d, k };
}
function styleOf(s, k) {
  return s.o < 1 ? { stroke: s.c, 'stroke-width': s.w * k, 'stroke-opacity': s.o, 'stroke-linecap': 'butt' }
    : { stroke: s.c, 'stroke-width': s.w * k, 'stroke-linecap': 'round' };
}
let rq = 0;
function render() {
  cancelAnimationFrame(rq);
  rq = requestAnimationFrame(() => {
    const L = ensureLayer(); if (!L) return;
    svg.style.display = inkVisible ? '' : 'none';
    while (svg.firstChild) svg.firstChild.remove();
    for (const s of strokes) {
      const g = pathD(s, L); if (!g) continue;
      const pth = document.createElementNS(NS, 'path');
      pth.setAttribute('d', g.d); pth.setAttribute('fill', 'none'); pth.setAttribute('stroke-linejoin', 'round');
      for (const [a, v] of Object.entries(styleOf(s, g.k))) pth.setAttribute(a, v);
      pth.dataset.id = s.id; svg.appendChild(pth);
    }
    live = null;
  });
}
function anchorAt(x, y) {
  let el = document.elementFromPoint(x, y)?.closest?.('[data-block]');
  if (!el && paper) {             // fora de uma fala: a fala mais próxima acima/abaixo
    let best = null, bd = 1e9;
    for (const b of paper.querySelectorAll('[data-block]')) {
      const r = b.getBoundingClientRect(); const dd = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (dd < bd) { bd = dd; best = b; } if (r.top > y + 800) break;
    }
    el = best;
  }
  return el;
}
const isPen = (e) => e.pointerType === 'pen' || (drawWithFinger && e.pointerType === 'touch') || (e.pointerType === 'mouse' && e.altKey);
function onDown(e) {
  if (!inShow || !penOn || !isPen(e)) return;
  if (e.target.closest?.('.tsi-bar, button, a, input, select, textarea, [role=dialog]')) return;
  const L = ensureLayer(); if (!L) return;
  e.preventDefault();
  if (tool === 'eraser') { cur = { eraser: true }; eraseAt(e.clientX, e.clientY); return; }
  const el = anchorAt(e.clientX, e.clientY); if (!el) return;
  const r = el.getBoundingClientRect();
  cur = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), a: el.getAttribute('data-block'), rw: L.w,
    c: tool === 'hl' ? '#facc15' : color, w: tool === 'hl' ? 16 : 2.4, o: tool === 'hl' ? 0.38 : 1,
    p: [], _r: r,
  };
  addPt(e);
  live = document.createElementNS(NS, 'path'); live.setAttribute('fill', 'none'); live.setAttribute('stroke-linejoin', 'round');
  for (const [a, v] of Object.entries(styleOf(cur, 1))) live.setAttribute(a, v);
  svg.appendChild(live); drawLive();
  try { e.target.setPointerCapture?.(e.pointerId); } catch { /* ok */ }
}
function addPt(e) {
  const r = cur._r;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of (evs.length ? evs : [e])) cur.p.push([+(ev.clientX - r.left).toFixed(1), +(ev.clientY - r.top).toFixed(1)]);
}
function drawLive() {
  if (!live || !cur) return;
  const L = ensureLayer(); const pr = paper.getBoundingClientRect();
  const ox = cur._r.left - pr.left, oy = cur._r.top - pr.top;
  live.setAttribute('d', cur.p.map(([x, y], i) => (i ? 'L' : 'M') + (ox + x) + ' ' + (oy + y)).join('') + (cur.p.length === 1 ? 'l0.1 0' : ''));
}
function onMove(e) {
  if (!cur || !isPen(e)) return;
  e.preventDefault();
  if (cur.eraser) { eraseAt(e.clientX, e.clientY); return; }
  addPt(e); drawLive();
}
function onUp(e) {
  if (!cur) return;
  if (!cur.eraser && cur.p.length) {
    undoStack.push(strokes.slice()); if (undoStack.length > 60) undoStack.shift();
    const { _r, ...s } = cur; strokes = strokes.concat([s]); persist();
  }
  if (cur.eraser && cur.erased) persist();
  cur = null; render();
}
function eraseAt(x, y) {
  if (!svg) return;
  const R = 14, hit = new Set();
  for (const p of svg.querySelectorAll('path[data-id]')) {
    const len = p.getTotalLength(), b = p.getBoundingClientRect();
    if (x < b.left - R || x > b.right + R || y < b.top - R || y > b.bottom + R) continue;
    const sv = svg.getBoundingClientRect();
    for (let t = 0; t <= len; t += 4) {
      const q = p.getPointAtLength(t);
      if (Math.hypot(q.x + sv.left - x, q.y + sv.top - y) < R) { hit.add(p.dataset.id); break; }
    }
  }
  if (hit.size) {
    if (!cur.erased) { undoStack.push(strokes.slice()); cur.erased = true; }
    strokes = strokes.filter((s) => !hit.has(s.id)); render();
  }
}
// impede a Pencil (e a palma, enquanto escreve) de rolar a página ou selecionar texto
document.addEventListener('touchstart', (e) => {
  if (!inShow || !penOn) return;
  const stylus = [...e.touches].some((t) => t.touchType === 'stylus');
  if (stylus || (drawWithFinger && e.touches.length === 1 && !e.target.closest?.('.tsi-bar, button'))) e.preventDefault();
}, { passive: false });
document.addEventListener('touchmove', (e) => { if (cur) e.preventDefault(); }, { passive: false });
document.addEventListener('pointerdown', onDown, { passive: false });
document.addEventListener('pointermove', onMove, { passive: false });
document.addEventListener('pointerup', onUp);
document.addEventListener('pointercancel', onUp);

// ---- acompanha o app: modo show, troca de layout, zoom ----
function checkShow() {
  const on = !![...document.querySelectorAll('button')].find((b) => /Exit show mode|Sair do modo show|Sair do Show/i.test(b.textContent));
  if (on !== inShow) { inShow = on; bar.classList.toggle('on', on); paintBar(); if (on && strokes.length) toast(`${strokes.length} anotações`); }
}
let mt = 0;
new MutationObserver((recs) => {
  if (recs.every((r) => (svg && (r.target === svg || svg.contains(r.target))) || bar.contains(r.target) || r.target.closest?.('.tsi-toast'))) return;
  clearTimeout(mt); mt = setTimeout(() => { checkShow(); blockCache.clear(); render(); }, 120); })
  .observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
addEventListener('resize', render);
paintBar(); checkShow();
window.__TSINK = { get strokes() { return strokes; }, get docKey() { return docKey; }, render };
