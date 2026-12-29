// Kunti Stuti practice player. The text and chanting in data/ are encrypted (AES-256-GCM);
// the key is derived from the password in the browser and never leaves the device.
const $ = id => document.getElementById(id);
const body = document.body, audio = $('audio');
const RATE = 44100, PAD = 0.1;
const deva = n => String(n).replace(/\d/g, d => '०१२३४५६७८९'[d]);
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const wide = matchMedia('(min-width:900px)');

/* ---------- unlocking ---------- */
let vault, key, data, pack = null, packing = null;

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

/* ---------- the encrypted chanting: download once, keep for offline use ---------- */
function loadPack() {
  return packing ??= (async () => {
    const url = 'data/' + vault.audio.file, store = await caches.open('kunti-audio').catch(() => null);
    let hit = await store?.match(url), buf;
    if (hit) buf = await hit.arrayBuffer();
    else {
      const r = await fetch(url); if (!r.ok) throw new Error('net');
      const rd = r.body.getReader(), out = new Uint8Array(vault.audio.bytes); let n = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; out.set(value, n); n += value.length; $('offline').textContent = `Downloading the chanting: ${Math.floor(n / out.length * 100)}%`; }
      if (n !== out.length) throw new Error('net');
      buf = out.buffer;
      if (store) { for (const q of await store.keys()) await store.delete(q); await store.put(url, new Response(buf.slice(0))).catch(() => { hit = false; }); }
    }
    pack = await decrypt(key, vault.audio.iv, buf);
    $('offline').textContent = 'Ready to play.';
    if (store && await store.match(url)) navigator.serviceWorker?.ready.then(() => { $('offline').textContent = 'Saved on this device. It works without internet.'; });
    navigator.storage?.persist?.().catch(() => {});
  })().catch(e => { packing = null; $('offline').textContent = 'The chanting didn’t download. Check your connection, then press play to try again.'; throw e; });
}

/* ---------- settings ---------- */
const DEF = { unit: 'full', reps: 3, loop: false, speed: 1, gap: 'short', auto: true, at: 18, src: 'all', tab: 'all', list: {}, again: false };
let set = { ...DEF }; try { set = { ...DEF, ...JSON.parse(localStorage.kunti ?? '{}') }; } catch {}
const save = () => { try { localStorage.kunti = JSON.stringify(set); } catch {} };

/* ---------- playback: each repeat is one sound file = chanting + the pause after it ---------- */
let cur = { v: 0, h: 0 }, rep = 1, playing = false, gen = 0, track = null, turnAt = 0, primed = false;
const made = new Map();                          // decoded clips, newest last

const id = (c = cur) => data.verses[c.v].n + (set.unit === 'half' ? 'ab'[c.h] : '');
const items = () => data.verses.flatMap((v, i) => set.list[v.n] ? [i] : []);          // my practice: verse positions, in shloka order
const reps = () => set.src === 'list' ? set.list[data.verses[cur.v].n] ?? 1 : set.reps;
const endless = () => set.src === 'all' && set.loop;
function step(c, d) {                            // the piece before or after c, within the full list or my practice
  if (set.unit === 'half' && c.h + d >= 0 && c.h + d <= 1) return { v: c.v, h: c.h + d };
  const v = set.src === 'all' ? c.v + d : items().filter(i => d > 0 ? i > c.v : i < c.v).at(d > 0 ? 0 : -1);
  return data.verses[v] ? { v, h: set.unit === 'half' && d < 0 ? 1 : 0 } : null;
}
async function samples(name) {
  if (made.has(name)) return made.get(name);
  await loadPack();
  const [o, n] = data.clips[name], ab = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(pack.slice(o, o + n));
  const f = ab.getChannelData(0), s = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) s[i] = Math.max(-1, Math.min(1, f[i])) * 32767;
  made.set(name, s); if (made.size > 6) made.delete(made.keys().next().value);
  return s;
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
    let s = await samples(id()); if (g !== gen) return false;
    if (set.gap === 'none') s = s.subarray(Math.floor(.08 * RATE), s.length - Math.floor(.08 * RATE));
    const voice = s.length / RATE, tail = set.gap === 'none' ? 0 : set.gap === 'short' ? .3 : voice;
    turnAt = set.gap === 'turn' ? voice : Infinity;
    const old = track; track = wav(s, Math.round(tail * RATE));
    audio.src = track; audio.defaultPlaybackRate = audio.playbackRate = set.speed; audio.preservesPitch = audio.webkitPreservesPitch = true;
    if (old) URL.revokeObjectURL(old);
    const n = step(cur, 1); if (n) samples(id(n)).catch(() => {});      // have the next one ready
    return true;
  } catch { if (g === gen) { playing = false; draw(); } return false; }
  finally { if (g === gen) $('play').removeAttribute('aria-busy'); }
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
  cur = c; set.at = data.verses[c.v].n; save();
  playing = start; if (start) prime(); audio.pause();
  if (await load() && playing) play();
}
audio.onended = () => {
  if (!track || !playing) return;
  if (endless() || rep < reps()) { rep++; audio.currentTime = 0; audio.play().catch(() => {}); draw(); return; }
  const mine = set.src === 'list' && items();
  const n = (mine || set.auto) && step(cur, 1) || (mine?.length && set.again ? { v: mine[0], h: 0 } : null);
  if (n) { const h = data.verses[n.v].n; go(n, true); if (body.dataset.view === 'player') history.replaceState(null, '', '#' + h); }
  else { rep = 1; audio.currentTime = 0; pause(); }
};
audio.onpause = () => { if (audio.paused && playing && track && !audio.ended && !audio.seeking && $('play').ariaBusy !== 'true') { playing = false; draw(); } };   // e.g. a phone call
audio.onplaying = () => { if (track && !playing) { playing = true; draw(); } };

let lamp = null;
async function wake() { try { if (playing && !lamp && document.visibilityState === 'visible') { lamp = await navigator.wakeLock?.request('screen') ?? null; lamp?.addEventListener('release', () => { lamp = null; }); } } catch {} }
document.addEventListener('visibilitychange', wake);

/* ---------- drawing ---------- */
let shown = null;
function drawVerse() {
  const v = data.verses[cur.v]; if (shown === v) return; shown = v;
  const box = $('verse'); box.replaceChildren();
  if (v.n === 18) { const p = document.createElement('p'); p.className = 'uv'; p.textContent = data.uvaca; box.append(p); }
  v.h.forEach((lines, h) => {
    const d = document.createElement('div'); d.className = 'half'; d.dataset.h = h;
    lines.forEach((t, i) => { const p = document.createElement('p'); p.textContent = t; if (i === lines.length - 1) { const e = document.createElement('span'); e.className = 'd'; e.textContent = h ? '\u00a0॥' : '\u00a0।'; p.append(e); } d.append(p); });
    d.onclick = () => { if (set.unit === 'half') go({ v: cur.v, h }, true); };
    box.append(d);
  });
  $('num').textContent = 'श्लोक ' + deva(v.n); $('stage').scrollTop = 0; fit();
}
function fit() {                                 // the largest text that fits without breaking a printed line; wraps only on narrow screens
  const box = $('verse'), st = $('stage'); if (!st.clientWidth || !data) return;
  const W = st.clientWidth - 32, H = st.clientHeight - 8, ok = f => { box.style.fontSize = f + 'px'; return box.scrollWidth <= W + 1 && box.offsetHeight <= H; };
  box.classList.remove('wrap'); let f = 72; while (f > 25 && !ok(f)) f--;
  if (f > 25) return;
  box.classList.add('wrap'); f = 34; while (f > 20 && !ok(f)) f--;
}
function draw() {
  if (!data) return;
  body.classList.toggle('playing', playing);
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  drawVerse();
  const n = data.verses[cur.v].n, total = endless() ? 0 : reps(), text = endless() ? `Repeat ${rep}` : `${rep} of ${total}`, mine = set.src === 'list' ? items() : [];
  $('dots').replaceChildren(...Array.from({ length: total <= 11 ? total : 0 }, (_, i) => { const d = document.createElement('i'); if (i < rep) d.className = 'f'; return d; }));
  $('rep').dataset.t = text;
  $('now').firstChild.textContent = 'श्लोक ' + deva(n);
  $('now').lastChild.textContent = (set.unit === 'half' ? ['First half', 'Second half'][cur.h] + ', ' : '') + text;
  $('summary').textContent = [set.unit === 'full' ? 'Full shloka' : 'Half shloka', endless() ? 'non-stop' : total === 1 ? 'once' : `${total} times`, set.speed === 1 ? 'normal speed' : `${set.speed}×`].join(', ') + (set.gap === 'turn' ? ', my turn' : '');
  $('queue').textContent = mine.includes(cur.v) ? `My practice: ${mine.indexOf(cur.v) + 1} of ${mine.length}` : '';
  document.querySelectorAll('#verses .pick').forEach((b, i) => b.setAttribute('aria-current', i === cur.v));
  document.querySelectorAll('#pRows li').forEach(l => l.querySelector('.pick').setAttribute('aria-current', !choosing && set.src === 'list' && +l.dataset.i === cur.v));
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: `Shloka ${n}`, artist: 'Kunti Stuti', artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }] });
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }
  tick();
}
function tick() {
  const t = track ? audio.currentTime : 0, v = data.verses[cur.v], turn = playing && t >= turnAt;
  const pos = turn ? t - turnAt : t, on = set.unit === 'half' ? cur.h : pos >= v.split ? 1 : 0;
  document.querySelectorAll('#verse .half').forEach((d, i) => d.classList.toggle('on', i === on));
  $('bar').firstChild.style.transform = `scaleX(${track && audio.duration ? Math.min(1, t / audio.duration) : 0})`;
  const say = turn ? 'Your turn' : $('rep').dataset.t; if ($('rep').textContent !== say) { $('rep').textContent = say; $('rep').classList.toggle('turn', turn); }
}
(function loop() { if (data && playing) tick(); requestAnimationFrame(loop); })();

/* ---------- navigation and controls ---------- */
function route() {
  if (!data) return;
  const i = data.verses.findIndex(v => v.n === +location.hash.slice(1)), was = body.dataset.view;
  body.dataset.view = i < 0 ? 'list' : 'player';
  if (i >= 0 && i !== cur.v) go({ v: i, h: 0 });
  if (body.dataset.view !== was && i < 0) document.querySelector((set.tab === 'list' ? '#pRows' : '#verses') + ' [aria-current=true]')?.scrollIntoView({ block: 'center' });
  requestAnimationFrame(fit);
}
addEventListener('hashchange', route);
const openPlayer = () => { const h = '#' + data.verses[cur.v].n; if (location.hash !== h) location.hash = h; };
$('back').onclick = () => { if (history.state?.in) history.back(); else { history.replaceState(null, '', location.pathname); route(); } };
$('now').onclick = openPlayer;
$('play').onclick = () => playing ? pause() : play();
const jump = d => { const n = step(cur, d); if (!n) return; go(n); if (body.dataset.view === 'player') history.replaceState(history.state, '', '#' + data.verses[n.v].n); };
$('prev').onclick = () => jump(-1); $('next').onclick = () => jump(1);
addEventListener('keydown', e => {
  if (!data || $('sheet').open || e.target.closest?.('input') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ' ' && !e.target.closest?.('button')) { e.preventDefault(); $('play').click(); }
  else if (e.key === 'ArrowRight') jump(1); else if (e.key === 'ArrowLeft') jump(-1);
});
if ('mediaSession' in navigator) for (const [a, f] of Object.entries({ play, pause, previoustrack: () => jump(-1), nexttrack: () => jump(1) })) try { navigator.mediaSession.setActionHandler(a, f); } catch {}

/* ---------- my practice: chosen shlokas, each with its own number of repeats ---------- */
const MAX = 108; let choosing = false;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const label = v => [el('b', { lang: 'hi', textContent: deva(v.n) }), el('span', { lang: 'hi', textContent: v.h[0][0] })];
function pick(i, src) {                          // tap on a row: play it and show it
  if (i !== cur.v || !playing || set.src !== src) { set.src = src; go({ v: i, h: 0 }, true); }
  const h = '#' + data.verses[i].n; if (location.hash !== h) { history.pushState({ in: 1 }, '', h); route(); }
}
function setMine(n, count) {
  if (count) set.list[n] = count; else delete set.list[n];
  const o = document.querySelector(`#pRows li[data-n="${n}"] output`); if (o) o.textContent = count + '×';
  change({});
}
function stepper(n) {
  const b = (t, d, w) => el('button', { type: 'button', textContent: t, ariaLabel: `${w} repeats of shloka ${n}`, onclick: () => setMine(n, Math.min(MAX, Math.max(1, set.list[n] + d))) });
  return el('div', { className: 'step' }, b('−', -1, 'Fewer'), el('output', { textContent: set.list[n] + '×' }), b('+', 1, 'More'));
}
function drawPractice() {
  const its = items(), none = !its.length && !choosing;
  $('verses').hidden = set.tab !== 'all'; $('practice').hidden = set.tab !== 'list'; $('practice').className = none ? 'empty' : '';
  document.querySelectorAll('[name=tab]').forEach(r => { r.checked = r.value === set.tab; });
  $('pTop').hidden = choosing || none; $('pBar').hidden = !choosing; $('pEmpty').hidden = !none; $('pEnd').hidden = choosing; $('againRow').hidden = none;
  $('pEdit').textContent = none ? 'Choose shlokas' : 'Change shlokas';
  $('pRows').replaceChildren(...(choosing ? data.verses.map((v, i) => i) : its).map(i => {
    const v = data.verses[i], li = el('li'); li.dataset.i = i; li.dataset.n = v.n;
    if (choosing) {
      const c = el('input', { type: 'checkbox', checked: !!set.list[v.n] });
      c.onchange = () => { setMine(v.n, c.checked ? set.reps : 0); li.querySelector('.step')?.remove(); if (c.checked) li.append(stepper(v.n)); };
      li.append(el('label', { className: 'pick' }, c, ...label(v)));
    } else li.append(el('button', { type: 'button', className: 'pick', onclick: () => pick(i, 'list') }, ...label(v)));
    if (set.list[v.n]) li.append(stepper(v.n));
    return li;
  }));
  draw(); drawSum();
}
function drawSum() {
  const its = items(), n = its.reduce((a, i) => a + set.list[data.verses[i].n], 0), half = set.unit === 'half';
  const sec = its.reduce((a, i) => { const v = data.verses[i], voice = v.dur[0] + v.dur[1] + (half ? .4 : .2); return a + set.list[v.n] * (set.gap === 'turn' ? voice * 2 : voice + (set.gap === 'short' ? .3 : 0) * (half ? 2 : 1)); }, 0) / set.speed;
  const many = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  $('pSum').textContent = `${many(its.length, 'shloka')}, ${many(n, 'repeat')}, about ${many(Math.max(1, Math.round(sec / 60)), 'minute')}`;
  $('pCount').textContent = `${its.length} chosen`; $('pNone').disabled = !its.length;
}
const choose = on => { choosing = on; drawPractice(); $('list').scrollTop = 0; };
document.querySelectorAll('[name=tab]').forEach(r => { r.onchange = () => { set.tab = r.value; save(); choose(false); }; });
$('pEdit').onclick = () => choose(true); $('pDone').onclick = () => choose(false);
$('pAll').onclick = () => { for (const v of data.verses) set.list[v.n] ??= set.reps; save(); drawPractice(); };
$('pNone').onclick = () => { set.list = {}; save(); drawPractice(); };
$('pPlay').onclick = () => { const i = items()[0]; cur = { v: -1, h: 0 }; pick(i, 'list'); };

const sheet = $('sheet');
function drawSheet() {
  document.querySelectorAll('[name=unit]').forEach(r => { r.checked = r.value === set.unit; });
  document.querySelectorAll('[name=gap]').forEach(r => { r.checked = r.value === set.gap; });
  const mine = set.src === 'list', n = reps();
  sheet.classList.toggle('mine', mine); $('repL').textContent = mine ? `Repeat shloka ${data.verses[cur.v].n}` : 'Repeat each one';
  $('reps').textContent = n + '×'; $('less').disabled = endless() || n <= 1; $('more').disabled = endless() || n >= MAX;
  document.querySelectorAll('.again').forEach(c => { c.checked = set.again; });
  $('loop').checked = set.loop; $('auto').checked = set.auto; $('auto').disabled = set.loop;
  $('speed').value = set.speed; $('speedO').textContent = set.speed === 1 ? 'Normal' : set.speed + '×';
}
const change = (p, reload) => { Object.assign(set, p); save(); drawSheet(); if (reload) { const was = playing; audio.pause(); playing = was; if (track || was) load(p.unit != null).then(ok => ok && playing && play()); } if (rep > reps() && !endless()) rep = reps(); draw(); drawSum(); };
$('summary').onclick = () => { drawSheet(); sheet.showModal(); };
sheet.onclick = e => { if (e.target === sheet) sheet.close(); };
document.querySelectorAll('[name=unit]').forEach(r => { r.onchange = () => { cur.h = 0; change({ unit: r.value }, true); }; });
document.querySelectorAll('[name=gap]').forEach(r => { r.onchange = () => change({ gap: r.value }, true); });
const bump = d => { const n = Math.min(MAX, Math.max(1, reps() + d)); if (set.src === 'list') setMine(data.verses[cur.v].n, n); else change({ reps: n }); };
$('less').onclick = () => bump(-1); $('more').onclick = () => bump(1);
document.querySelectorAll('.again').forEach(c => { c.onchange = () => change({ again: c.checked }); });
$('loop').onchange = e => change({ loop: e.target.checked }); $('auto').onchange = e => change({ auto: e.target.checked });
$('speed').oninput = e => { change({ speed: +(+e.target.value).toFixed(2) }); audio.defaultPlaybackRate = audio.playbackRate = set.speed; };

/* ---------- start ---------- */
function start() {
  cur = { v: Math.max(0, data.verses.findIndex(v => v.n === set.at)), h: 0 };
  $('verses').replaceChildren(...data.verses.map((v, i) => el('li', {}, el('button', { type: 'button', className: 'pick', onclick: () => pick(i, 'all') }, ...label(v)))));
  $('install').hidden = !(/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone);
  body.dataset.view = 'list'; drawPractice(); route();
  document.fonts?.ready.then(fit); new ResizeObserver(fit).observe($('stage'));
  loadPack().then(() => samples(id())).catch(() => {});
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
