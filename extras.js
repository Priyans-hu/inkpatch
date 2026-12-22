// Tools drawer: redaction, privacy, pages, forms, signature, OCR, compare, export.
// Loaded after the main script and shares its globals.
const drawer = $('drawer');
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const readBase64 = file => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.split(',')[1]);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});

async function tool(name, payload = {}) {
  if (!doc) return toast('Open a PDF first'), null;
  try {
    return await api(`/tool/${doc.id}/${name}`, JSON.stringify(payload));
  } catch (e) { toast(e.message); return null; }
}

function saveFile(result) {
  if (!result) return;
  const bytes = Uint8Array.from(atob(result.data), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: result.mime }));
  el('a', { href: url, download: result.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  if (result.note) toast(result.note);
}

// ---------- overlays on each page ----------

let marks = [];  // {page, box, kind} previews from redaction search and compare

function decorate(page, info, index) {
  for (const m of marks.filter(m => m.page === index)) {
    const [x0, y0, x1, y1] = m.box.map(v => v * zoom);
    const mark = el('div', { className: 'mark ' + m.kind });
    Object.assign(mark.style, { left: x0 + 'px', top: y0 + 'px', width: x1 - x0 + 'px', height: y1 - y0 + 'px' });
    page.append(mark);
  }
  for (const f of info.fields) {
    const [x0, y0, x1, y1] = f.box.map(v => v * zoom);
    const input = f.type === 'choice' ? el('select', {}, ...f.options.map(o => el('option', { value: o, textContent: o })))
      : el('input', { type: f.type });
    input.className = 'field';
    input.title = f.name;
    if (f.type === 'checkbox') input.checked = f.value; else input.value = f.value ?? '';
    Object.assign(input.style, { left: x0 + 'px', top: y0 + 'px', width: x1 - x0 + 'px', height: y1 - y0 + 'px' });
    input.onclick = e => e.stopPropagation();
    input.onchange = () => act({ action: 'field', page: index, field: f.id, value: f.type === 'checkbox' ? input.checked : input.value });
    page.append(input);
  }
}

// ---------- move and resize boxes / images ----------

function dragShape(e, index, shape, node, resize) {
  if (e.button !== 0 || shapeMode() || adding) return;
  e.preventDefault(); e.stopPropagation();
  const start = [e.clientX, e.clientY];
  const [x0, y0, x1, y1] = shape.box;
  let rect = shape.box, moved = false;
  const move = ev => {
    const dx = (ev.clientX - start[0]) / zoom, dy = (ev.clientY - start[1]) / zoom;
    moved ||= Math.abs(dx) + Math.abs(dy) > 2;
    if (resize) {
      let w = Math.max(10, x1 - x0 + dx), h = Math.max(10, y1 - y0 + dy);
      if (shape.kind === 'image') h = w * (y1 - y0) / (x1 - x0);
      rect = [x0, y0, x0 + w, y0 + h];
    } else rect = [x0 + dx, y0 + dy, x1 + dx, y1 + dy];
    Object.assign(node.style, { left: rect[0] * zoom + 'px', top: rect[1] * zoom + 'px',
      width: (rect[2] - rect[0]) * zoom + 'px', height: (rect[3] - rect[1]) * zoom + 'px' });
  };
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    if (moved) act({ action: 'move', page: index, shape: shape.id, rect });
    else { closeEditor(); pickBox({ page: index, box: shape }); }
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}

// ---------- page order ----------

function makeSortable(thumb, index) {
  thumb.draggable = true;
  thumb.ondragstart = e => e.dataTransfer.setData('text/x-page', index);
  thumb.ondragover = e => e.preventDefault();
  thumb.ondrop = e => {
    const from = e.dataTransfer.getData('text/x-page');
    if (from === '') return;
    e.preventDefault(); e.stopPropagation();
    if (+from === index) return;
    const order = doc.pages.map((_, i) => i);
    order.splice(index, 0, ...order.splice(+from, 1));
    marks = [];
    act({ action: 'reorder', order });
  };
}

// ---------- drawer actions ----------

$('tools').onclick = () => { drawer.hidden = !drawer.hidden; };

const redactQuery = () => ({ kinds: [...document.querySelectorAll('[data-kind]:checked')].map(c => c.dataset.kind), text: $('redactText').value });
$('redactFind').onclick = async () => {
  const found = await tool('matches', redactQuery());
  if (!found) return;
  marks = found.matches.flatMap(m => m.boxes.map(box => ({ page: m.page, box, kind: 'redact' })));
  $('redactCount').textContent = marks.length ? `${marks.length} place(s) marked in red` : 'Nothing matched';
  render();
  document.querySelector('.mark')?.scrollIntoView({ block: 'center' });
};
$('redactApply').onclick = async () => {
  if (!confirm('Permanently remove every match from saved copies?')) return;
  marks = []; $('redactCount').textContent = '';
  await act({ action: 'redact', ...redactQuery() });
};
$('redactArea').onclick = () => { closeEditor(); setShape('redact'); };
$('eRedact').onclick = () => target?.seg && act({ action: 'redact', areas: [{ page: target.page, rect: target.seg.box, line: true }] });

$('privacyScan').onclick = async () => {
  const report = await tool('privacy');
  if (!report) return;
  const rows = report.items.map(i => el('label', { className: 'finding' },
    el('input', { type: 'checkbox', checked: i.key !== 'hidden', value: i.key }),
    el('span', {}, el('b', { textContent: i.label }), el('span', { className: 'note', textContent: i.found }))));
  if (report.covered) rows.push(el('p', { className: 'warn', textContent: `${report.covered} characters sit under filled shapes and can still be copied. Redact them.` }));
  if (report.items.length) rows.push(el('button', { textContent: 'Remove selected', onclick: async () => {
    const keys = [...$('privacyResult').querySelectorAll('input:checked')].map(c => c.value);
    await act({ action: 'sanitize', keys });
    $('privacyResult').replaceChildren();
  } }));
  $('privacyResult').replaceChildren(...(rows.length ? rows : ['Nothing hidden found']));
};

$('merge').onclick = () => $('mergeFile').click();
$('mergeFile').onchange = async e => {
  for (const file of e.target.files) await act({ action: 'merge', data: await readBase64(file) });
  e.target.value = '';
};
$('extract').onclick = async () => saveFile(await tool('extract', { pages: $('extractPages').value }));
$('watermark').onclick = () => act({ action: 'watermark', text: $('wmText').value, color: $('wmColor').value, opacity: $('wmOpacity').value });
$('ocr').onclick = () => { toast('Reading pages, this can take a minute the first time'); act({ action: 'ocr' }); };
$('tables').onclick = async () => saveFile(await tool('tables'));
$('compress').onclick = async () => saveFile(await tool('compress', { level: $('level').value }));
$('protect').onclick = async () => {
  saveFile(await tool('protect', { password: $('password').value }));
  $('password').value = '';
};

$('compare').onclick = () => $('compareFile').click();
$('compareFile').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const result = await tool('compare', { data: await readBase64(file) });
  if (!result) return;
  marks = result.pages.flatMap(p => p.changes.flatMap(c => c.boxes.map(box => ({ page: p.page, box, kind: 'diff' }))));
  const rows = result.pages.flatMap(p => p.changes.map(c => el('button', { className: 'chip change',
    onclick: () => $('page-' + p.page)?.scrollIntoView({ behavior: 'smooth' }),
    textContent: `p${p.page + 1}: ${c.was || '(nothing)'} → ${c.now || '(removed)'}` })));
  if (rows.length) rows.push(el('button', { textContent: 'Clear highlights', onclick: () => { marks = []; $('compareResult').replaceChildren(); render(); } }));
  $('compareResult').replaceChildren(...(rows.length ? rows : ['No text differences']));
  render();
};

// ---------- signature ----------

const pad = $('pad'), ink = pad.getContext('2d');
let strokes = false;
const clearPad = () => { ink.clearRect(0, 0, pad.width, pad.height); strokes = false; };
const inkStyle = () => Object.assign(ink, { strokeStyle: '#14204a', fillStyle: '#14204a', lineWidth: 3, lineCap: 'round', lineJoin: 'round' });
const point = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height]; };
pad.onpointerdown = e => { inkStyle(); pad.setPointerCapture(e.pointerId); ink.beginPath(); ink.moveTo(...point(e)); };
pad.onpointermove = e => { if (e.buttons !== 1) return; ink.lineTo(...point(e)); ink.stroke(); strokes = true; };
$('sigName').oninput = e => {
  clearPad(); inkStyle();
  ink.font = 'italic 56px "Snell Roundhand", cursive';
  ink.fillText(e.target.value, 16, 90, pad.width - 32);
  strokes = !!e.target.value;
};
$('sigClear').onclick = () => { clearPad(); $('sigName').value = ''; };

function placeSignature(url) {
  const img = new Image();
  img.onload = () => {
    if (!doc) return toast('Open a PDF first');
    picture = { url, data: url.split(',')[1], width: img.width / 3, height: img.height / 3 };
    closeEditor(); setShape('image');
  };
  img.src = url;
}

function trimmed() {  // crop to the ink so the placed box fits the signature
  const { data, width, height } = ink.getImageData(0, 0, pad.width, pad.height);
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!data[(y * width + x) * 4 + 3]) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const out = el('canvas', { width: x1 - x0 + 9, height: y1 - y0 + 9 });
  out.getContext('2d').drawImage(pad, x0 - 4, y0 - 4, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

const storedSignature = () => localStorage.getItem('signature');
const showStored = () => { $('sigUseSaved').hidden = $('sigForget').hidden = !storedSignature(); };
$('sigUse').onclick = () => {
  if (!strokes) return toast('Draw or type a signature first');
  const url = trimmed();
  if ($('sigKeep').checked) localStorage.setItem('signature', url);
  showStored();
  placeSignature(url);
};
$('sigUseSaved').onclick = () => placeSignature(storedSignature());
$('sigForget').onclick = () => { localStorage.removeItem('signature'); showStored(); };
showStored();
render();
