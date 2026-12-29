// Practice player for Kunti Stuti, Sri Rudram and Chamakam. The text and chanting in data/ are encrypted (AES-256-GCM);
// the key is derived from the password in the browser and never leaves the device.
const $ = id => document.getElementById(id);
const body = document.body, audio = $('audio');
const RATE = 44100, PAD = 0.1;
const deva = n => String(n).replace(/\d/g, d => '०१२३४५६७८९'[d]);
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const wide = matchMedia('(min-width:900px)');

/* ---------- unlocking ---------- */
let vault, key, data;

const idb = (mode, fn) => new Promise((ok, no) => {
  const o = indexedDB.open('kunti', 1);
  o.onupgradeneeded = () => o.result.createObjectStore('k');
  o.onerror = () => no(o.error);
  o.onsuccess = () => { const t = o.result.transaction('k', mode), r = fn(t.objectStore('k')); t.oncomplete = () => { o.result.close(); ok(r.result); }; t.onerror = () => no(t.error); };
});
const recall = () => idb('readonly', s => s.get('key')).catch(() => null);
const remember = k => idb('readwrite', s => s.put({ salt: vault.salt, k }, 'key')).catch(() => {});
const forget = () => idb('readwrite', s => s.delete('key')).catch(() => {});

async function derive(pw) {
  const m = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw.normalize('NFKC').trim()), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(vault.salt), iterations: vault.iter }, m, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}
const decrypt = (k, iv, d) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, k, d);

async function unlock(k) {                       // throws if the key is wrong
  data = JSON.parse(new TextDecoder().decode(await decrypt(k, vault.text.iv, bytes(vault.text.ct))));
  key = k;
}

$('peek').onclick = e => { const show = $('pw').type === 'password'; $('pw').type = show ? 'text' : 'password'; e.target.textContent = show ? 'Hide' : 'Show'; e.target.setAttribute('aria-pressed', show); $('pw').focus(); };
$('lockForm').onsubmit = async e => {
  e.preventDefault();
  const b = $('openBtn'); b.disabled = true; b.textContent = 'Opening…'; $('pwmsg').textContent = '';
  try {
    if (!vault) await loadVault();
    const k = await derive($('pw').value);
    try { await unlock(k); } catch { throw new Error('wrong'); }
    if ($('remember').checked) await remember(k); else await forget();
    $('pw').value = '';
    start();
  } catch (err) {
    $('pwmsg').textContent = err.message === 'wrong' ? 'That password didn’t work. Check it and try again.' : 'Couldn’t load the app. Check your connection and try again.';
    if (err.message === 'wrong') $('pw').select();
  }
  b.disabled = false; b.textContent = 'Open';
};
$('lockBtn').onclick = async () => { pause(); await forget(); location.replace(location.pathname); };

async function loadVault() { const r = await fetch('data/vault.json'); if (!r.ok) throw new Error('net'); vault = await r.json(); }

/* ---------- the encrypted chanting: one file per text, downloaded once and kept for offline use ---------- */
const BOOKS = [
  { id: 'k', title: 'कुन्ती स्तुति', name: 'Kunti Stuti', sub: 'Śrīmad Bhāgavatam 1.8, shlokas 18 to 43' },
  { id: 'r', title: 'रुद्रम्', name: 'Sri Rudram', sub: 'Namakam, from the Krishna Yajur Veda' },
  { id: 'c', title: 'चमकम्', name: 'Chamakam', sub: 'From the Krishna Yajur Veda' },
];
const packs = {}, state = {};                    // per text: its sound, and a line about the download
const info = b => b === 'k' ? vault.audio : vault.packs[b];
const say = (b, t) => { state[b] = t; drawState(); };
function drawState() {
  if (!data) return;
  const need = set.tab === 'list' && !choosing ? [...new Set(items().map(p => p.b))] : [set.book], open = need.find(b => !state[b]?.startsWith('Saved'));
  $('offline').textContent = state[open ?? need[0]] ?? '';
}
function loadPack(b) {
  return packs[b] ??= (async () => {
    const { file, bytes: size, iv } = info(b), url = 'data/' + file, store = await caches.open('kunti-audio').catch(() => null);
    let hit = await store?.match(url), buf;
    if (hit) buf = await hit.arrayBuffer();
    else {
      say(b, 'Downloading the chanting…');
      const r = await fetch(url); if (!r.ok) throw new Error('net');
      const rd = r.body.getReader(), out = new Uint8Array(size); let n = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; out.set(value, n); n += value.length; say(b, `Downloading the chanting: ${Math.floor(n / size * 100)}%`); }
      if (n !== size) throw new Error('net');
      buf = out.buffer;
      if (store) {
        const used = new Set(BOOKS.map(x => info(x.id)?.file));
        for (const q of await store.keys()) if (!used.has(q.url.split('/').pop())) await store.delete(q);      // only files no longer in use
        await store.put(url, new Response(buf.slice(0))).catch(() => {});
      }
    }
    const plain = await decrypt(key, iv, buf);
    say(b, 'Ready to play.');
    if (store && await store.match(url)) navigator.serviceWorker?.ready.then(() => say(b, 'Saved on this device. It works without internet.'));
    navigator.storage?.persist?.().catch(() => {});
    return plain;
  })().catch(e => { delete packs[b]; say(b, 'The chanting didn’t download. Check your connection, then press play to try again.'); throw e; });
}

/* ---------- settings ---------- */
const DEF = { unit: 'full', reps: 3, loop: false, speed: 1, gap: 'short', auto: true, swara: true, at: 'k18', book: 'k', src: 'all', tab: 'all', list: {}, again: false };
let set = { ...DEF }; try { set = { ...DEF, ...JSON.parse(localStorage.kunti ?? '{}') }; } catch {}
if (/^\d+$/.test(set.at)) set.at = 'k' + set.at;                                                               // from before there were three texts
set.list = Object.fromEntries(Object.entries(set.list).map(([k, n]) => [/^\d+$/.test(k) ? 'k' + k : k, n]));
const save = () => { try { localStorage.kunti = JSON.stringify(set); } catch {} };
const marks = t => set.swara ? t : t.replace(/[\u0951\u0952\u1cda]/g, '');

/* ---------- pieces: a shloka, a whole anuvaka, or one part of an anuvaka ---------- */
let P = [], byId = {};
function build() {
  P = data.verses.map(v => ({ id: 'k' + v.n, b: 'k', n: v.n, num: deva(v.n), title: 'श्लोक ' + deva(v.n), name: `shloka ${v.n}`,
    parts: v.h.map((t, h) => ({ t, end: h ? '॥' : '।' })), at: [0, v.split], sec: v.dur[0] + v.dur[1], clip: String(v.n) }));
  for (const bk of data.vedic ?? []) for (const s of bk.secs) {
    const id = bk.id + s.n, whole = { id, b: bk.id, n: s.n, num: s.num ?? deva(s.n), title: s.title ?? 'अनुवाक ' + deva(s.n), name: s.name ?? `anuvaka ${s.n}`,
      parts: s.parts.map(q => ({ t: q.t })), at: s.parts.map(q => PAD + q.a), sec: s.dur, from: 0, to: s.dur, s };
    const one = s.parts.map((q, i) => ({ id: `${id}.${i + 1}`, b: bk.id, up: id, k: i, num: `${whole.num}.${deva(i + 1)}`, title: `${whole.title}.${deva(i + 1)}`, name: `${whole.name}, part ${i + 1}`,
      parts: [{ t: q.t }], at: [0], sec: q.b - q.a, from: q.a, to: q.b, s }));
    whole.subs = one.length > 1 ? one : []; P.push(whole, ...whole.subs);
  }
  P.forEach((p, i) => { p.i = i; byId[p.id] = p; });
}
const now = () => byId[cur.id];
const halves = p => p.b === 'k' && set.unit === 'half';
const hashOf = p => '#' + (p.b === 'k' ? p.n : p.id);
const fromHash = () => { const h = location.hash.slice(1); return byId[/^\d+$/.test(h) ? 'k' + h : h]; };
const cap = t => t[0].toUpperCase() + t.slice(1);

/* ---------- playback: each repeat is one sound file = chanting + the pause after it ---------- */
let cur = { id: 'k18', h: 0 }, rep = 1, playing = false, gen = 0, track = null, turnAt = 0, primed = false;
const items = () => P.filter(p => set.list[p.id]);                                                            // my practice, in the order of the texts
const reps = () => set.src === 'list' ? set.list[cur.id] ?? 1 : set.reps;
const endless = () => set.src === 'all' && set.loop;
function step(c, d) {                            // the piece before or after c, within its text or my practice
  const p = byId[c.id];
  if (halves(p) && c.h + d >= 0 && c.h + d <= 1) return { id: c.id, h: c.h + d };
  const q = (set.src === 'list' ? items() : P.filter(x => x.b === p.b && !x.up === !p.up)).filter(x => d > 0 ? x.i > p.i : x.i < p.i).at(d > 0 ? 0 : -1);
  return q ? { id: q.id, h: halves(q) && d < 0 ? 1 : 0 } : null;
}
const made = new Map();                          // decoded sound, newest last
function decode(b, name, [o, n], sec) {
  const k = b + name; let m = made.get(k);
  if (m) made.delete(k);
  else {
    m = { sec, s: (async () => {
      const f = (await new OfflineAudioContext(1, 1, RATE).decodeAudioData((await loadPack(b)).slice(o, o + n))).getChannelData(0), s = new Int16Array(f.length);
      for (let i = 0; i < f.length; i++) s[i] = Math.max(-1, Math.min(1, f[i])) * 32767;
      return s;
    })() };
    m.s.catch(() => made.delete(k));
  }
  made.set(k, m);
  let all = 0; for (const x of made.values()) all += x.sec;
  for (const [q, x] of made) { if (all <= 420 || made.size <= 2) break; made.delete(q); all -= x.sec; }      // about 35 MB at most
  return m.s;
}
const TICK = .05, LEAD = .3;                     // an anuvaka's file starts with a click at TICK, so cuts land exactly even if a browser's decoder adds a delay
async function samples(c) {
  const p = byId[c.id];
  if (p.b === 'k') { const name = p.clip + (halves(p) ? 'ab'[c.h] : ''); return decode('k', name, data.clips[name], p.sec); }
  const s = await decode(p.b, p.s.n, p.s.clip, p.s.dur);
  let top = 0; for (let i = 0; i < .2 * RATE; i++) if (Math.abs(s[i]) > Math.abs(s[top])) top = i;
  const zero = top - Math.round(TICK * RATE) + Math.round(LEAD * RATE), a = zero + Math.round(p.from * RATE), part = s.subarray(a, zero + Math.round(p.to * RATE));
  const pad = Math.round(PAD * RATE), out = new Int16Array(part.length + 2 * pad), fade = Math.round(.012 * RATE);
  out.set(part, pad);
  for (let i = 0; i < fade; i++) { out[pad + i] *= i / fade; out[pad + part.length - 1 - i] *= i / fade; }
  return out;
}
function wav(s, tail) {
  const n = s.length + tail, b = new ArrayBuffer(44 + n * 2), d = new DataView(b), str = (o, t) => [...t].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, RATE, true); d.setUint32(28, RATE * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); str(36, 'data'); d.setUint32(40, n * 2, true);
  new Int16Array(b, 44).set(s); return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}
async function load(restart = true) {            // puts the current clip into the player
  const g = ++gen; if (restart) rep = 1;
  $('play').setAttribute('aria-busy', 'true'); draw();
  try {
    let s = await samples(cur); if (g !== gen) return false;
    if (set.gap === 'none') s = s.subarray(Math.floor(.08 * RATE), s.length - Math.floor(.08 * RATE));
    const voice = s.length / RATE, tail = set.gap === 'none' ? 0 : set.gap === 'short' ? .3 : voice;
    turnAt = set.gap === 'turn' ? voice : Infinity;
    const old = track; track = wav(s, Math.round(tail * RATE));
    audio.src = track; audio.defaultPlaybackRate = audio.playbackRate = set.speed; audio.preservesPitch = audio.webkitPreservesPitch = true;
    if (old) URL.revokeObjectURL(old);
    const n = step(cur, 1); if (n) samples(n).catch(() => {});                                                // have the next one ready
    return true;
  } catch { if (g === gen) { playing = false; draw(); } return false; }
  finally { if (g === gen) { $('play').removeAttribute('aria-busy'); tick(); } }
}
function prime() {                               // iPhone: the first sound must start inside the tap itself
  if (primed) return; primed = true;
  const u = wav(new Int16Array(441), 0); audio.src = u; audio.play().catch(() => {}); track = null;
}
async function play() {
  playing = true; if (set.src === 'list' && !items().length) set.src = 'all';
  if (!track) { prime(); if (!await load(false)) return; }
  if (!playing) return;
  try { await audio.play(); wake(); } catch (e) { if (e.name !== 'AbortError') playing = false; }
  draw();
}
function pause() { playing = false; audio.pause(); lamp?.release().catch(() => {}); lamp = null; draw(); }
async function go(c, start = playing) {
  cur = c; set.at = c.id; save();
  playing = start; if (start) prime(); audio.pause();
  if (await load() && playing) play();
}
const follow = () => { if (body.dataset.view === 'player') history.replaceState(history.state, '', hashOf(now())); };
audio.onended = () => {
  if (!track || !playing) return;
  if (endless() || rep < reps()) { rep++; audio.currentTime = 0; audio.play().catch(() => {}); draw(); return; }
  const mine = set.src === 'list' && items();
  const n = (mine || set.auto) && step(cur, 1) || (mine?.length && set.again ? { id: mine[0].id, h: 0 } : null);
  if (n) { go(n, true); follow(); }
  else { rep = 1; audio.currentTime = 0; pause(); }
};
audio.onpause = () => { if (audio.paused && playing && track && !audio.ended && !audio.seeking && $('play').ariaBusy !== 'true') { playing = false; draw(); } };   // e.g. a phone call
audio.onplaying = () => { if (track && !playing) { playing = true; draw(); } };

let lamp = null;
async function wake() { try { if (playing && !lamp && document.visibilityState === 'visible') { lamp = await navigator.wakeLock?.request('screen') ?? null; lamp?.addEventListener('release', () => { lamp = null; }); } } catch {} }
document.addEventListener('visibilitychange', wake);

/* ---------- drawing ---------- */
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
let shown = null, lit = -1;
function drawVerse() {
  const p = now(), k = p.id + set.swara; if (shown === k) return; shown = k; lit = -1;
  const box = $('verse'); box.replaceChildren(); box.className = p.b === 'k' ? '' : p.up || p.parts.length < 2 ? 'vedic wrap' : 'vedic wrap flow';
  if (p.id === 'k18') box.append(el('p', { className: 'uv', textContent: data.uvaca }));
  p.parts.forEach(({ t, end }, h) => {
    const d = el('div', { className: 'half' }, ...t.map(l => el('p', { textContent: marks(l) })));
    if (end) d.lastChild.append(el('span', { className: 'd', textContent: '\u00a0' + end }));
    d.onclick = () => { if (halves(p)) go({ id: p.id, h }, true); else if (p.b !== 'k' && p.parts.length > 1) seek(h); };
    box.append(d);
  });
  $('num').textContent = p.title; $('stage').scrollTop = 0; fit();
}
async function seek(h) { if (!track || !playing) await play(); if (track) { audio.currentTime = now().at[h]; tick(); } }
function fit() {                                 // the largest text that fits without breaking a printed line; wraps only on narrow screens
  const box = $('verse'), st = $('stage'); if (!st.clientWidth || !data) return;
  const W = st.clientWidth - 32, H = st.clientHeight - 8, ok = f => { box.style.fontSize = f + 'px'; return box.scrollWidth <= W + 1 && box.offsetHeight <= H; };
  let f;
  if (box.classList.contains('flow')) { box.style.fontSize = Math.max(23, Math.min(34, W / 14)) + 'px'; return; }     // a whole anuvaka scrolls
  if (box.classList.contains('vedic')) { f = Math.min(52, Math.max(34, W / 14)); while (f > 19 && !ok(f)) f--; return; }
  box.classList.remove('wrap'); f = 72; while (f > 25 && !ok(f)) f--;
  if (f > 25) return;
  box.classList.add('wrap'); f = 34; while (f > 20 && !ok(f)) f--;
}
function draw() {
  if (!data) return;
  body.classList.toggle('playing', playing);
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  drawVerse();
  const p = now(), total = endless() ? 0 : reps(), text = endless() ? `Repeat ${rep}` : `${rep} of ${total}`, mine = set.src === 'list' ? items() : [];
  $('dots').replaceChildren(...Array.from({ length: total <= 11 ? total : 0 }, (_, i) => el('i', { className: i < rep ? 'f' : '' })));
  $('rep').dataset.t = text;
  $('now').firstChild.textContent = p.title;
  $('now').lastChild.textContent = (halves(p) ? ['First half', 'Second half'][cur.h] + ', ' : '') + text;
  $('summary').textContent = [p.b === 'k' ? halves(p) ? 'Half shloka' : 'Full shloka' : p.up ? 'One part' : p.name.startsWith('anuvaka') ? 'Whole anuvaka' : cap(p.name),
    endless() ? 'non-stop' : total === 1 ? 'once' : `${total} times`, set.speed === 1 ? 'normal speed' : `${set.speed}×`].join(', ') + (set.gap === 'turn' ? ', my turn' : '');
  $('queue').textContent = mine.includes(p) ? `My practice: ${mine.indexOf(p) + 1} of ${mine.length}` : p.b === 'k' ? '' : BOOKS.find(b => b.id === p.b).name;
  document.querySelectorAll('.rows [data-id]').forEach(l => l.querySelector('.pick').setAttribute('aria-current', !choosing && l.dataset.id === cur.id && set.src === set.tab));
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: cap(p.name), artist: BOOKS.find(b => b.id === p.b).name, artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }] });
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }
  tick();
}
function tick() {
  const t = track ? audio.currentTime : 0, p = now(), turn = playing && t >= turnAt, pos = turn ? t - turnAt : t;
  const on = halves(p) ? cur.h : Math.max(0, p.at.findLastIndex(a => pos >= a - .03));
  if (on !== lit) {
    lit = on; const st = $('stage'), all = document.querySelectorAll('#verse .half'); all.forEach((d, i) => d.classList.toggle('on', i === on));
    if (p.at.length > 2 && st.scrollHeight > st.clientHeight) st.scrollTo({ top: on ? all[on].offsetTop - st.offsetTop - st.clientHeight * .25 : 0, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  }
  $('bar').firstChild.style.transform = `scaleX(${track && audio.duration ? Math.min(1, t / audio.duration) : 0})`;
  const busy = $('play').ariaBusy === 'true' && state[p.b]?.startsWith('Down'), text = busy ? state[p.b] : turn ? 'Your turn' : $('rep').dataset.t;
  if ($('rep').textContent !== text) { $('rep').textContent = text; $('rep').classList.toggle('turn', turn); }
}
(function loop() { if (data && playing) tick(); requestAnimationFrame(loop); })();

/* ---------- navigation and controls ---------- */
function route() {
  if (!data) return;
  const p = fromHash(), was = body.dataset.view;
  body.dataset.view = p ? 'player' : 'list';
  if (p && p.id !== cur.id) go({ id: p.id, h: 0 });
  if (body.dataset.view !== was && !p) document.querySelector((set.tab === 'list' ? '#pRows' : '#verses') + ' [aria-current=true]')?.scrollIntoView({ block: 'center' });
  requestAnimationFrame(fit);
}
addEventListener('hashchange', route);
$('back').onclick = () => { if (history.state?.in) history.back(); else { history.replaceState(null, '', location.pathname); route(); } };
$('now').onclick = () => { const h = hashOf(now()); if (location.hash !== h) location.hash = h; };
$('play').onclick = () => playing ? pause() : play();
const jump = d => { const n = step(cur, d); if (!n) return; go(n); follow(); };
$('prev').onclick = () => jump(-1); $('next').onclick = () => jump(1);
addEventListener('keydown', e => {
  if (!data || $('sheet').open || e.target.closest?.('input') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ' ' && !e.target.closest?.('button')) { e.preventDefault(); $('play').click(); }
  else if (e.key === 'ArrowRight') jump(1); else if (e.key === 'ArrowLeft') jump(-1);
});
if ('mediaSession' in navigator) for (const [a, f] of Object.entries({ play, pause, previoustrack: () => jump(-1), nexttrack: () => jump(1) })) try { navigator.mediaSession.setActionHandler(a, f); } catch {}

/* ---------- lists: every text, and my practice (chosen pieces, each with its own number of repeats) ---------- */
const MAX = 108; let choosing = false; const opened = new Set();
const label = p => [el('b', { lang: 'hi', textContent: p.num }), el('span', { lang: 'hi', className: p.b === 'k' ? '' : 'v', textContent: marks(p.parts[0].t[0]) })];
const clock = s => { const m = Math.floor(s / 60), r = Math.round(s % 60); return m ? `${m} min ${r} s` : `${r} s`; };
function pick(p, src) {                          // tap on a row: play it and show it
  if (p.id !== cur.id || !playing || set.src !== src) { set.src = src; go({ id: p.id, h: 0 }, true); }
  const h = hashOf(p); if (location.hash !== h) { history.pushState({ in: 1 }, '', h); route(); }
}
function setMine(id, count) {
  if (count) set.list[id] = count; else delete set.list[id];
  const o = document.querySelector(`#pRows li[data-id="${id}"]>.line output`); if (o) o.textContent = count + '×';
  change({});
}
function stepper(p) {
  const b = (t, d, w) => el('button', { type: 'button', textContent: t, ariaLabel: `${w} repeats of ${p.name}`, onclick: () => setMine(p.id, Math.min(MAX, Math.max(1, set.list[p.id] + d))) });
  return el('div', { className: 'step' }, b('−', -1, 'Fewer'), el('output', { textContent: set.list[p.id] + '×' }), b('+', 1, 'More'));
}
function row(p, mode) {                          // mode: play (all texts), mine (my practice) or choose
  const line = el('div', { className: 'line' }), li = el('li', {}, line); li.dataset.id = p.id; if (p.up) li.className = 'part';
  if (mode === 'choose') {
    const c = el('input', { type: 'checkbox', checked: !!set.list[p.id], ariaLabel: cap(p.name) });
    c.onchange = () => { setMine(p.id, c.checked ? set.reps : 0); line.querySelector('.step')?.remove(); if (c.checked) line.append(stepper(p)); };
    line.append(el('label', { className: 'pick' }, c, ...label(p)));
  } else line.append(el('button', { type: 'button', className: 'pick', ariaLabel: cap(p.name), onclick: () => pick(p, mode === 'mine' ? 'list' : 'all') }, ...label(p)));
  if (mode === 'mine' && p.b !== 'k') li.append(el('p', { className: 'note', textContent: `${BOOKS.find(b => b.id === p.b).name}, ${p.up ? 'part' : p.name.startsWith('anuvaka') ? 'whole anuvaka' : p.name}` }));
  if (mode !== 'play' && set.list[p.id]) line.append(stepper(p));
  if (mode !== 'mine' && p.subs?.length) {
    const ol = el('ol', { className: 'rows', hidden: !opened.has(p.id) }), t = el('button', { type: 'button', className: 'plain' });
    const show = () => { const on = opened.has(p.id); t.textContent = on ? 'Hide parts' : `Show ${p.subs.length} parts`; t.setAttribute('aria-expanded', on); ol.hidden = !on; if (on && !ol.firstChild) ol.append(...p.subs.map(q => row(q, mode))); };
    t.onclick = () => { opened.has(p.id) ? opened.delete(p.id) : opened.add(p.id); show(); draw(); };
    show(); li.append(el('div', { className: 'more' }, el('span', { textContent: clock(p.sec) }), t), ol);
  }
  return li;
}
function drawLists() {
  const its = items(), none = !its.length && !choosing, all = set.tab === 'all', top = P.filter(p => p.b === set.book && !p.up);
  if (now().up && now().b === set.book) opened.add(now().up);
  $('texts').hidden = !all && !choosing; $('sub').textContent = BOOKS.find(b => b.id === set.book).sub;
  $('verses').hidden = !all; $('practice').hidden = all; $('practice').className = none ? 'empty' : '';
  for (const [n, v] of [['tab', set.tab], ['book', set.book]]) document.querySelectorAll(`[name=${n}]`).forEach(r => { r.checked = r.value === v; });
  $('pTop').hidden = choosing || none; $('pBar').hidden = !choosing; $('pEmpty').hidden = !none; $('pEnd').hidden = choosing; $('againRow').hidden = none;
  $('pEdit').textContent = none ? 'Choose what to practise' : 'Change the list';
  $('verses').replaceChildren(...all ? top.map(p => row(p, 'play')) : []);
  $('pRows').replaceChildren(...all ? [] : choosing ? top.map(p => row(p, 'choose')) : its.map(p => row(p, 'mine')));
  draw(); drawSum(); drawState();
}
function drawSum() {
  const its = items(), n = its.reduce((a, p) => a + set.list[p.id], 0);
  const sec = its.reduce((a, p) => { const two = halves(p), voice = p.sec + (two ? .4 : .2); return a + set.list[p.id] * (set.gap === 'turn' ? voice * 2 : voice + (set.gap === 'short' ? .3 : 0) * (two ? 2 : 1)); }, 0) / set.speed;
  const many = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`, kunti = its.every(p => p.b === 'k');
  $('pSum').textContent = `${many(its.length, kunti ? 'shloka' : 'piece')}, ${many(n, 'repeat')}, about ${many(Math.max(1, Math.round(sec / 60)), 'minute')}`;
  $('pCount').textContent = `${its.length} chosen`; $('pNone').disabled = !its.length;
}
const choose = on => { choosing = on; drawLists(); $('list').scrollTop = 0; };
const fetchFor = () => { for (const b of set.tab === 'list' && !choosing ? new Set(items().map(p => p.b)) : [set.book]) loadPack(b).catch(() => {}); };
document.querySelectorAll('[name=tab]').forEach(r => { r.onchange = () => { set.tab = r.value; save(); choose(false); fetchFor(); }; });
$('pEdit').onclick = () => choose(true); $('pDone').onclick = () => { choose(false); fetchFor(); };
$('pAll').onclick = () => { for (const p of P) if (p.b === set.book && !p.up) set.list[p.id] ??= set.reps; save(); drawLists(); };
$('pNone').onclick = () => { set.list = {}; save(); drawLists(); };
$('pPlay').onclick = () => { const p = items()[0]; playing = false; pick(p, 'list'); };

/* ---------- settings sheet ---------- */
const sheet = $('sheet');
function drawSheet() {
  const mine = set.src === 'list', n = reps(), p = now(), vedic = p.b !== 'k';
  document.querySelectorAll('[name=unit]').forEach(r => { r.checked = r.value === set.unit; });
  document.querySelectorAll('[name=size]').forEach(r => { r.checked = r.value === (p.up ? 'part' : 'whole'); });
  document.querySelectorAll('[name=gap]').forEach(r => { r.checked = r.value === set.gap; });
  $('unitF').hidden = vedic; $('sizeF').hidden = !vedic || mine || !p.up && !p.subs.length;
  sheet.classList.toggle('mine', mine); $('repL').textContent = mine ? `Repeat ${p.name}` : 'Repeat each one';
  $('reps').textContent = n + '×'; $('less').disabled = endless() || n <= 1; $('more').disabled = endless() || n >= MAX;
  document.querySelectorAll('.again').forEach(c => { c.checked = set.again; });
  $('loop').checked = set.loop; $('auto').checked = set.auto; $('auto').disabled = set.loop; $('swara').checked = set.swara;
  $('speed').value = set.speed; $('speedO').textContent = set.speed === 1 ? 'Normal' : set.speed + '×';
}
const change = (p, reload) => { Object.assign(set, p); save(); drawSheet(); if (reload) { const was = playing; audio.pause(); playing = was; if (track || was) load(p.unit != null).then(ok => ok && playing && play()); } if (rep > reps() && !endless()) rep = reps(); draw(); drawSum(); };
$('summary').onclick = () => { drawSheet(); sheet.showModal(); };
sheet.onclick = e => { if (e.target === sheet) sheet.close(); };
document.querySelectorAll('[name=unit]').forEach(r => { r.onchange = () => { cur.h = 0; change({ unit: r.value }, now().b === 'k'); }; });
document.querySelectorAll('[name=size]').forEach(r => { r.onchange = () => { const p = now(); go({ id: p.up ?? p.subs[Math.max(0, lit)].id, h: 0 }); follow(); drawSheet(); drawLists(); }; });
document.querySelectorAll('[name=gap]').forEach(r => { r.onchange = () => change({ gap: r.value }, true); });
const bump = d => { const n = Math.min(MAX, Math.max(1, reps() + d)); if (set.src === 'list') setMine(cur.id, n); else change({ reps: n }); };
$('less').onclick = () => bump(-1); $('more').onclick = () => bump(1);
document.querySelectorAll('.again').forEach(c => { c.onchange = () => change({ again: c.checked }); });
$('loop').onchange = e => change({ loop: e.target.checked }); $('auto').onchange = e => change({ auto: e.target.checked });
$('swara').onchange = e => { change({ swara: e.target.checked }); drawLists(); };
$('speed').oninput = e => { change({ speed: +(+e.target.value).toFixed(2) }); audio.defaultPlaybackRate = audio.playbackRate = set.speed; };

/* ---------- start ---------- */
function start() {
  build();
  cur = { id: byId[set.at] ? set.at : 'k18', h: 0 }; if (!BOOKS.some(b => b.id === set.book)) set.book = 'k';
  for (const k of Object.keys(set.list)) if (!byId[k]) delete set.list[k];
  $('books').replaceChildren(...BOOKS.map(b => el('label', {}, el('input', { type: 'radio', name: 'book', value: b.id, ariaLabel: b.name, onchange: () => { set.book = b.id; save(); drawLists(); fetchFor(); } }), el('span', { lang: 'hi', textContent: b.title }))));
  $('install').hidden = !(/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone);
  body.dataset.view = 'list'; drawLists(); route();
  document.fonts?.ready.then(fit); new ResizeObserver(fit).observe($('stage'));
  samples(cur).catch(() => {}); fetchFor();
}
wide.addEventListener('change', fit);
if (navigator.serviceWorker) {                   // a new version downloads in the background; switch to it at once unless in use
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !playing && body.dataset.view !== 'lock' && performance.now() < 15000) location.reload(); });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
(async () => {
  try {
    await loadVault();
    const r = await recall();
    if (r?.salt === vault.salt) { await unlock(r.k); return start(); }
  } catch {}
  body.dataset.view = 'lock'; $('pw').focus();
})();
