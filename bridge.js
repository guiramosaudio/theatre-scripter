// Ponte do Theatre Scripter para o navegador (iPad/Safari).
// Faz o papel do app nativo (Tauri + sidecar Python): escolher arquivos, importar PDF,
// salvar projetos e gerar os PDFs de saída.
import * as pdfjs from './vendor/pdf.min.mjs';
import { extractPdf } from './extract.js';
import { exportPdf } from './exportpdf.js';

const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

const files = new Map(); // caminho virtual -> Uint8Array
const extracted = new Map(); // caminho virtual -> JSON das páginas
const lang = () => { try { return JSON.parse(localStorage.getItem('roteiro-de-som.lang') || '{}')?.state?.lang || (navigator.language || 'pt').slice(0, 2); } catch { return (navigator.language || 'pt').slice(0, 2); } };
const T = (pt, en) => (lang() === 'en' ? en : pt);

// ---------- avisos e diálogos (alert/confirm não funcionam dentro do Claude) ----------
const css = `
.tsb-veil{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:2147483000;font:14px -apple-system,system-ui,sans-serif}
.tsb-box{background:#fff;color:#171717;border-radius:14px;max-width:min(440px,92vw);padding:20px 20px 14px;box-shadow:0 20px 60px rgba(0,0,0,.3);white-space:pre-wrap;line-height:1.4}
.dark .tsb-box{background:#262626;color:#f5f5f5}
.tsb-btns{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;margin-top:16px}
.tsb-btns button{border:0;border-radius:9px;padding:9px 14px;font:inherit;font-weight:600;background:#e5e5e5;color:#171717;cursor:pointer}
.tsb-btns button.tsb-main{background:#171717;color:#fff}
.dark .tsb-btns button{background:#404040;color:#fff}.dark .tsb-btns button.tsb-main{background:#fff;color:#171717}
.tsb-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#171717;color:#fff;padding:10px 16px;border-radius:12px;z-index:2147483001;font:13px -apple-system,system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.25);max-width:90vw;text-align:center}
`;
const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

function dialog(message, buttons) {
  return new Promise((resolve) => {
    const veil = document.createElement('div'); veil.className = 'tsb-veil';
    const box = document.createElement('div'); box.className = 'tsb-box'; box.setAttribute('role', 'dialog');
    const p = document.createElement('div'); p.textContent = message; box.appendChild(p);
    const row = document.createElement('div'); row.className = 'tsb-btns';
    for (const b of buttons) {
      const el = document.createElement('button'); el.textContent = b.label; if (b.main) el.className = 'tsb-main';
      el.onclick = () => { veil.remove(); resolve(b.value); };
      row.appendChild(el);
    }
    box.appendChild(row); veil.appendChild(box); document.body.appendChild(veil);
    row.querySelector('.tsb-main')?.focus();
  });
}
let toastEl = null;
function toast(text) {
  if (!text) { toastEl?.remove(); toastEl = null; return; }
  if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'tsb-toast'; document.body.appendChild(toastEl); }
  toastEl.textContent = text;
}

// ---------- arquivos ----------
function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.style.display = 'none';
    document.body.appendChild(input);
    let done = false;
    const finish = (v) => { if (!done) { done = true; input.remove(); resolve(v); } };
    input.onchange = () => finish(input.files?.[0] || null);
    input.oncancel = () => finish(null);
    input.click();
  });
}

async function pickPdf() {
  const f = await pickFile('.pdf,application/pdf');
  if (!f) return null;
  const path = '/tmp/' + f.name.replace(/[\\/]/g, '_');
  files.set(path, new Uint8Array(await f.arrayBuffer()));
  extracted.delete(path);
  return path;
}

let downloadsApi;
async function getDownloads() {
  if (downloadsApi !== undefined) return downloadsApi;
  try { downloadsApi = window.claude?.use ? await window.claude.use('downloads') : null; } catch { downloadsApi = null; }
  return downloadsApi;
}
async function saveFile(filename, data, mime) {
  const dl = await getDownloads();
  if (dl) {
    try {
      await dl.save({ filename, data: typeof data === 'string' ? new Blob([data], { type: mime }) : new Blob([data], { type: mime }) });
      return filename;
    } catch (e) {
      if (e && /declin|cancel|abort|denied/i.test(String(e.code || e.message || e))) return null;
      throw e;
    }
  }
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return filename;
}
const baseName = (p) => String(p || '').split(/[\\/]/).pop();

// ---------- motor de importação (Python no navegador) ----------
let pyPromise = null;
function loadPython() {
  if (pyPromise) return pyPromise;
  pyPromise = (async () => {
    if (!window.loadPyodide) {
      await new Promise((res, rej) => {
        const s = document.createElement('script'); s.src = PYODIDE_URL + 'pyodide.js';
        s.onload = res; s.onerror = () => rej(new Error(T('Não consegui baixar o motor de importação (Pyodide). Verifique a internet e tente de novo.', 'Could not download the import engine (Pyodide). Check your connection and try again.')));
        document.head.appendChild(s);
      });
    }
    const py = await window.loadPyodide({ indexURL: PYODIDE_URL });
    const [shim, runner, mods] = await Promise.all([
      fetch(new URL('./py/pymupdf_shim.py', import.meta.url)).then((r) => r.text()),
      fetch(new URL('./py/runner.py', import.meta.url)).then((r) => r.text()),
      fetch(new URL('./py/modules.json', import.meta.url)).then((r) => r.text()),
    ]);
    py.FS.mkdirTree('/tscript');
    py.FS.writeFile('/tscript/pymupdf.py', shim);
    py.FS.writeFile('/tscript/tsrunner.py', runner);
    py.FS.writeFile('/tscript/modules.json', mods);
    py.runPython(`
import sys, json, base64
sys.path.insert(0, '/tscript')
import tsrunner
tsrunner.install({k: (v[0], base64.b64decode(v[1])) for k, v in json.load(open('/tscript/modules.json')).items()})
`);
    return py;
  })();
  pyPromise.catch(() => { pyPromise = null; });
  return pyPromise;
}

async function importPdf({ path, keepFurniture, columns }) {
  const bytes = files.get(path);
  if (!bytes) throw new Error(T('Escolha o PDF de novo.', 'Pick the PDF again.'));
  try {
    if (!extracted.has(path)) {
      toast(T('Lendo o PDF…', 'Reading the PDF…'));
      const data = await extractPdf(pdfjs, bytes.slice(), (i, n) => toast(T(`Lendo o PDF… página ${i} de ${n}`, `Reading the PDF… page ${i} of ${n}`)));
      extracted.set(path, JSON.stringify(data));
    }
    if (!pyPromise) toast(T('Preparando o importador (só demora na primeira vez)…', 'Preparing the importer (slow only the first time)…'));
    const py = await loadPython();
    toast(T('Organizando o roteiro…', 'Organizing the script…'));
    await new Promise((r) => setTimeout(r, 30));
    py.FS.writeFile(path, bytes);
    const run = py.pyimport('tsrunner').import_pdf;
    const out = run(path, extracted.get(path), py.toPy(keepFurniture || []), !!columns);
    const result = JSON.parse(out);
    await fillPixmaps(result, bytes);
    return result;
  } finally { toast(null); }
}

// O importador pede recortes de página (capa). Aqui eles são desenhados com pdf.js.
async function fillPixmaps(obj, bytes) {
  const jobs = [];
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === 'string' && v.startsWith('data:image/')) {
        const b64 = v.slice(v.indexOf(',') + 1);
        let tag = ''; try { tag = atob(b64); } catch { /* ignore */ }
        if (tag.startsWith('TSPIX|')) jobs.push({ o, k, tag });
      } else if (typeof v === 'object') walk(v);
    }
  };
  walk(obj);
  if (!jobs.length) return;
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.2.108/standard_fonts/' });
  const doc = await task.promise;
  try {
    for (const j of jobs) {
      const [, pn, x0, y0, x1, y1, dpi, fmt, q] = j.tag.split('|');
      try {
        const page = await doc.getPage(+pn + 1);
        const scale = (+dpi || 72) / 72;
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round((x1 - x0) * scale));
        canvas.height = Math.max(1, Math.round((y1 - y0) * scale));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.translate(-x0 * scale, -y0 * scale);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        j.o[j.k] = canvas.toDataURL(fmt === 'png' ? 'image/png' : 'image/jpeg', Math.min(1, (+q || 80) / 100));
      } catch { j.o[j.k] = null; }
    }
  } finally { await task.destroy(); }
}

// ---------- comandos que o app nativo atendia ----------
async function invoke(cmd, args = {}) {
  switch (cmd) {
    case 'import_pdf': return importPdf(args);
    case 'plugin:dialog|save': return baseName(args?.options?.defaultPath) || 'Roteiro.pdf';
    case 'plugin:dialog|open': return null;
    case 'plugin:dialog|message': {
      const b = args.buttons;
      const list = b && typeof b === 'object' ? Object.values(b).flat() : ['OK'];
      return dialog(args.message, list.map((l, i) => ({ label: String(l), value: String(l), main: i === 0 })));
    }
    case 'export_pdf':
    case 'print_pdf': {
      toast(T('Gerando o PDF…', 'Generating the PDF…'));
      try {
        const data = typeof args.data === 'string' ? JSON.parse(args.data) : args.data;
        const bytes = await exportPdf(args.template, data);
        const name = baseName(args.output) || `${data.title || 'Roteiro'}${args.template === 'snapshots' ? ' - Snapshots' : ''}.pdf`;
        toast(null);
        await saveFile(name.endsWith('.pdf') ? name : name + '.pdf', bytes, 'application/pdf');
      } finally { toast(null); }
      return null;
    }
    case 'take_opened_files': return [];
    default: return null;
  }
}

window.__TAURI_INTERNALS__ = {
  invoke: (cmd, args) => invoke(cmd, args),
  transformCallback: (cb) => { const id = Math.floor(Math.random() * 1e9); window['_' + id] = cb; return id; },
  convertFileSrc: (p) => p,
  metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
};
window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };

// Conserta projetos com nome de personagem vazio (o app recusa abrir: "characters.N.name ... >=1 characters").
function fixProjectText(text) {
  let j; try { j = JSON.parse(text); } catch { return text; }
  const d = j?.document; if (!d) return text;
  const fixed = [];
  let n = 0;
  for (const c of d.characters ?? []) {
    if (typeof c.name !== 'string' || !c.name.trim()) {
      n++; c.name = n === 1 ? 'SEM NOME' : `SEM NOME ${n}`; fixed.push(c.name);
    }
    if (Array.isArray(c.aliases)) c.aliases = c.aliases.filter((a) => typeof a === 'string' && a.trim());
  }
  if (Array.isArray(d.castList)) d.castList = d.castList.filter((c) => typeof c?.name === 'string' && c.name.trim());
  if (!fixed.length) return text;
  setTimeout(() => window.__TS.message(
    `Havia ${fixed.length === 1 ? 'um personagem sem nome' : `${fixed.length} personagens sem nome`} no projeto. `
    + `${fixed.length === 1 ? 'Ele foi chamado' : 'Eles foram chamados'} de "${fixed.join('", "')}". `
    + 'Confira em Personagens, dê um nome ou apague, e salve.'), 800);
  return JSON.stringify(j);
}

window.__TS = {
  pickPdf,
  fixProjectText,
  async saveText(text, name) {
    const fname = /\.(tscript|sfxproj)$/i.test(name || '') ? name : `${name || 'Projeto'}.tscript`;
    return saveFile(fname, text, 'application/json');
  },
  async choose(message, opts) {
    return dialog(message, [
      { label: opts.cancel || T('Cancelar', 'Cancel'), value: 'cancel' },
      { label: opts.no, value: 'no' },
      { label: opts.yes, value: 'yes', main: true },
    ]);
  },
  async confirm(message) {
    return (await dialog(message, [
      { label: T('Cancelar', 'Cancel'), value: false },
      { label: T('Sim, continuar', 'Yes, continue'), value: true, main: true },
    ]));
  },
  async message(message) { await dialog(message, [{ label: 'OK', value: true, main: true }]); },
};

// Começa a baixar o motor em segundo plano, para a primeira importação ser mais rápida.
setTimeout(() => { loadPython().catch(() => {}); }, 1500);

// ---------- Ocultar com o botão direito ----------
// No app original, ocultar uma caixa exige achar o "⋯" invisível na margem.
// Aqui: clique com o botão direito na caixa → "Ocultar esta caixa".
const hideCss = document.createElement('style');
hideCss.textContent = `
button.opacity-0.group-hover\\:opacity-100, button.opacity-0.group-hover\\/cell\\:opacity-100 { opacity: .35; }
button.opacity-0.group-hover\\:opacity-100:hover, button.opacity-0.group-hover\\/cell\\:opacity-100:hover { opacity: 1; }
.tsb-menu{position:fixed;-webkit-user-select:none;user-select:none;z-index:2147483000;background:#fff;border:1px solid #d4d4d4;border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.18);padding:4px;font:13px -apple-system,system-ui,sans-serif;min-width:200px}
.tsb-menu button{display:block;width:100%;text-align:left;border:0;background:none;padding:7px 10px;border-radius:5px;cursor:pointer;color:#171717;font:inherit}
.tsb-menu button:hover{background:#f5f5f5}
.tsb-menu button.tsb-red{color:#b91c1c}
.tsb-menu .tsb-hint{padding:4px 10px 6px;color:#737373;font-size:11px;max-width:260px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`;
hideCss.textContent += 'article [data-block],article [data-line-of]{-webkit-touch-callout:none}';
document.head.appendChild(hideCss);

function findBlock(doc, id) {
  let found = null;
  const walk = (o) => {
    if (found || !o || typeof o !== 'object') return;
    if (Array.isArray(o)) { for (const x of o) walk(x); return; }
    if (o.id === id && Array.isArray(o.segments)) { found = o; return; }
    for (const k in o) { const v = o[k]; if (v && typeof v === 'object' && k !== 'segments' && k !== 'pages' && k !== 'source') walk(v); }
  };
  walk(doc);
  return found;
}

let menuEl = null;
const closeMenu = () => { menuEl?.remove(); menuEl = null; };
document.addEventListener('mousedown', (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); }, true);
window.addEventListener('scroll', closeMenu, true);

// iPad: segurar o dedo numa caixa abre o mesmo menu (o Safari não manda clique direito pelo toque).
let lp = null, lpFired = false;
document.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1 || window.__TS_Z?.getState().showMode) return;
  const t = e.target instanceof Element ? e.target : null;
  if (!t || !t.closest('article') || !t.closest('[data-block],[data-line-of]') || t.closest('input,textarea,[contenteditable="true"],button')) return;
  const { clientX, clientY } = e.touches[0];
  clearTimeout(lp?.timer);
  lp = { x: clientX, y: clientY, timer: setTimeout(() => {
    lp = null; lpFired = true;
    window.getSelection()?.removeAllRanges();
    t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }));
  }, 600) };
}, { passive: true, capture: true });
const lpCancel = (e) => { if (!lp) return; const p = e.touches?.[0]; if (e.type !== 'touchmove' || !p || Math.hypot(p.clientX - lp.x, p.clientY - lp.y) > 10) { clearTimeout(lp.timer); lp = null; } };
for (const ev of ['touchmove', 'touchend', 'touchcancel']) document.addEventListener(ev, lpCancel, { passive: true, capture: true });
// depois do toque longo, o soltar do dedo não pode virar clique (fecharia o menu)
document.addEventListener('touchend', (e) => { if (lpFired) { lpFired = false; e.preventDefault(); } }, { passive: false, capture: true });

document.addEventListener('contextmenu', (e) => {
  const store = window.__TS_Z;
  if (!store) return;
  const t = e.target instanceof Element ? e.target : null;
  if (!t || !t.closest('article') || t.closest('input,textarea,[contenteditable="true"],[role="menu"],[role="toolbar"]')) return;
  const el = t.closest('[data-block],[data-line-of]');
  if (!el) return;
  const id = el.getAttribute('data-block') || el.getAttribute('data-line-of');
  const st = store.getState();
  if (st.showMode) return;
  const block = findBlock(st.doc, id);
  if (!block) return;
  e.preventDefault();
  closeMenu();
  const sel = (st.selection || []).map((x) => String(x).replace(/^blk:/, '')).filter((x) => findBlock(st.doc, x));
  const many = sel.includes(id) && sel.length > 1 ? sel : null;
  const crossed = !!el.closest('.line-through') || el.classList.contains('line-through') || !!el.closest('[class*="opacity-50"]');
  const hidden = block.visibilityOverride?.hidden === true || crossed;
  const text = (block.segments || []).map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim();

  menuEl = document.createElement('div');
  menuEl.className = 'tsb-menu'; menuEl.setAttribute('role', 'menu');
  const hint = document.createElement('div'); hint.className = 'tsb-hint'; hint.textContent = text || '—'; menuEl.appendChild(hint);
  const add = (label, fn, cls) => {
    const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls;
    b.onclick = () => { closeMenu(); fn(); };
    menuEl.appendChild(b);
  };
  if (many) {
    add(T(`Ocultar as ${many.length} caixas selecionadas`, `Hide the ${many.length} selected boxes`), () => {
      const s = store.getState(); for (const b of many) s.deleteBlock(b); s.setSelection?.([]);
    }, 'tsb-red');
  }
  if (hidden) add(T('👁 Mostrar no roteiro', '👁 Show in the script'), () => store.getState().showBlock(id));
  else add(T('Ocultar esta caixa', 'Hide this box'), () => store.getState().deleteBlock(id), 'tsb-red');
  add(T('Selecionar (para várias caixas)', 'Select (for several boxes)'), () => store.getState().toggleSelected?.(id));
  // Colunas simultâneas (columns.js)
  const col = window.__TSCOL;
  if (col) {
    const sep = document.createElement('div'); sep.style.cssText = 'border-top:1px solid #e5e5e5;margin:4px 0'; menuEl.appendChild(sep);
    if (col.groupOf(id)) {
      add(T('▥ Editar colunas…', '▥ Edit columns…'), () => col.openColumns(id));
      add(T('Desfazer colunas', 'Remove columns'), () => col.undoColumns(id), 'tsb-red');
    } else {
      add(many ? T(`▥ Pôr as ${many.length} caixas em colunas…`, `▥ Put the ${many.length} boxes in columns…`) : T('▥ Pôr em colunas a partir daqui…', '▥ Put in columns from here…'),
        () => col.openColumns(id, many || []));
    }
  }
  const foot = document.createElement('div'); foot.className = 'tsb-hint';
  foot.textContent = T('Ctrl+Z desfaz · ocultos ficam em “Mostrar o que foi ocultado”', 'Ctrl+Z undoes');
  menuEl.appendChild(foot);
  document.body.appendChild(menuEl);
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = Math.min(e.clientX, window.innerWidth - r.width - 8) + 'px';
  menuEl.style.top = Math.min(e.clientY, window.innerHeight - r.height - 8) + 'px';
}, true);
