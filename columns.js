// Colunas simultâneas (duetos, solo + coro) criadas à mão.
// O app original só cria colunas na importação do PDF. Aqui dá para:
//  - escolher caixas seguidas e pô-las em 2 ou 3 colunas, lado a lado;
//  - editar um trecho em colunas que já existe (trocar caixas de coluna, títulos);
//  - desfazer as colunas (as caixas voltam a ficar uma embaixo da outra).
// Tudo passa pela ação tsApplyDoc da loja do app, então Ctrl+Z / ⌘Z desfaz.

const lang = () => { try { return (localStorage.getItem('roteiro.lang') || navigator.language || 'pt').slice(0, 2); } catch { return 'pt'; } };
const T = (pt, en) => (lang() === 'en' ? en : pt);
const store = () => window.__TS_Z;

const typeOf = (b) => b?.classification?.override?.type ?? b?.classification?.auto?.type;
const lineCount = (b) => Math.max(1, b.segments.flatMap((s) => s.text.split(/\n|\u2028/)).length);
const textOf = (b) => b.segments.map((s) => s.text).join(' ').replace(/[\s\u2028]+/g, ' ').trim();

function findScene(doc, blockId) {
  for (const act of doc.acts) for (const sc of act.scenes) {
    const i = sc.blocks.findIndex((b) => b.id === blockId);
    if (i >= 0) return { act, scene: sc, index: i };
  }
  return null;
}

function mapScene(doc, sceneId, fn) {
  return { ...doc, acts: doc.acts.map((a) => (a.scenes.some((s) => s.id === sceneId) ? { ...a, scenes: a.scenes.map((s) => (s.id === sceneId ? fn(s) : s)) } : a)) };
}

function newGroupId(doc) {
  const used = new Set();
  for (const a of doc.acts) for (const s of a.scenes) for (const g of s.simultaneous ?? []) used.add(g.id);
  let n = 1; while (used.has(`sim_u${n}`)) n++;
  return `sim_u${n}`;
}

const stripSimul = (b) => { const { simul, ...rest } = b; return rest; };

// Range [start, end] in scene.blocks, grown so it never cuts an existing group in half.
function growRange(scene, start, end, keepGroup) {
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = start; i <= end; i++) {
      const g = scene.blocks[i].simul?.groupId;
      if (!g || g === keepGroup) continue;
      while (start > 0 && scene.blocks[start - 1].simul?.groupId === g) { start--; changed = true; }
      while (end < scene.blocks.length - 1 && scene.blocks[end + 1].simul?.groupId === g) { end++; changed = true; }
    }
  }
  return [start, end];
}

/** Puts scene.blocks[start..end] in columns. assign: {blockId: column}. */
export function applyColumns(doc, sceneId, start, end, assign, labels, groupId) {
  return mapScene(doc, sceneId, (scene) => {
    const range = scene.blocks.slice(start, end + 1);
    const touched = new Set(range.map((b) => b.simul?.groupId).filter(Boolean));
    const gid = groupId || newGroupId(doc);
    const next = new Array(labels.length).fill(0);
    const placed = range.map((b, k) => {
      const col = Math.min(labels.length - 1, Math.max(0, assign[b.id] ?? 0));
      const n = lineCount(b);
      const rows = Array.from({ length: n }, (_, j) => next[col] + j);
      next[col] += n;
      return { b: { ...stripSimul(b), simul: { groupId: gid, column: col, rows } }, k };
    });
    placed.sort((x, y) => x.b.simul.rows[0] - y.b.simul.rows[0] || x.b.simul.column - y.b.simul.column || x.k - y.k);
    const blocks = [...scene.blocks.slice(0, start), ...placed.map((p) => p.b), ...scene.blocks.slice(end + 1)];
    const old = scene.simultaneous ?? [];
    const prev = old.find((g) => g.id === gid);
    const columns = labels.map((label, i) => ({ label, width: prev?.columns?.[i]?.width ?? 230 }));
    const still = new Set(blocks.map((b) => b.simul?.groupId).filter(Boolean));
    const simultaneous = [...old.filter((g) => g.id !== gid && (!touched.has(g.id) || still.has(g.id))), { id: gid, columns }];
    return { ...scene, blocks, simultaneous };
  });
}

/** Undoes a group: boxes go back one under the other, column 1 first, then column 2... */
export function removeColumns(doc, groupId) {
  for (const act of doc.acts) for (const sc of act.scenes) {
    if (!sc.blocks.some((b) => b.simul?.groupId === groupId)) continue;
    return mapScene(doc, sc.id, (scene) => {
      const idx = scene.blocks.map((b, i) => (b.simul?.groupId === groupId ? i : -1)).filter((i) => i >= 0);
      const start = idx[0], end = idx[idx.length - 1];
      const range = scene.blocks.slice(start, end + 1).map((b, k) => ({ b, k }));
      range.sort((x, y) => (x.b.simul?.column ?? 0) - (y.b.simul?.column ?? 0) || (x.b.simul?.rows?.[0] ?? 0) - (y.b.simul?.rows?.[0] ?? 0) || x.k - y.k);
      const blocks = [...scene.blocks.slice(0, start), ...range.map(({ b }) => (b.simul?.groupId === groupId ? stripSimul(b) : b)), ...scene.blocks.slice(end + 1)];
      const simultaneous = (scene.simultaneous ?? []).filter((g) => g.id !== groupId);
      const out = { ...scene, blocks };
      if (simultaneous.length) out.simultaneous = simultaneous; else delete out.simultaneous;
      return out;
    });
  }
  return doc;
}

export function groupOf(blockId) {
  const st = store()?.getState(); if (!st) return null;
  const f = findScene(st.doc, blockId);
  const gid = f?.scene.blocks[f.index].simul?.groupId;
  return gid ? { id: gid, scene: f.scene } : null;
}

// ---------- janela ----------
const css = `
/* nas colunas 2, 3 e 4 os números de VCA ficam na frente do nome, dentro da coluna (senão invadem a coluna ao lado) */
[data-simul-row]>div:not(:first-child) [data-block]>span[class~="absolute"][class~="right-full"]{position:static;transform:none;translate:none;display:inline-flex;flex-wrap:wrap;white-space:normal;vertical-align:middle;margin:0 .375rem 0 0}
.tsc-veil{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:2147483000;font:14px -apple-system,system-ui,sans-serif}
.tsc-box{background:#fff;color:#171717;border-radius:14px;width:min(760px,96vw);max-height:92vh;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,.3)}
.tsc-head{padding:16px 18px 8px;border-bottom:1px solid #e5e5e5}
.tsc-head h2{margin:0 0 6px;font-size:17px}
.tsc-head p{margin:0;color:#525252;font-size:12.5px;line-height:1.4}
.tsc-cfg{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:10px}
.tsc-cfg input{border:1px solid #d4d4d4;border-radius:6px;padding:5px 7px;font:inherit;min-width:0;flex:1 1 120px}
.tsc-seg{display:inline-flex;border:1px solid #d4d4d4;border-radius:7px;overflow:hidden}
.tsc-seg button{border:0;background:#fff;padding:5px 11px;font:inherit;cursor:pointer;color:#171717}
.tsc-seg button.on{background:#0284c7;color:#fff}
.tsc-list{overflow:auto;padding:6px 10px;flex:1}
.tsc-row{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;padding:5px 6px;border-radius:7px}
.tsc-row:nth-child(odd){background:#fafafa}
.tsc-row.out{opacity:.35}
.tsc-row .tx{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px}
.tsc-row .tx b{font-size:11px;color:#737373;font-weight:600;margin-right:6px;text-transform:uppercase}
.tsc-row .end{border:1px dashed #a3a3a3;background:none;border-radius:6px;font:12px inherit;padding:3px 7px;cursor:pointer;color:#525252}
.tsc-row .end.on{border-style:solid;border-color:#b91c1c;color:#b91c1c}
.tsc-row .cols button{min-width:34px;padding:5px 0}
.tsc-c0{background:#e0f2fe!important}.tsc-c1{background:#fef3c7!important}.tsc-c2{background:#dcfce7!important}.tsc-c3{background:#fce7f3!important}
.tsc-foot{display:flex;gap:8px;justify-content:flex-end;padding:10px 14px;border-top:1px solid #e5e5e5;flex-wrap:wrap}
.tsc-foot button{border:1px solid #d4d4d4;background:#fff;border-radius:8px;padding:8px 14px;font:inherit;cursor:pointer;color:#171717}
.tsc-foot button.main{background:#0284c7;border-color:#0284c7;color:#fff}
.tsc-foot button.red{color:#b91c1c;margin-right:auto}
.dark .tsc-box{background:#262626;color:#f5f5f5}.dark .tsc-row:nth-child(odd){background:#2e2e2e}
.dark .tsc-seg button,.dark .tsc-foot button,.dark .tsc-cfg input{background:#333;color:#f5f5f5;border-color:#525252}
.dark .tsc-c0{background:#0c4a6e!important}.dark .tsc-c1{background:#713f12!important}.dark .tsc-c2{background:#14532d!important}.dark .tsc-c3{background:#831843!important}
`;
const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

function el(tag, props = {}, kids = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e[k] = v; else if (v != null) e.setAttribute(k, v); }
  for (const c of [].concat(kids)) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}

const TYPE_PT = { character_cue: 'nome', lyric: 'música', dialogue: 'fala', stage_direction: 'rubrica', page_furniture: 'página', song_title: 'número', note: 'nota' };
const TYPE_EN = { character_cue: 'name', lyric: 'lyric', dialogue: 'line', stage_direction: 'stage dir.', page_furniture: 'page', song_title: 'number', note: 'note' };

/** Opens the dialog for the block (new group starting there, or editing its group). */
export function openColumns(blockId, selection = []) {
  const s = store(); if (!s) return;
  const doc = s.getState().doc;
  const f = findScene(doc, blockId); if (!f) return;
  const scene = f.scene;
  const editing = scene.blocks[f.index].simul?.groupId || null;
  let start, end;
  if (editing) {
    const idx = scene.blocks.map((b, i) => (b.simul?.groupId === editing ? i : -1)).filter((i) => i >= 0);
    start = idx[0]; end = idx[idx.length - 1];
  } else {
    const inScene = selection.map((id) => scene.blocks.findIndex((b) => b.id === id)).filter((i) => i >= 0);
    if (inScene.length >= 2) { start = Math.min(...inScene); end = Math.max(...inScene); }
    else { start = f.index; end = Math.min(scene.blocks.length - 1, f.index + 3); }
  }
  [start, end] = growRange(scene, start, end, editing);
  const group = editing ? scene.simultaneous?.find((g) => g.id === editing) : null;
  const listEnd = Math.min(scene.blocks.length - 1, Math.max(end, start + 40));
  const rows = scene.blocks.slice(start, listEnd + 1);

  let ncols = group ? Math.max(2, Math.min(4, group.columns.length)) : 2;
  let last = end - start;
  const assign = {};
  // Coluna inicial: a do trecho existente; senão, cada nome (personagem) novo vai para a próxima coluna.
  const voice = new Map(); let cur = 0;
  rows.forEach((b) => {
    if (b.simul && b.simul.groupId === editing) { assign[b.id] = b.simul.column; return; }
    if (typeOf(b) === 'character_cue') {
      const key = (b.characterIds || []).join('+') || textOf(b).toUpperCase();
      if (!voice.has(key)) voice.set(key, voice.size % ncols);
      cur = voice.get(key);
    }
    assign[b.id] = cur;
  });
  const labels = [0, 1, 2, 3].map((c) => group?.columns?.[c]?.label
    ?? textOf(rows.find((b, i) => i <= last && assign[b.id] === c && typeOf(b) === 'character_cue') || { segments: [] })
    ?? '');

  const veil = el('div', { class: 'tsc-veil', role: 'dialog' });
  const box = el('div', { class: 'tsc-box' });
  const list = el('div', { class: 'tsc-list' });
  const labelInputs = [0, 1, 2, 3].map((c) => el('input', { placeholder: T(`Título da coluna ${c + 1}`, `Column ${c + 1} title`), value: labels[c] || '' }));
  const seg = el('div', { class: 'tsc-seg' });
  const close = () => { veil.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);

  const render = () => {
    seg.replaceChildren(...[2, 3, 4].map((n) => el('button', { class: ncols === n ? 'on' : '', onclick: () => { ncols = n; for (const k in assign) if (assign[k] >= n) assign[k] = n - 1; render(); } }, T(`${n} colunas`, `${n} columns`))));
    labelInputs.forEach((inp, c) => { inp.style.display = c < ncols ? '' : 'none'; });
    list.replaceChildren(...rows.map((b, i) => {
      const inside = i <= last;
      const ty = typeOf(b);
      const r = el('div', { class: `tsc-row ${inside ? `tsc-c${assign[b.id]}` : 'out'}` });
      const cols = el('div', { class: 'tsc-seg cols' }, Array.from({ length: ncols }, (_, c) => el('button', {
        class: inside && assign[b.id] === c ? 'on' : '', title: T(`Coluna ${c + 1}`, `Column ${c + 1}`),
        onclick: () => { assign[b.id] = c; if (i > last) last = i; render(); },
      }, String(c + 1))));
      const endBtn = el('button', { class: `end ${i === last ? 'on' : ''}`, title: T('O trecho em colunas termina nesta caixa', 'The columns end at this box'), onclick: () => { last = Math.max(1, i); render(); } }, i === last ? T('■ fim', '■ end') : T('fim aqui', 'end here'));
      r.append(cols, el('div', { class: 'tx' }, [el('b', {}, (lang() === 'en' ? TYPE_EN : TYPE_PT)[ty] || ty || ''), textOf(b) || '—']), endBtn);
      return r;
    }));
  };

  const head = el('div', { class: 'tsc-head' }, [
    el('h2', {}, editing ? T('Editar colunas', 'Edit columns') : T('Pôr em colunas', 'Put in columns')),
    el('p', {}, T('Toque em 1, 2, 3 ou 4 para escolher a coluna de cada caixa. Use “fim aqui” na última caixa do trecho. As caixas de cada coluna ficam na ordem em que estão, começando no topo, lado a lado.',
      'Tap 1, 2, 3 or 4 to choose each box’s column. Use “end here” on the last box. Each column keeps its boxes in order, starting at the top, side by side.')),
    el('div', { class: 'tsc-cfg' }, [seg, ...labelInputs]),
  ]);
  const foot = el('div', { class: 'tsc-foot' });
  if (editing) foot.append(el('button', { class: 'red', onclick: () => { close(); undoColumns(blockId); } }, T('Desfazer colunas', 'Remove columns')));
  foot.append(
    el('button', { onclick: close }, T('Cancelar', 'Cancel')),
    el('button', { class: 'main', onclick: () => {
      const inside = rows.slice(0, last + 1);
      const used = new Set(inside.map((b) => assign[b.id]));
      if (used.size < 2) { head.querySelector('p').textContent = T('Escolha caixas para pelo menos duas colunas diferentes.', 'Put boxes in at least two different columns.'); head.querySelector('p').style.color = '#b91c1c'; return; }
      const labs = labelInputs.slice(0, ncols).map((i, c) => i.value.trim() || T(`Coluna ${c + 1}`, `Column ${c + 1}`));
      const a = {}; inside.forEach((b) => { a[b.id] = assign[b.id]; });
      const sid = scene.id, s0 = start, s1 = start + last, gid = editing;
      const same = editing && s1 === end && ncols === group.columns.length
        && inside.every((b) => b.simul?.groupId === editing && b.simul.column === assign[b.id]);
      if (same) {
        // só os títulos mudaram: mantém o alinhamento das linhas como está
        s.getState().tsApplyDoc((d) => mapScene(d, sid, (x) => ({ ...x, simultaneous: (x.simultaneous ?? []).map((g) => (g.id === gid ? { ...g, columns: g.columns.map((c, i) => ({ ...c, label: labs[i] ?? c.label })) } : g)) })));
        close(); return;
      }
      s.getState().tsApplyDoc((d) => {
        // se o trecho editado ficou menor, as caixas que saíram voltam ao normal
        let out = d;
        if (gid) {
          const sc = out.acts.flatMap((x) => x.scenes).find((x) => x.id === sid);
          const tail = sc.blocks.slice(s1 + 1).filter((b) => b.simul?.groupId === gid).map((b) => b.id);
          if (tail.length) out = mapScene(out, sid, (x) => ({ ...x, blocks: x.blocks.map((b) => (tail.includes(b.id) ? stripSimul(b) : b)) }));
        }
        return applyColumns(out, sid, s0, s1, a, labs, gid);
      });
      close();
    } }, T('Aplicar', 'Apply')),
  );
  box.append(head, list, foot); veil.append(box);
  veil.addEventListener('mousedown', (e) => { if (e.target === veil) close(); });
  document.body.append(veil);
  render();
}

export function undoColumns(blockId) {
  const g = groupOf(blockId); if (!g) return;
  store().getState().tsApplyDoc((d) => removeColumns(d, g.id));
}

window.__TSCOL = { openColumns, undoColumns, groupOf, applyColumns, removeColumns };
