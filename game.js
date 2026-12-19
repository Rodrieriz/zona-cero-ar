"use strict";
{
const $ = id => document.getElementById(id);
const CFG = { maxHp:100, win:5, respawnMs:5000, shieldMs:2000, minScore:0.45, swapMs:450 };
/* Armas: daño normal / a la cabeza. El daño lo calcula siempre el móvil que lo recibe con esta tabla. */
const WEAPONS = {
  rifle:  { name:'Fusil de asalto', mag:30, reserve:120, fireMs:110,  auto:true,  dmg:20, head:40,  reloadMs:2000, zoom:1.35, hipMiss:0,   snd:'rifle' },
  pistol: { name:'Pistola',         mag:12, reserve:48,  fireMs:220,  auto:false, dmg:25, head:50,  reloadMs:1400, zoom:1.2,  hipMiss:0,   snd:'pistol' },
  sniper: { name:'Francotirador',   mag:5,  reserve:20,  fireMs:1300, auto:false, dmg:80, head:100, reloadMs:2600, zoom:2.6,  hipMiss:0.7, snd:'sniper' }
};
const ORDER = ['rifle', 'pistol', 'sniper'];
const W = () => WEAPONS[S.wpn];
const fullAmmo = () => Object.fromEntries(ORDER.map(k => [k, { mag:WEAPONS[k].mag, res:WEAPONS[k].reserve }]));

const S = {
  mode:null, code:null, oppId:null, rivGoneShown:false, joinPending:false, model:null, stream:null,
  hp:CFG.maxHp, rivHp:CFG.maxHp, myK:0, rivK:0, wpn:'rifle', ammo:fullAmmo(), reloading:false, reloadTimer:0, switching:false, trigger:false, autoTimer:0, lightTimer:0,
  lastShot:0, dead:false, shieldUntil:0, preds:[], predT:0, busy:false,
  name:'', rivName:'Rival', lastHitIn:0, ads:false, gunInit:false, over:false, soloHits:0, audio:null, wake:null
};

try { $('name').value = localStorage.getItem('zc-name') || ''; } catch(e){}

/* ---------- lobby ---------- */
function msg(t){ $('lobbyMsg').textContent = t || ''; }
function lockLobby(on){ ['bCreate','bJoin','bSolo'].forEach(i => $(i).disabled = on); }
function getName(){
  const n = ($('name').value || '').trim() || 'Jugador';
  try { localStorage.setItem('zc-name', n); } catch(e){}
  return n;
}
const randCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');

$('bCreate').onclick = () => start('host');
$('bJoin').onclick = () => {
  const c = ($('code').value || '').trim().toUpperCase();
  if (!/^[A-Z2-9]{4}$/.test(c)) return msg('Escribe el código de 4 letras.');
  start('join', c);
};
$('bSolo').onclick = () => start('solo');
$('code').addEventListener('keydown', e => { if (e.key === 'Enter') $('bJoin').click(); });

async function start(mode, code){
  msg(''); lockLobby(true);
  S.mode = mode; S.name = getName();
  if (!window.isSecureContext) { lockLobby(false); return msg('La cámara solo funciona en una web con https.'); }
  initAudio();
  try {
    S.stream = await navigator.mediaDevices.getUserMedia({ audio:false, video:{ facingMode:{ideal:'environment'}, width:{ideal:1280}, height:{ideal:720} } });
  } catch(e) {
    lockLobby(false);
    return msg('No hay acceso a la cámara. Dale permiso en el navegador y vuelve a intentarlo.');
  }
  $('cam').srcObject = S.stream;
  try { await $('cam').play(); } catch(e){}
  $('lobby').classList.add('hide'); $('game').classList.remove('hide');
  try { await document.documentElement.requestFullscreen?.(); } catch(e){}
  try { S.wake = await navigator.wakeLock?.request('screen'); } catch(e){}
  resetMatch();
  if (!S.gunInit && window.Gun3D) S.gunInit = Gun3D.init($('gun3d'));
  clearInterval(S.lightTimer); S.lightTimer = setInterval(sampleLight, 500);
  $('meName').textContent = S.name;
  if (mode === 'solo') {
    $('rivName').textContent = 'Impactos: 0'; $('rivBar').classList.add('hide');
    $('score').classList.add('solo'); $('score').innerHTML = 'PRÁCTICA';
    status('Modo práctica: apunta a una persona y dispara.');
  } else {
    $('rivBar').classList.remove('hide'); $('score').classList.remove('solo');
    connect(mode, code);
  }
  loadModel();
}

/* ---------- vision ---------- */
async function loadModel(){
  if (S.model) { loop(); return; }
  $('loading').classList.remove('hide');
  try {
    await tf.setBackend('webgl').catch(() => tf.setBackend('cpu'));
    await tf.ready();
    S.model = await cocoSsd.load({ base:'lite_mobilenet_v2' });
    $('loading').classList.add('hide');
    loop();
  } catch(e) {
    $('loading').textContent = 'No se pudo cargar la detección. Revisa la conexión y recarga.';
  }
}
async function loop(){
  const v = $('cam');
  if (!$('game').classList.contains('hide') && S.model && v.readyState >= 2 && !S.busy) {
    S.busy = true;
    try {
      const p = await S.model.detect(v, 6, CFG.minScore);
      S.preds = p.filter(d => d.class === 'person');
      S.predT = performance.now();
    } catch(e){}
    S.busy = false;
    draw();
  }
  if (!$('game').classList.contains('hide')) requestAnimationFrame(loop);
}

/* map video coords -> screen (object-fit: cover) */
function mapper(){
  const v = $('cam'), W = innerWidth, H = innerHeight, vw = v.videoWidth || W, vh = v.videoHeight || H;
  const s = Math.max(W / vw, H / vh), ox = (W - vw * s) / 2, oy = (H - vh * s) / 2;
  const z = S.ads ? WEAPONS[S.wpn].zoom : 1, cx = W / 2, cy = H / 2;
  return b => ({ x: (b[0] * s + ox - cx) * z + cx, y: (b[1] * s + oy - cy) * z + cy, w: b[2] * s * z, h: b[3] * s * z });
}
function target(){
  if (performance.now() - S.predT > 600) return null;
  const m = mapper(), cx = innerWidth / 2, cy = innerHeight / 2;
  let best = null;
  for (const p of S.preds) {
    const r = m(p.bbox);
    if (cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h) {
      const head = cy <= r.y + r.h * 0.2;
      if (!best || p.score > best.score) best = { r, head, score:p.score };
    }
  }
  return best;
}
function draw(){
  const c = $('fx'), dpr = Math.min(devicePixelRatio || 1, 2);
  if (c.width !== innerWidth * dpr) { c.width = innerWidth * dpr; c.height = innerHeight * dpr; }
  const g = c.getContext('2d');
  g.setTransform(dpr,0,0,dpr,0,0); g.clearRect(0,0,innerWidth,innerHeight);
  const m = mapper(), t = target();
  $('xh').classList.toggle('lock', !!t && !S.dead);
  for (const p of S.preds) {
    const r = m(p.bbox), on = t && t.r.x === r.x && t.r.y === r.y, L = Math.min(r.w, r.h) * 0.18;
    g.strokeStyle = on ? '#ff2d55' : 'rgba(255,255,255,.7)'; g.lineWidth = on ? 3 : 2;
    g.beginPath();
    [[r.x,r.y,1,1],[r.x+r.w,r.y,-1,1],[r.x,r.y+r.h,1,-1],[r.x+r.w,r.y+r.h,-1,-1]].forEach(([x,y,sx,sy]) => {
      g.moveTo(x + sx*L, y); g.lineTo(x, y); g.lineTo(x, y + sy*L);
    });
    g.stroke();
  }
}

/* ---------- disparo, armas y munición ---------- */
$('game').addEventListener('pointerdown', e => {
  if (e.target.closest('.ui')) return;
  S.trigger = true; shoot();
  clearInterval(S.autoTimer);
  if (W().auto) S.autoTimer = setInterval(() => { if (S.trigger) shoot(); }, W().fireMs);
});
function releaseTrigger(){ S.trigger = false; clearInterval(S.autoTimer); }
addEventListener('pointerup', releaseTrigger);
addEventListener('pointercancel', releaseTrigger);
addEventListener('blur', releaseTrigger);

$('reload').onclick = () => reload();
$('aim').onclick = () => setAds(!S.ads);
$('wpn').onclick = () => switchWeapon();
function applyView(){
  $('game').classList.toggle('ads', S.ads);
  $('game').classList.toggle('scoped', S.ads && S.wpn === 'sniper');
  $('cam').style.transform = S.ads ? 'scale(' + W().zoom + ')' : '';
  draw();
}
function setAds(on){
  S.ads = !!on;
  $('aim').classList.toggle('on', S.ads);
  $('aim').textContent = S.ads ? 'Cadera' : 'Apuntar';
  window.Gun3D?.setAds(S.ads); applyView();
}
function switchWeapon(){
  if (S.switching || S.dead || S.over) return;
  releaseTrigger();
  clearTimeout(S.reloadTimer); S.reloading = false;
  const next = ORDER[(ORDER.indexOf(S.wpn) + 1) % ORDER.length];
  S.switching = true; window.Gun3D?.setWeapon(next); sfx('swap');
  setTimeout(() => { S.wpn = next; ammoUI(); applyView(); }, CFG.swapMs / 2);
  setTimeout(() => { S.switching = false; }, CFG.swapMs);
}

function shoot(){
  if (S.dead || S.over || S.reloading || S.switching) return;
  const w = W(), a = S.ammo[S.wpn], now = performance.now();
  if (now - S.lastShot < w.fireMs * 0.95) return;
  if (a.mag <= 0) { releaseTrigger(); sfx('empty'); reload(); return; }
  S.lastShot = now; a.mag--; ammoUI();
  sfx(w.snd); window.Gun3D?.fire();
  let t = target();
  if (t && !S.ads && w.hipMiss && Math.random() < w.hipMiss) t = null;   // el francotirador sin apuntar falla mucho
  if (t && S.mode !== 'solo' && !rivalOnline()) pop('Sin rival conectado', '#ffd60a');
  else if (t) {
    const dmg = t.head ? w.head : w.dmg;
    hitmarker(t.head); pop((t.head ? '¡CABEZA! ' : '') + '-' + dmg, t.head ? '#ffd60a' : '#fff');
    sfx('tick');
    if (S.mode === 'solo') { S.soloHits++; $('rivName').textContent = 'Impactos: ' + S.soloHits; }
    else send({ t:'hit', to:S.oppId, w:S.wpn, head:t.head });
  }
  if (a.mag === 0) { releaseTrigger(); setTimeout(reload, 250); }
}
function reload(){
  const id = S.wpn, w = WEAPONS[id], a = S.ammo[id];
  if (S.reloading || S.switching || S.dead || a.mag === w.mag) return;
  if (a.res <= 0) { pop('Sin munición', '#ffd60a'); return; }
  S.reloading = true; ammoUI(); sfx('reload'); window.Gun3D?.reload(w.reloadMs);
  S.reloadTimer = setTimeout(() => {
    const take = Math.min(w.mag - a.mag, a.res);
    a.mag += take; a.res -= take; S.reloading = false; ammoUI();
  }, w.reloadMs);
}
let pipsFor = '';
function ammoUI(){
  const w = W(), a = S.ammo[S.wpn];
  $('wName').textContent = w.name;
  $('mag').textContent = a.mag; $('mag').classList.toggle('low', a.mag <= Math.ceil(w.mag * 0.3));
  $('res').textContent = a.res;
  if (pipsFor !== S.wpn) { $('pips').innerHTML = '<i></i>'.repeat(w.mag); pipsFor = S.wpn; }
  [...$('pips').children].forEach((p, i) => p.classList.toggle('x', i >= a.mag));
  $('wHint').textContent = S.reloading ? 'Recargando…' : (a.mag === 0 && a.res === 0 ? 'Sin munición' : 'Toca para cambiar');
  $('wpn').classList.toggle('rl', S.reloading);
}
/* luz media de la cámara para que el arma 3D se integre con la escena */
const lightCv = document.createElement('canvas'); lightCv.width = lightCv.height = 8;
function sampleLight(){
  const v = $('cam');
  if (!window.Gun3D?.ok || v.readyState < 2) return;
  try {
    const g = lightCv.getContext('2d', { willReadFrequently:true }); g.drawImage(v, 0, 0, 8, 8);
    const d = g.getImageData(0, 0, 8, 8).data; let r = 0, gr = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i+1]; b += d[i+2]; }
    const n = d.length / 4 * 255; r /= n; gr /= n; b /= n;
    Gun3D.setLight(0.299 * r + 0.587 * gr + 0.114 * b, r, gr, b);
  } catch(e){}
}
function hitmarker(head){
  const h = $('hm'); h.classList.remove('on','head'); void h.offsetWidth;
  h.classList.add('on'); if (head) h.classList.add('head');
}
function pop(text, color){
  const d = document.createElement('div'); d.className = 'pop'; d.textContent = text; d.style.color = color;
  $('game').appendChild(d); setTimeout(() => d.remove(), 800);
}

/* ---------- taking damage ---------- */
function takeHit(dmg, head){
  if (S.dead || S.over || performance.now() < S.shieldUntil) return;
  S.hp = Math.max(0, S.hp - dmg);
  const h = $('hit'); h.classList.add('on'); setTimeout(() => h.classList.remove('on'), 60);
  try { navigator.vibrate?.(head ? [80,40,120] : 90); } catch(e){}
  sfx('hurt');
  hpUI(); send({ t:'hb', n:S.name, hp:S.hp });
  if (S.hp <= 0) die();
}
function die(){
  releaseTrigger(); setAds(false);
  S.dead = true; S.rivK++; scoreUI(); send({ t:'dead', by:S.oppId });
  if (S.rivK >= CFG.win) return gameOver(false);
  $('dead').classList.remove('hide');
  let n = CFG.respawnMs / 1000;
  $('deadTxt').textContent = 'Reapareces en ' + n;
  const iv = setInterval(() => {
    n--; $('deadTxt').textContent = 'Reapareces en ' + n;
    if (n <= 0) { clearInterval(iv); respawn(); }
  }, 1000);
}
function respawn(){
  if (S.over) return;
  S.dead = false; S.hp = CFG.maxHp; S.ammo = fullAmmo(); S.reloading = false; clearTimeout(S.reloadTimer);
  S.shieldUntil = performance.now() + CFG.shieldMs;
  $('dead').classList.add('hide'); hpUI(); ammoUI(); send({ t:'hb', n:S.name, hp:S.hp });
}
function gameOver(won){
  S.over = true; $('dead').classList.add('hide');
  $('overT').textContent = won ? '¡VICTORIA!' : 'DERROTA';
  $('overS').textContent = S.name + ' ' + S.myK + ' – ' + S.rivK + ' ' + S.rivName;
  $('over').classList.remove('hide');
  sfx(won ? 'win' : 'lose');
}
function resetMatch(){
  clearTimeout(S.reloadTimer);
  Object.assign(S, { hp:CFG.maxHp, rivHp:CFG.maxHp, myK:0, rivK:0, ammo:fullAmmo(), reloading:false, dead:false, over:false, soloHits:0, shieldUntil:0 });
  $('over').classList.add('hide'); $('dead').classList.add('hide');
  hpUI(); scoreUI(); ammoUI();
}
function hpUI(){
  $('meBar').firstElementChild.style.width = S.hp + '%';
  $('meBar').classList.toggle('low', S.hp <= 25);
  $('rivBar').firstElementChild.style.width = S.rivHp + '%';
  $('rivBar').classList.toggle('low', S.rivHp <= 25);
}
function scoreUI(){ if (S.mode !== 'solo') $('score').innerHTML = S.myK + ' – ' + S.rivK + '<small>a ' + CFG.win + '</small>'; }

$('bAgain').onclick = () => { resetMatch(); send({ t:'restart' }); };
$('bExit').onclick = $('quit').onclick = () => leave();

function leave(){
  netClose(); releaseTrigger(); setAds(false); clearInterval(S.lightTimer);
  S.stream?.getTracks().forEach(t => t.stop());
  try { S.wake?.release(); } catch(e){}
  try { document.fullscreenElement && document.exitFullscreen(); } catch(e){}
  $('game').classList.add('hide'); $('lobby').classList.remove('hide'); lockLobby(false);
}

/* ---------- red: mensajes reenviados por servidores MQTT públicos ----------
   Funciona con Wi-Fi o datos móviles porque va por WebSocket seguro (como una web normal).
   Se conecta a dos servidores a la vez y quita los mensajes repetidos: si uno falla, sigue el otro.
   Por aquí solo viaja: nombre, vida, bajas e impactos. Nada de la cámara ni datos tuyos. */
function status(html){ const s = $('status'); s.classList.toggle('hide', !html); s.innerHTML = html || ''; }

const BROKERS = location.hostname === 'localhost'
  ? ['ws://localhost:9001']
  : ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt'];
const TOPIC = 'zonacero-ar/v2/';
const NET = { hbMs: 1500, goneMs: 6500, joinWaitMs: 2500 };
const myId = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => 'abcdefghijklmnopqrstuvwxyz234567'[b % 32]).join('');
let clients = [], seq = 0, hbTimer = 0, seen = new Map(), dedupe = new Set(), dedupeQ = [];
const players = new Map();   // id -> { name, hp, last }

function connect(mode, code){
  S.code = mode === 'host' ? randCode() : code;
  S.oppId = null; players.clear(); seen.clear(); dedupe.clear(); dedupeQ = [];
  status('Conectando…');
  const topic = TOPIC + S.code;
  let up = 0;
  clients = BROKERS.map(url => {
    const c = mqtt.connect(url, { clientId: 'zca_' + myId + '_' + Math.random().toString(36).slice(2, 6), clean: true, keepalive: 30, connectTimeout: 8000, reconnectPeriod: 2000, resubscribe: true });
    c.on('connect', () => {
      c.subscribe(topic, { qos: 0 });
      up++; if (up === 1) onNetUp(mode);
      send({ t:'hb', n:S.name, hp:S.hp });
    });
    c.on('message', (t, buf) => { if (t === topic) onRaw(buf); });
    c.on('error', () => {});
    return c;
  });
  setTimeout(() => {
    if (!$('game').classList.contains('hide') && !clients.some(c => c.connected))
      status('No hay conexión con el servidor de partidas.<br>Comprueba que tienes internet. Se reintenta solo.');
  }, 9000);
  clearInterval(hbTimer);
  hbTimer = setInterval(heartbeat, NET.hbMs);
}
function onNetUp(mode){
  if (mode === 'host') return waiting();
  S.joinPending = true;
  status('Buscando la partida ' + S.code + '…');
  setTimeout(() => {
    S.joinPending = false;
    if ($('game').classList.contains('hide') || S.oppId) return;
    const others = activePlayers();
    if (others.length >= 2) { leave(); msg('Esa partida ya está llena.'); }
    else if (others.length === 1) lockRival(others[0][0]);
    else waiting(true);
  }, NET.joinWaitMs);
}
function cleanName(n){ return String(n || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e]/g, '').trim().slice(0, 14) || 'Rival'; }
function lockRival(id){
  const p = players.get(id); S.oppId = id;
  S.rivName = p.name; S.rivHp = p.hp; $('rivName').textContent = p.name; hpUI();
  status(''); sfx('ready'); pop('¡' + p.name + ' ha entrado!', '#36f1a1');
  send({ t:'hb', n:S.name, hp:S.hp });
}
function waiting(joined){
  status((joined ? 'Estás en la partida ' : 'Código de partida: ') + '<b>' + S.code + '</b><br>Esperando rival…');
}
function activePlayers(){ const now = performance.now(); return [...players.entries()].filter(([, p]) => now - p.last < NET.goneMs); }
function rivalOnline(){ const p = S.oppId && players.get(S.oppId); return !!p && performance.now() - p.last < NET.goneMs; }

function heartbeat(){
  send({ t:'hb', n:S.name, hp:S.hp });
  if (S.oppId && !rivalOnline() && !S.rivGoneShown) {
    S.rivGoneShown = true; status('Tu rival se ha desconectado. Esperando a que vuelva…');
  }
}
function send(m){
  if (!clients.length) return;
  m.f = myId; m.s = ++seq;
  const payload = JSON.stringify(m);
  for (const c of clients) if (c.connected) { try { c.publish(TOPIC + S.code, payload, { qos: 0 }); } catch(e){} }
}
function onRaw(buf){
  if (!buf || buf.length > 600) return;
  let m; try { m = JSON.parse(new TextDecoder().decode(buf)); } catch(e) { return; }
  if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string') return;
  if (typeof m.f !== 'string' || !/^[a-z2-7]{8}$/.test(m.f) || m.f === myId || !Number.isInteger(m.s)) return;
  const key = m.f + ':' + m.s;                // el mismo mensaje llega por los dos servidores
  if (dedupe.has(key)) return;
  dedupe.add(key); dedupeQ.push(key); if (dedupeQ.length > 400) dedupe.delete(dedupeQ.shift());
  const isNew = !players.has(m.f);
  const p = players.get(m.f) || { name:'Rival', hp:CFG.maxHp, last:0 };
  p.last = performance.now(); players.set(m.f, p);
  if (m.t === 'bye') { p.last = 0; return; }
  if (m.t === 'hb') { p.name = cleanName(m.n); p.hp = Math.max(0, Math.min(CFG.maxHp, Number(m.hp) || 0)); }
  if (!S.oppId) {
    if (S.joinPending || S.mode !== 'host' && !isNew) return;   // quien se une decide tras escuchar unos segundos
    if (activePlayers().length > 1) return;                      // de momento, partidas de 2
    if (m.t === 'hb') lockRival(m.f);
    return;
  }
  if (m.f !== S.oppId) return;
  if (S.rivGoneShown) { S.rivGoneShown = false; status(''); }
  onData(m);
}
function onData(m){
  switch (m.t) {
    case 'hb': {
      const p = players.get(m.f);
      S.rivHp = p.hp; hpUI();
      if (p.name !== S.rivName) { S.rivName = p.name; $('rivName').textContent = p.name; }
      break;
    }
    case 'hit': {
      if (m.to !== myId) break;
      if (typeof m.w !== 'string' || !Object.prototype.hasOwnProperty.call(WEAPONS, m.w)) break;   // solo armas conocidas
      const w = WEAPONS[m.w], now = performance.now();
      if (now - S.lastHitIn < w.fireMs * 0.8) break;   // ignora ráfagas imposibles
      S.lastHitIn = now;
      takeHit(m.head === true ? w.head : w.dmg, m.head === true); break;
    }
    case 'dead':
      if (m.by !== myId) break;
      S.myK++; S.rivHp = 0; hpUI(); scoreUI(); pop('¡ELIMINADO!', '#ff2d55'); sfx('kill');
      if (S.myK >= CFG.win) gameOver(true);
      break;
    case 'restart': resetMatch(); pop('¡Revancha!', '#36f1a1'); break;
  }
}
function netClose(){
  clearInterval(hbTimer);
  try { send({ t:'bye' }); } catch(e){}
  const cs = clients; clients = [];
  setTimeout(() => cs.forEach(c => { try { c.end(true); } catch(e){} }), 150);
}

/* ---------- sonido sintetizado ---------- */
function initAudio(){
  try { S.audio = S.audio || new (window.AudioContext || window.webkitAudioContext)(); S.audio.resume(); } catch(e){}
}
function sfx(kind){
  const a = S.audio; if (!a) return;
  const t = a.currentTime, out = a.createGain(); out.connect(a.destination);
  const tone = (f1, f2, dur, type, vol) => {
    const o = a.createOscillator(), g = a.createGain();
    o.type = type || 'square'; o.frequency.setValueAtTime(f1, t); o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(vol || .2, t); g.gain.exponentialRampToValueAtTime(.001, t + dur);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + dur);
  };
  const noise = (dur, vol, f) => {
    const b = a.createBuffer(1, a.sampleRate * dur, a.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
    const s = a.createBufferSource(), g = a.createGain(), fl = a.createBiquadFilter();
    fl.type = 'lowpass'; fl.frequency.value = f || 3000;
    s.buffer = b; g.gain.value = vol; s.connect(fl); fl.connect(g); g.connect(out); s.start(t);
  };
  switch (kind) {
    case 'rifle': noise(.12, .45, 3200); tone(700, 90, .08, 'sawtooth', .16); break;
    case 'pistol': noise(.16, .5, 2400); tone(950, 140, .1, 'sawtooth', .18); break;
    case 'sniper': noise(.6, .85, 1500); tone(220, 40, .45, 'sawtooth', .3); break;
    case 'swap': tone(280, 520, .07, 'triangle', .12); break;
    case 'tick': tone(1800, 1600, .06, 'square', .12); break;
    case 'hurt': tone(160, 60, .3, 'sawtooth', .3); noise(.2, .3, 600); break;
    case 'empty': tone(300, 280, .04, 'square', .1); break;
    case 'reload': tone(400, 700, .1, 'triangle', .15); break;
    case 'kill': tone(500, 1200, .25, 'square', .15); break;
    case 'ready': tone(600, 900, .15, 'triangle', .2); break;
    case 'win': tone(520, 1040, .6, 'triangle', .25); break;
    case 'lose': tone(400, 100, .7, 'sawtooth', .2); break;
  }
}

addEventListener('resize', draw);
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && !$('game').classList.contains('hide')) {
    try { S.wake = await navigator.wakeLock?.request('screen'); } catch(e){}
    initAudio();
    // Safari para la cámara al salir de la app: se reanuda o se vuelve a pedir
    const v = $('cam'), track = S.stream?.getVideoTracks()[0];
    if (!track || track.readyState === 'ended') {
      try {
        S.stream = await navigator.mediaDevices.getUserMedia({ audio:false, video:{ facingMode:{ideal:'environment'}, width:{ideal:1280}, height:{ideal:720} } });
        v.srcObject = S.stream;
      } catch(e) { status('Se ha perdido la cámara. Sal y vuelve a entrar.'); }
    }
    try { await v.play(); } catch(e){}
  }
});
}
