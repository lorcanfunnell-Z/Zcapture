/* zCapture: zChocolat's standard way to capture products for 3D (NACROL). Plain code, no build step.
   The app guides the capture and names the files. The 3D model is built later on the Mac (mac/), then brought into Blender.
   Nothing here goes to any server: shots stay on the phone (IndexedDB) until they are shared to the Mac by AirDrop. */
'use strict';
const VERSION = 'zcapture-1.4';
const C = window.ZC || { items: [], sections: [] };
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byKey = Object.fromEntries(C.items.map(i => [i.key, i]));
const view = $('#view'), bar = $('#bar');

/* ---------- settings and small per-phone notes (safe if storage is blocked) ---------- */
const LS = {
  get(k, d) { try { const v = localStorage.getItem('zc.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('zc.' + k, JSON.stringify(v)); } catch (e) {} }
};
/* video route: 'app' = record inside this app (one tap, quality checked); 'camera' = record in the iPhone Camera app (always full quality) */
/* Default 'camera' since the first real test (5 Dec 2026, iPhone 15 Pro): videos recorded inside Safari came out 360 x 480. */
const route = () => LS.get('route', 'camera');

/* ---------- storage: one record per shot, kept until sent and cleared ---------- */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('zcapture', 1);
    r.onupgradeneeded = () => { const s = r.result.createObjectStore('shots', { keyPath: 'id' }); s.createIndex('item', 'item'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('shots', mode), s = t.objectStore('shots'); const out = fn(s); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); };
  return {
    put: rec => tx('readwrite', s => s.put(rec)),
    del: id => tx('readwrite', s => s.delete(id)),
    all: () => tx('readonly', s => s.getAll()),
    forItem: key => tx('readonly', s => s.index('item').getAll(key))
  };
})();
let SHOTS = [];                               // cache of every stored shot (records, blobs included)
/* Safari on iPhone sometimes refuses to save a camera file in its storage (a known WebKit bug, worst in home-screen apps).
   So every shot is first kept in memory for this session, then saved if the phone allows: as taken, else as a copy,
   else only its details (the file then lives in memory until it is sent, and the app says so). */
const MEM = new Map();
async function save(r) {
  MEM.set(r.id, r);
  try { await DB.put(r); return 'saved'; } catch (e1) {
    if (r.blob && r.blob.size < 300 * 1048576) {
      try { const copy = new Blob([await r.blob.arrayBuffer()], { type: r.blob.type || r.mime || '' }); await DB.put({ ...r, blob: copy }); return 'copy'; } catch (e2) {}
    }
    try { await DB.put({ ...r, blob: null }); } catch (e3) {}
    return 'memory';
  }
}
async function forget(id) { MEM.delete(id); try { await DB.del(id); } catch (e) {} }
async function refresh() {
  let rows = []; try { rows = await DB.all(); } catch (e) {}
  const byId = new Map(rows.map(r => [r.id, r]));
  for (const [id, r] of MEM) byId.set(id, r);
  /* a shot whose file the phone did not keep, from an earlier session: counted as not taken */
  SHOTS = [...byId.values()].map(r => (r.route !== 'camera' && !r.blob) ? { ...r, lost: true } : r);
}

/* ---------- what to capture ---------- */
const CIRCLE = (n, level, title, angle, extra) => ({ id: 'c' + n, type: 'video', need: true, title, short: title, angle,
  tips: [
    extra,
    'Walk all the way round, slowly: about 25 seconds for one full circle. Overlap the start a little at the end.',
    'Keep the product in the middle of the screen, filling about half of it. Get as close as you can while it stays sharp; if it blurs, step back a little.',
    'Keep the same distance all the way round. Only you move: the product and the stand stay still.'
  ] });
const SHOT = {
  setup: { id: 'setup', type: 'setup', title: 'Before you start' },
  c1: CIRCLE(1, 'low', 'Circle 1 · low', 12, 'Hold the phone low, at the height of the middle of the product, looking straight at it.'),
  c2: CIRCLE(2, 'middle', 'Circle 2 · middle', 40, 'Raise the phone so it looks down at the product at about 45°.'),
  c3: CIRCLE(3, 'high', 'Circle 3 · high', 68, 'Hold the phone high, looking down steeply, almost from above. Keep all of the top in view.'),
  c4: { id: 'c4', type: 'video', need: false, title: 'Extra · turned over', short: 'Turned over', angle: 40, flip: true,
    tips: ['Only if the underside matters (a macaron foot, a moulded base). Otherwise skip.', 'Turn the piece over gently, put it back on the stand, and do one middle circle (about 45°).'] },
  f_top: { id: 'f_top', type: 'photo', need: true, face: 'top', title: 'Top face', short: 'Top',
    tips: ['Hold the phone flat above the box, the front edge of the box at the bottom of the screen.'] },
  f_front: { id: 'f_front', type: 'photo', need: true, face: 'front', title: 'Front face', short: 'Front', tips: ['Straight on to the front, phone upright, at the height of the middle of the face.'] },
  f_back: { id: 'f_back', type: 'photo', need: true, face: 'back', title: 'Back face', short: 'Back', tips: ['Turn the box round (or walk round). Straight on to the back.'] },
  f_left: { id: 'f_left', type: 'photo', need: true, face: 'left', title: 'Left side', short: 'Left', tips: ['The left side as you face the front. Straight on.'] },
  f_right: { id: 'f_right', type: 'photo', need: true, face: 'right', title: 'Right side', short: 'Right', tips: ['The right side as you face the front. Straight on.'] },
  f_bottom: { id: 'f_bottom', type: 'photo', need: true, face: 'bottom', title: 'Bottom face', short: 'Bottom',
    tips: ['Turn the box over towards you, so its front edge is now at the top of the screen. Phone flat above it.'] },
  in1: { id: 'in1', type: 'photo', need: false, face: 'inside', title: 'Inside, open', short: 'Inside',
    tips: ['Optional. Open the box and take one photo straight down into it, and the inside of the lid if it is printed (a second photo is fine: take it, then retake this step with "Add another").'] }
};
const FACE_TIPS = ['Take the face photos on a plain table, not the scan mat (its print confuses the corner finder).',
  'The whole face in the picture with a little table showing all round it: the Mac finds the four corners and straightens it.',
  'No bright reflection on the face: tilt the phone a little if you see one, or turn off the overhead light.', 'Fill the screen with the face as much as you can. No flash.'];
const PLAN = { food: ['setup', 'c1', 'c2', 'c3', 'c4'], box: ['setup', 'c1', 'c2', 'c3', 'f_top', 'f_front', 'f_back', 'f_left', 'f_right', 'f_bottom', 'in1'] };
const SETUP_TIPS = {
  food: ['Soft, even light: by a window with no direct sun, or in a light box. No flash, no torch.',
    'Put the piece on a small stand, like an upturned glass or egg cup, so the camera sees all round it, down to its bottom edge.',
    'Put a printed page (a newspaper is ideal) on the table under the stand: the Mac uses the print to follow the camera.',
    'Handle the piece with gloves or tongs; brush off loose crumbs or cocoa that should not be there.',
    'Clean the camera lens.'],
  box: ['Soft, even light: by a window with no direct sun, or in a light box. No flash, no torch. Glossy black boxes are the hardest: avoid lamps that make a bright stripe on them.',
    'Stand the box on something smaller than it (a jar lid, a small cup) on the scan mat, so the walls are clear right down to the bottom edge.',
    'Light from the sides as well as above: walls filmed in shadow come out too dark.',
    'Close the box properly. Wipe fingerprints and dust off it.',
    'If the box carries a client\'s logo or text, the scans stay in-house: they go only to the Mac, never online.',
    'Clean the camera lens.']
};

const planFor = it => PLAN[it.plan].map(id => SHOT[id]);
const sid = (it, id) => it.key + '|' + id;
const shotsOf = it => SHOTS.filter(s => s.item === it.key && !s.lost);
const need = it => planFor(it).filter(s => s.need);
function status(it) {
  const mine = shotsOf(it), req = need(it), have = req.filter(s => mine.some(m => m.shot === s.id)).length, unsent = mine.filter(m => !m.sent).length;
  const sentAt = LS.get('sent.' + it.key, null);
  if (!mine.length) return sentAt ? { cls: 'sent', txt: 'Sent ' + new Date(sentAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), n: 0 } : { cls: 'todo', txt: 'Not scanned', n: 0 };
  if (!unsent) return { cls: 'sent', txt: 'Sent', n: 0 };
  if (have >= req.length) return { cls: 'done', txt: 'Captured', n: unsent };
  return { cls: 'part', txt: have + ' of ' + req.length, n: unsent };
}
const sizeTxt = it => it.size ? `${fmt(it.size.w)} × ${fmt(it.size.d)} × ${fmt(it.size.h)} mm` : 'Size: to come';
const fmt = v => (Math.round(v * 10) / 10).toString();

/* ---------- small helpers ---------- */
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200); }
function busy(msg) { const d = document.createElement('div'); d.className = 'busy'; d.textContent = msg; document.body.appendChild(d); return () => d.remove(); }
const stamp = d => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
const extOf = (mime, name) => { const m = (name || '').match(/\.([a-z0-9]+)$/i); if (m) return m[1].toLowerCase(); return ({ 'video/quicktime': 'mov', 'video/mp4': 'mp4', 'image/jpeg': 'jpg', 'image/heic': 'heic', 'image/png': 'png' })[mime] || 'bin'; };
const mb = b => (b / 1048576).toFixed(b > 104857600 ? 0 : 1) + ' MB';
function pick(accept, capture) {
  return new Promise(res => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept; if (capture) i.setAttribute('capture', 'environment');
    i.style.display = 'none'; document.body.appendChild(i);
    i.addEventListener('change', () => { res(i.files && i.files[0] || null); i.remove(); }, { once: true });
    i.click();
  });
}
function videoMeta(blob) {
  return new Promise(res => {
    const v = document.createElement('video'), u = URL.createObjectURL(blob); let done = false;
    const fin = m => { if (done) return; done = true; URL.revokeObjectURL(u); res(m); };
    v.preload = 'metadata'; v.muted = true; v.playsInline = true;
    v.onloadedmetadata = () => fin({ w: v.videoWidth, h: v.videoHeight, dur: v.duration });
    v.onerror = () => fin({}); setTimeout(() => fin({}), 10000); v.src = u;
  });
}
async function imageMeta(blob) { try { const b = await createImageBitmap(blob); const m = { w: b.width, h: b.height }; b.close && b.close(); return m; } catch (e) { return {}; } }

/* ---------- quality checks shown after each shot ---------- */
function checks(rec) {
  const out = [];
  if (rec.route === 'camera') { out.push(['ok', 'Noted. Record it in the Camera app, then AirDrop the video from Photos with the rest. The Mac matches it by the time it was recorded.']); return out; }
  if (rec.kept === 'memory') out.push(['warn', '<b>This iPhone would not save the file</b>, so it is kept only while the app stays open. Send it to the Mac before closing the app.']);
  const short = Math.min(rec.w || 0, rec.h || 0);
  if (rec.type === 'video') {
    if (!short) out.push(['warn', 'Could not read this video\'s size. It is kept; the Mac will check it.']);
    else if (short < 1080) out.push(['bad', `<b>Low quality: ${rec.w} × ${rec.h}.</b> Safari made the video smaller. Switch this phone to the Camera app route (button below) for full quality.`]);
    else out.push(['ok', `<b>Quality ${short >= 2160 ? '4K' : short >= 1440 ? 'high' : 'full HD'}</b> (${rec.w} × ${rec.h}).`]);
    if (rec.dur) {
      if (rec.dur < 12) out.push(['warn', `<b>Short: ${Math.round(rec.dur)} s.</b> A full circle needs about 20 to 30 s. Retake if you went round quickly.`]);
      else if (rec.dur > 90) out.push(['warn', `Long: ${Math.round(rec.dur)} s. Fine, the file is just bigger (${mb(rec.size)}).`]);
      else out.push(['ok', `Length ${Math.round(rec.dur)} s, ${mb(rec.size)}.`]);
    }
  } else {
    if (!short) out.push(['warn', 'Could not read this photo\'s size. It is kept.']);
    else if (short < 1500) out.push(['warn', `<b>Small photo: ${rec.w} × ${rec.h}.</b> Fine for a stand-in, not for print detail.`]);
    else out.push(['ok', `Photo ${rec.w} × ${rec.h}, ${mb(rec.size)}.`]);
  }
  return out;
}

/* ---------- drawings (plain SVG, no images) ---------- */
function drawCircle(angle, flip) {
  const cx = 180, cy = 150, R = 110, a = angle * Math.PI / 180, px = cx - R * Math.cos(a), py = cy - R * Math.sin(a);
  const ph = `<g transform="translate(${px},${py}) rotate(${-angle})"><rect x="-7" y="-15" width="14" height="30" rx="2" fill="#0b0b0b"/><circle cx="4" cy="-9" r="2" fill="#fff"/></g>`;
  const piece = flip ? `<path d="M160 150 h40 l-6 -16 h-28 z" fill="#5a3a26"/><text x="180" y="176" text-anchor="middle" font-size="11" fill="#6e6a63">turned over</text>`
    : `<rect x="160" y="128" width="40" height="22" fill="#5a3a26"/>`;
  return `<svg viewBox="0 0 360 200" role="img" aria-label="Phone height for this circle">
    <line x1="20" y1="150" x2="340" y2="150" stroke="#b9b3a8" stroke-width="2"/>
    <path d="M${cx - R} ${cy} A${R} ${R} 0 0 1 ${cx + R} ${cy}" fill="none" stroke="#cfc9be" stroke-dasharray="4 5"/>
    ${piece}
    <line x1="${px}" y1="${py}" x2="180" y2="140" stroke="#0b0b0b" stroke-dasharray="2 4"/>${ph}
    <ellipse cx="180" cy="186" rx="70" ry="9" fill="none" stroke="#0b0b0b" stroke-width="1.2"/><path d="M246 183 l6 4 -7 3" fill="none" stroke="#0b0b0b"/>
    <text x="180" y="22" text-anchor="middle" font-size="12" fill="#6e6a63">phone at about ${angle}° · walk all the way round</text></svg>`;
}
function drawFace(face) {
  const cells = { back: [1, 0], left: [0, 1], top: [1, 1], right: [2, 1], front: [1, 2], bottom: [1, 3] }, W = 70, H = 46, x0 = 75, y0 = 8;
  let s = '';
  for (const [f, [c, r]] of Object.entries(cells)) {
    const on = f === face, x = x0 + c * W, y = y0 + r * H;
    s += `<rect x="${x}" y="${y}" width="${W}" height="${H}" fill="${on ? '#0b0b0b' : '#fff'}" stroke="#0b0b0b"/><text x="${x + W / 2}" y="${y + H / 2 + 4}" text-anchor="middle" font-size="11" fill="${on ? '#fff' : '#6e6a63'}">${f}</text>`;
  }
  if (face === 'inside') s = `<path d="M110 140 h140 v-60 h-140 z" fill="#fff" stroke="#0b0b0b"/><path d="M110 80 l30 -50 h140 l-30 50" fill="#0b0b0b"/><text x="180" y="120" text-anchor="middle" font-size="12" fill="#6e6a63">open · straight down</text>`;
  return `<svg viewBox="0 0 360 200" role="img" aria-label="Which face">${s}</svg>`;
}

/* ---------- screens ---------- */
let state = { tab: LS.get('tab', 'Pieces'), q: '', only: 'all' };
function setBar(html, fn) { if (!html) { bar.hidden = true; bar.innerHTML = ''; return; } bar.hidden = false; bar.innerHTML = html; if (fn) fn(bar); }
function header(back) { $('#back').hidden = !back; $('#ver').textContent = VERSION.replace('zcapture-', 'v'); }
$('#back').addEventListener('click', () => history.length > 1 ? history.back() : (location.hash = ''));

function home() {
  header(false);
  const prods = C.items.filter(i => i.kind === 'product' && !i.offsite), pcs = C.items.filter(i => i.kind === 'piece');
  const cap = list => list.filter(i => ['done', 'sent'].includes(status(i).cls)).length;
  const tabs = ['Pieces', 'Year-round', 'Occasions', 'Test'];
  const q = state.q.trim().toLowerCase();
  let items = C.items.filter(i => i.group === state.tab || (state.tab === 'Pieces' && i.kind === 'piece'));
  if (q) { const ws = q.split(/\s+/); items = C.items.filter(i => { const t = (i.name + ' ' + i.section).toLowerCase(); return ws.every(w => t.includes(w)); }); }
  if (state.only === 'todo') items = items.filter(i => status(i).cls === 'todo');
  if (state.only === 'started') items = items.filter(i => status(i).cls !== 'todo');
  const secs = [...new Set(items.map(i => i.section))].sort((a, b) => C.sections.indexOf(a) - C.sections.indexOf(b));
  view.innerHTML = `
    <div class="kicker">NACROL · 3D capture</div>
    <h1>What are we scanning?</h1>
    <div class="stats"><div><b>${cap(pcs)}<small style="font-size:14px"> / ${pcs.length}</small></b><span>pieces captured</span></div>
      <div><b>${cap(prods)}<small style="font-size:14px"> / ${prods.length}</small></b><span>products captured</span></div></div>
    <input class="search" id="q" type="search" placeholder="Search a product or piece" value="${esc(state.q)}" autocomplete="off">
    <div class="seg">${tabs.map(t => `<button data-tab="${t}" class="${t === state.tab && !q ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="filt">${[['all', 'All'], ['todo', 'Not scanned'], ['started', 'Started or sent']].map(([k, l]) => `<button class="chipbtn ${state.only === k ? 'on' : ''}" data-only="${k}">${l}</button>`).join('')}</div>
    ${secs.map(sec => { const its = items.filter(i => i.section === sec); return `
      <div class="sec">${esc(sec)}<small>${cap(its)} of ${its.length}</small></div>
      <div class="list">${its.map(row).join('')}</div>`; }).join('') || '<div class="empty">Nothing here.</div>'}
    <h2>Settings</h2>
    <div class="card small">
      <div><b>Videos are recorded:</b> ${route() === 'app' ? 'in this app (one tap; the quality is checked after each video)' : 'in the iPhone Camera app (full quality; AirDrop them from Photos)'}.</div>
      <div class="btns"><button class="btn quiet" id="route">Switch to ${route() === 'app' ? 'the Camera app route' : 'recording in this app'}</button></div>
      <div class="muted">Product list from NACROL, ${esc(C.updated || '')}. Sizes come from the sizes table.</div>
    </div>`;
  const qi = $('#q');
  qi.addEventListener('input', () => { state.q = qi.value; const pos = qi.selectionStart; home(); const n = $('#q'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} });
  view.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { state.tab = b.dataset.tab; state.q = ''; LS.set('tab', state.tab); home(); });
  view.querySelectorAll('[data-only]').forEach(b => b.onclick = () => { state.only = b.dataset.only; home(); });
  view.querySelectorAll('[data-key]').forEach(b => b.onclick = () => go('item', b.dataset.key));
  $('#route').onclick = () => { LS.set('route', route() === 'app' ? 'camera' : 'app'); home(); toast(route() === 'app' ? 'Videos: recorded in this app' : 'Videos: recorded in the Camera app'); };
  const unsent = [...new Set(SHOTS.filter(s => !s.sent).map(s => s.item))].filter(k => byKey[k]);
  setBar(unsent.length ? `<button class="btn" id="sendall">Send to Mac · ${unsent.length} ${unsent.length > 1 ? 'products' : 'product'}</button>` : '', b => { $('#sendall', b).onclick = () => send(unsent.map(k => byKey[k])); });
}
function row(it) {
  const st = status(it);
  return `<button class="row" data-key="${esc(it.key)}"><div class="nm"><b>${esc(it.name)}</b><span>${esc(sizeTxt(it))}${it.offsite ? ' · not on the website' : ''}</span></div>
    <span class="pill ${st.cls}">${esc(st.txt)}</span><span class="go">›</span></button>`;
}

function item(key) {
  const it = byKey[key]; if (!it) return go('');
  header(true);
  const plan = planFor(it).filter(s => s.type !== 'setup'), mine = shotsOf(it), st = status(it);
  view.innerHTML = `
    <div class="kicker">${esc(it.section)}${it.kind === 'product' ? ' · ' + esc(it.group) : ''}</div>
    <h1>${esc(it.name)}</h1>
    <dl class="facts card">
      <dt>Size</dt><dd>${esc(it.size ? sizeTxt(it) : 'To come (from the sizes table)')}${it.size && it.size.source ? ' <span class="muted small">(' + esc(it.size.source) + ')</span>' : ''}</dd>
      ${it.holds ? `<dt>Holds</dt><dd>${esc(it.holds)}</dd>` : ''}
      <dt>Capture</dt><dd>${it.plan === 'food' ? 'Walk-around: 3 circles (+ optional turned over)' : 'Walk-around of the closed box (3 circles) + a photo of each face'}</dd>
      <dt>Status</dt><dd><span class="pill ${st.cls}">${esc(st.txt)}</span></dd>
      ${it.url ? `<dt>Website</dt><dd><a href="${esc(it.url)}" target="_blank" rel="noopener">Open the product page</a></dd>` : ''}
      ${it.note ? `<dt>Note</dt><dd class="small">${esc(it.note)}</dd>` : ''}
    </dl>
    ${it.plan === 'box' ? '<p class="small muted">The 3D scan gives the box its real look. The clean box that opens is built in Blender from its sizes, so the sizes table must have this box before it is built.</p>' : ''}
    <div class="btns"><button class="btn" id="start">${mine.length ? 'Continue scans' : 'Take scans'}</button></div>
    ${mine.some(m => !m.sent && m.kept === 'memory') ? '<div class="check warn"><b>Some shots are only kept while the app stays open</b> (this iPhone would not save them). Send to Mac before closing the app.</div>' : ''}
    <h2>Shots</h2>
    <div class="shots">${plan.map(s => shotRow(it, s, mine)).join('')}</div>
    ${mine.length ? `<div class="btns two"><button class="btn quiet" id="clear">Remove from phone</button><button class="btn quiet" id="zip">Download as zip</button></div>` : ''}`;
  $('#start').onclick = () => { const first = planFor(it).findIndex(s => s.type === 'setup' ? !mine.length : !mine.some(m => m.shot === s.id) && s.need); go('scan', key, Math.max(0, first)); };
  view.querySelectorAll('[data-step]').forEach(b => b.onclick = () => go('scan', key, +b.dataset.step));
  const cl = $('#clear'); if (cl) cl.onclick = () => clearItem(it);
  const z = $('#zip'); if (z) z.onclick = () => zip([it]);
  thumbs();
  const unsent = mine.filter(m => !m.sent).length;
  setBar(unsent ? `<button class="btn" id="send">Send to Mac · ${unsent} ${unsent > 1 ? 'shots' : 'shot'}</button>` : '', b => { $('#send', b).onclick = () => send([it]); });
}
function shotRow(it, s, mine) {
  const r = mine.find(m => m.shot === s.id), idx = planFor(it).indexOf(s);
  const sub = r ? (r.route === 'camera' ? 'Camera app · AirDrop the video' : (r.w ? r.w + ' × ' + r.h : '') + (r.dur ? ' · ' + Math.round(r.dur) + ' s' : '') + ' · ' + mb(r.size)) + (r.sent ? ' · sent' : '') : (s.need ? 'To do' : 'Optional');
  return `<button class="row shot" data-step="${idx}"><div class="th" ${r && r.type === 'photo' && r.blob ? `data-thumb="${esc(r.id)}"` : ''}>${r ? (r.type === 'video' ? '▶' : '') : (s.type === 'video' ? '○' : '□')}</div>
    <div class="nm">${esc(s.title)}<span>${esc(sub)}</span></div><span class="tick">${r ? '✓' : ''}</span></button>`;
}
const urls = [];
function thumbs() { urls.splice(0).forEach(u => URL.revokeObjectURL(u)); view.querySelectorAll('[data-thumb]').forEach(el => { const r = SHOTS.find(s => s.id === el.dataset.thumb); if (r && r.blob) { const u = URL.createObjectURL(r.blob); urls.push(u); el.innerHTML = `<img src="${u}" alt="">`; } }); }

function scan(key, step) {
  const it = byKey[key]; if (!it) return go('');
  header(true);
  const plan = planFor(it), s = plan[step]; if (!s) return go('item', key);
  const mine = shotsOf(it), rec = mine.find(m => m.shot === s.id);
  const dots = plan.map((p, i) => `<i class="${i === step ? 'on' : (p.type === 'setup' || mine.some(m => m.shot === p.id)) && i < step ? 'done' : ''}"></i>`).join('');
  const nextStep = () => step + 1 < plan.length ? go('scan', key, step + 1, true) : go('item', key, null, true);
  let body;
  if (s.type === 'setup') {
    body = `<ul class="tips">${SETUP_TIPS[it.plan].map(t => `<li>${esc(t)}</li>`).join('')}</ul>
      <div class="check">In the camera, <b>press and hold on the product</b> until it says AE/AF LOCK: the focus and light then stay fixed for the whole circle.</div>
      ${it.plan === 'box' ? '' : '<div class="check">Small pieces: about 15 to 20 cm away. If the camera cannot focus that close, step back and zoom to 2×.</div>'}
      <div class="btns"><button class="btn" id="go">Start</button></div>`;
  } else {
    const isV = s.type === 'video', cam = isV && route() === 'camera';
    body = `<div class="illu">${isV ? drawCircle(s.angle, s.flip) : drawFace(s.face)}</div>
      <ul class="tips">${s.tips.concat(isV ? [] : s.face === 'inside' ? [] : FACE_TIPS).map(t => `<li>${esc(t)}</li>`).join('')}</ul>
      ${cam ? `<div class="check"><b>Camera app route.</b> Open the Camera app, choose Video (4K if you can), record this circle, then come back here and tap the button below.</div>` : ''}
      <div id="result">${rec ? resultHtml(rec) : ''}</div>
      <div class="btns">
        ${cam ? `<button class="btn" id="cam">${rec ? 'Recorded it again' : 'I have recorded it'}</button>`
              : `<button class="btn" id="take">${rec ? (isV ? 'Record again' : 'Take again') : isV ? 'Record this circle' : 'Take the photo'}</button>`}
        ${rec ? '<button class="btn ghost" id="next">Next</button>' : `<button class="btn quiet" id="skip">${s.need ? 'Skip for now' : 'Skip (optional)'}</button>`}
        ${!cam ? `<button class="link" id="lib">${isV ? 'Choose a video already recorded' : 'Choose a photo already taken'}</button>` : ''}
      </div>`;
  }
  view.innerHTML = `<div class="kicker">${esc(it.name)} · step ${step + 1} of ${plan.length}</div><h1>${esc(s.title)}</h1><div class="stepno">${dots}</div>${body}`;
  setBar('');
  if (s.type === 'setup') { $('#go').onclick = () => { LS.set('t0.' + it.key, Date.now()); nextStep(); }; return; }
  if (s.type === 'video' && route() === 'camera') LS.set('t0.' + sid(it, s.id), Date.now());    // the recording starts after this screen opened
  const take = async lib => {
    const f = await pick(s.type === 'video' ? 'video/*' : 'image/*', !lib); if (!f) return;
    const done = busy('Checking…');
    try {
      const meta = s.type === 'video' ? await videoMeta(f) : await imageMeta(f);
      try { navigator.storage && navigator.storage.persist && await navigator.storage.persist(); } catch (e) {}
      const r = { id: sid(it, s.id), item: it.key, shot: s.id, type: s.type, route: 'app', blob: f, mime: f.type, orig: f.name, size: f.size, ...meta, at: Date.now(), sent: false };
      r.kept = await save(r);
      await refresh(); scan(key, step); window.scrollTo(0, document.body.scrollHeight);
    } catch (e) { toast('Something went wrong reading this file (' + (e && (e.name + ': ' + e.message) || 'error') + '). Please take it again.'); }
    finally { done(); }
  };
  const tk = $('#take'); if (tk) tk.onclick = () => take(false);
  const lb = $('#lib'); if (lb) lb.onclick = () => take(true);
  const cm = $('#cam'); if (cm) cm.onclick = async () => {
    const t0 = LS.get('t0.' + sid(it, s.id), Date.now() - 120000);
    await save({ id: sid(it, s.id), item: it.key, shot: s.id, type: 'video', route: 'camera', from: t0, to: Date.now(), size: 0, at: Date.now(), sent: false });
    await refresh(); scan(key, step);
  };
  const nx = $('#next'); if (nx) nx.onclick = nextStep;
  const sk = $('#skip'); if (sk) sk.onclick = nextStep;
  const sw = $('#switch'); if (sw) sw.onclick = () => { LS.set('route', 'camera'); scan(key, step); toast('Videos: recorded in the Camera app'); };
  if (rec && rec.blob && rec.type === 'photo') { const u = URL.createObjectURL(rec.blob); urls.push(u); const im = new Image(); im.className = 'preview'; im.src = u; im.alt = ''; $('#result').appendChild(im); }
}
function resultHtml(rec) {
  const low = rec.type === 'video' && rec.route === 'app' && rec.w && Math.min(rec.w, rec.h) < 1080;
  return checks(rec).map(([c, t]) => `<div class="check ${c}">${t}</div>`).join('') + (low ? '<div class="btns"><button class="btn quiet" id="switch">Use the Camera app route on this phone</button></div>' : '');
}

/* ---------- sending to the Mac ---------- */
function filesFor(items) {
  const files = [], made = new Date();
  for (const it of items) {
    const mine = shotsOf(it).filter(m => !m.sent); if (!mine.length) continue;
    const t = new Date(Math.min(...mine.map(m => m.at))), st = stamp(t), base = it.key;
    const shots = mine.map(m => {
      const name = m.route === 'camera' ? null : `zc__${base}__${m.shot}__${st}.${extOf(m.mime, m.orig)}`;
      if (name) files.push(new File([m.blob], name, { type: m.mime || 'application/octet-stream', lastModified: m.at }));
      return { shot: m.shot, type: m.type, file: name, route: m.route, w: m.w || null, h: m.h || null, seconds: m.dur ? Math.round(m.dur * 10) / 10 : null, bytes: m.size || null,
        taken: new Date(m.at).toISOString(), ...(m.route === 'camera' ? { recorded_between: [new Date(m.from).toISOString(), new Date(m.to).toISOString()] } : {}) };
    });
    const manifest = { app: 'zCapture', version: VERSION, made: made.toISOString(), session: st, phone_tz_offset_min: -made.getTimezoneOffset(),
      item: { key: it.key, kind: it.kind, name: it.name, section: it.section, plan: it.plan, folder: it.folder, size_mm: it.size || null }, shots };
    files.push(new File([JSON.stringify(manifest, null, 1)], `zc_manifest__${base}__${st}.json`, { type: 'application/json' }));
  }
  return files;
}
async function markSent(items) {
  for (const it of items) { for (const m of shotsOf(it).filter(m => !m.sent)) { m.sent = true; await save(m); } LS.set('sent.' + it.key, Date.now()); }
  await refresh();
}
async function send(items) {
  const files = filesFor(items); if (!files.length) return toast('Nothing new to send.');
  const cams = items.reduce((n, it) => n + shotsOf(it).filter(m => !m.sent && m.route === 'camera').length, 0);
  if (navigator.canShare && navigator.canShare({ files })) {
    try {
      await navigator.share({ files, title: 'zCapture scans' });
      await markSent(items); render();
      toast(cams ? `Sent. Now AirDrop the ${cams} video${cams > 1 ? 's' : ''} from Photos too.` : 'Sent. On the Mac they land in Downloads.');
    } catch (e) { if (e && e.name !== 'AbortError') toast('Sharing failed: ' + e.message + '. Try "Download as zip".'); }
  } else zip(items);
}
let jszipP;
const loadZip = () => jszipP || (jszipP = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/jszip-3.10.1.min.js'; s.onload = () => res(window.JSZip); s.onerror = rej; document.head.appendChild(s); }));
async function zip(items) {
  const files = filesFor(items); if (!files.length) return toast('Nothing new to send.');
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > 400 * 1048576 && !confirm(`The zip would be ${mb(total)}. Safari may run out of memory. Use "Send to Mac" instead if you can. Make the zip anyway?`)) return;
  const done = busy('Making the zip…');
  try {
    const JSZip = await loadZip(), z = new JSZip();
    files.forEach(f => z.file(f.name, f, { binary: true }));
    const blob = await z.generateAsync({ type: 'blob', compression: 'STORE' });
    const a = document.createElement('a'), u = URL.createObjectURL(blob);
    a.href = u; a.download = `zcapture_${stamp(new Date())}.zip`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
    toast('Zip ready. Share it to the Mac from the Files app.');
  } catch (e) { toast('Could not make the zip: ' + (e && e.message || e)); }
  finally { done(); }
}
async function clearItem(it) {
  const mine = SHOTS.filter(m => m.item === it.key), unsent = mine.filter(m => !m.sent && !m.lost).length;
  if (!confirm(unsent ? `${unsent} shot(s) of ${it.name} have NOT been sent yet. Remove them from this phone anyway?` : `Remove the sent shots of ${it.name} from this phone? (They are on the Mac.)`)) return;
  for (const m of mine) await forget(m.id);
  await refresh(); render(); toast('Removed from the phone.');
}

/* ---------- routing ---------- */
function go(screen, key, step, replace) {
  const h = screen ? '#/' + screen + '/' + encodeURIComponent(key) + (step != null ? '/' + step : '') : '#/';
  if (replace) { history.replaceState(null, '', h); render(); } else location.hash = h;
}
function render() {
  const [, screen, key, step] = (location.hash || '#/').split('/');
  window.scrollTo(0, 0);
  if (screen === 'item') item(decodeURIComponent(key));
  else if (screen === 'scan') scan(decodeURIComponent(key), +step || 0);
  else home();
}
window.addEventListener('hashchange', render);
refresh().then(render);
