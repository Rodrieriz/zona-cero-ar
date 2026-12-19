"use strict";
{
const $ = id => document.getElementById(id);
const CFG = { maxHp:100, dmg:25, headDmg:50, mag:12, reloadMs:1600, fireMs:220, win:5, respawnMs:5000, shieldMs:2000, minScore:0.45 };
const PREFIX = 'zonacero-ar-v1-';

const S = {
  mode:null, peer:null, conn:null, model:null, stream:null,
  hp:CFG.maxHp, rivHp:CFG.maxHp, myK:0, rivK:0, ammo:CFG.mag, reloading:false,
  lastShot:0, dead:false, shieldUntil:0, preds:[], predT:0, busy:false,
  name:'', rivName:'Rival', lastHitIn:0, code:null, ads:false, gunInit:false, over:false, soloHits:0, audio:null, wake:null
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
  const z = S.ads ? 1.35 : 1, cx = W / 2, cy = H / 2;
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

/* ---------- shooting ---------- */
$('game').addEventListener('pointerdown', e => {
  if (e.target.closest('.ui')) return;
  fire();
});
$('reload').onclick = () => reload();
$('aim').onclick = () => setAds(!S.ads);
function setAds(on){
  S.ads = !!on;
  $('game').classList.toggle('ads', S.ads); $('aim').classList.toggle('on', S.ads);
  $('aim').textContent = S.ads ? 'Cadera' : 'Apuntar';
  window.Gun3D?.setAds(S.ads); draw();
}

function fire(){
  if (S.dead || S.over || S.reloading) return;
  const now = performance.now();
  if (now - S.lastShot < CFG.fireMs) return;
  if (S.ammo <= 0) { sfx('empty'); reload(); return; }
  S.lastShot = now; S.ammo--; ammoUI();
  sfx('shot'); kick();
  const t = target();
  if (t && S.mode !== 'solo' && !(S.conn && S.conn.open)) { pop('Sin rival conectado', '#ffd60a'); }
  else if (t) {
    const dmg = t.head ? CFG.headDmg : CFG.dmg;
    hitmarker(t.head); pop((t.head ? '¡CABEZA! ' : '') + '-' + dmg, t.head ? '#ffd60a' : '#fff');
    sfx('tick');
    if (S.mode === 'solo') { S.soloHits++; $('rivName').textContent = 'Impactos: ' + S.soloHits; }
    else send({ t:'hit', dmg, head:t.head });
  }
  if (S.ammo === 0) setTimeout(reload, 250);
}
function reload(){
  if (S.reloading || S.ammo === CFG.mag || S.dead) return;
  S.reloading = true; ammoUI(); sfx('reload'); window.Gun3D?.reload(CFG.reloadMs);
  setTimeout(() => { S.reloading = false; S.ammo = CFG.mag; ammoUI(); }, CFG.reloadMs);
}
function ammoUI(){
  const a = $('ammo');
  a.classList.toggle('rl', S.reloading);
  a.innerHTML = S.reloading ? 'RECARGANDO…' : S.ammo + '<small>/' + CFG.mag + '</small>';
}
function kick(){ window.Gun3D?.fire(); }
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
  hpUI(); send({ t:'state', hp:S.hp });
  if (S.hp <= 0) die();
}
function die(){
  S.dead = true; S.rivK++; scoreUI(); send({ t:'dead' });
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
  S.dead = false; S.hp = CFG.maxHp; S.ammo = CFG.mag; S.reloading = false;
  S.shieldUntil = performance.now() + CFG.shieldMs;
  $('dead').classList.add('hide'); hpUI(); ammoUI(); send({ t:'state', hp:S.hp });
}
function gameOver(won){
  S.over = true; $('dead').classList.add('hide');
  $('overT').textContent = won ? '¡VICTORIA!' : 'DERROTA';
  $('overS').textContent = S.name + ' ' + S.myK + ' – ' + S.rivK + ' ' + S.rivName;
  $('over').classList.remove('hide');
  sfx(won ? 'win' : 'lose');
}
function resetMatch(){
  Object.assign(S, { hp:CFG.maxHp, rivHp:CFG.maxHp, myK:0, rivK:0, ammo:CFG.mag, reloading:false, dead:false, over:false, soloHits:0, shieldUntil:0 });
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
  netDone(); setAds(false);
  try { S.conn?.close(); S.peer?.destroy(); } catch(e){}
  S.conn = S.peer = null;
  S.stream?.getTracks().forEach(t => t.stop());
  try { S.wake?.release(); } catch(e){}
  try { document.fullscreenElement && document.exitFullscreen(); } catch(e){}
  $('game').classList.add('hide'); $('lobby').classList.remove('hide'); lockLobby(false);
}

/* ---------- networking (PeerJS, móvil a móvil) ---------- */
function status(html){ const s = $('status'); s.classList.toggle('hide', !html); s.innerHTML = html || ''; }

/* Servidores públicos y gratuitos para atravesar routers y redes móviles.
   No son claves tuyas: los credenciales TURN son los públicos que publica PeerJS. */
const PEER_OPTS = { config: { iceServers: [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' }
] } };
const NET = { brokerMs: 10000, linkMs: 15000, tries: 3 };
let netTimer = null;
function netWait(ms, onTimeout){ clearTimeout(netTimer); netTimer = setTimeout(onTimeout, ms); }
function netDone(){ clearTimeout(netTimer); netTimer = null; }

function connect(mode, code, attempt){
  attempt = attempt || 1;
  netDone();
  try { S.peer?.destroy(); } catch(e){}
  S.conn = null;
  if (mode === 'host') {
    const c = code || randCode();
    S.code = c;
    status('Conectando con el servidor…');
    S.peer = new Peer(PREFIX + c, PEER_OPTS);
    const peer = S.peer;
    netWait(NET.brokerMs, () => retry('host', c, attempt, 'El servidor de emparejamiento tarda en responder.'));
    peer.on('open', () => { if (S.peer !== peer) return; netDone(); status('Código de partida: <b>' + c + '</b><br>Esperando rival…'); });
    peer.on('connection', conn => {
      if (S.peer !== peer) return;
      if (S.conn && S.conn.open) { conn.on('open', () => { conn.send({ t:'full' }); setTimeout(() => conn.close(), 300); }); return; }
      status('Conectando con tu rival…');
      wire(conn);
      netWait(NET.linkMs, () => {
        if (S.conn && S.conn.open) return;
        try { conn.close(); } catch(e){}
        S.conn = null;
        status('Código de partida: <b>' + c + '</b><br>No se pudo enlazar. Que tu rival vuelva a pulsar «Unirme».');
      });
    });
  } else {
    status('Conectando con el servidor…');
    S.peer = new Peer(PEER_OPTS);
    const peer = S.peer;
    netWait(NET.brokerMs, () => retry('join', code, attempt, 'El servidor de emparejamiento tarda en responder.'));
    peer.on('open', () => {
      if (S.peer !== peer) return;
      status('Buscando la partida ' + code + '…');
      wire(peer.connect(PREFIX + code, { reliable:true }));
      netWait(NET.linkMs, () => retry('join', code, attempt, 'No se pudo enlazar los dos móviles.'));
    });
  }
  const peer = S.peer;
  peer.on('error', err => {
    if (S.peer !== peer) return;
    if (err.type === 'unavailable-id') return connect('host', null, attempt);
    if (err.type === 'peer-unavailable') { netDone(); leave(); return msg('No existe ninguna partida con ese código.'); }
    if (['network','server-error','socket-error','socket-closed','webrtc'].includes(err.type)) return retry(mode, mode === 'host' ? S.code : code, attempt, 'Fallo de red.');
    status('Problema de conexión (' + err.type + '). Sal y vuelve a entrar.');
  });
  peer.on('disconnected', () => { try { if (S.peer === peer && !peer.destroyed) peer.reconnect(); } catch(e){} });
}
function retry(mode, code, attempt, why){
  netDone();
  if ($('game').classList.contains('hide')) return;
  if (attempt < NET.tries) { status(why + ' Reintentando (' + (attempt + 1) + '/' + NET.tries + ')…'); setTimeout(() => connect(mode, code, attempt + 1), 800); }
  else status(why + '<br>Probad los dos en la misma Wi-Fi o salid y volved a entrar.');
}
function wire(conn){
  S.conn = conn;
  conn.on('open', () => { netDone(); send({ t:'hello', name:S.name }); });
  conn.on('data', onData);
  conn.on('error', () => {});
  conn.on('close', () => { if (S.conn === conn) { S.conn = null; if (!$('game').classList.contains('hide')) status('Tu rival se ha desconectado.'); } });
}
function send(m){ try { if (S.conn && S.conn.open) S.conn.send(m); } catch(e){} }
function onData(m){
  if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string') return;
  switch (m.t) {
    case 'hello':
      S.rivName = String(m.name || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e]/g, '').trim().slice(0, 14) || 'Rival';
      $('rivName').textContent = S.rivName;
      status(''); sfx('ready'); pop('¡' + S.rivName + ' ha entrado!', '#36f1a1');
      break;
    case 'hit': {
      const now = performance.now();
      if (now - S.lastHitIn < CFG.fireMs * 0.8) break;   // ignora ráfagas imposibles
      S.lastHitIn = now;
      takeHit(m.head === true ? CFG.headDmg : CFG.dmg, m.head === true); break;
    }
    case 'state': S.rivHp = Math.max(0, Math.min(CFG.maxHp, Number(m.hp) || 0)); hpUI(); break;
    case 'dead':
      S.myK++; S.rivHp = 0; hpUI(); scoreUI(); pop('¡ELIMINADO!', '#ff2d55'); sfx('kill');
      if (S.myK >= CFG.win) gameOver(true);
      break;
    case 'restart': resetMatch(); pop('¡Revancha!', '#36f1a1'); break;
    case 'full': leave(); msg('Esa partida ya está llena.'); break;
  }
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
    case 'shot': noise(.18, .5, 2500); tone(900, 120, .12, 'sawtooth', .18); break;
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
  }
});
}
