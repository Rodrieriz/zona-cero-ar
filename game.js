"use strict";
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

const CFG = { maxHp:100, shieldMs:2000, minScore:0.45, swapMs:450, maxPlayers:8 };
/* Armas: daño normal / a la cabeza. El daño lo calcula siempre el móvil que lo recibe con esta tabla. */
const WEAPONS = {
  rifle:  { name:'Fusil de asalto', mag:30, reserve:120, fireMs:110,  auto:true,  dmg:20, head:40,  reloadMs:2000, zoom:1.35, hipMiss:0,   snd:'rifle' },
  pistol: { name:'Pistola',         mag:12, reserve:48,  fireMs:220,  auto:false, dmg:25, head:50,  reloadMs:1400, zoom:1.2,  hipMiss:0,   snd:'pistol' },
  sniper: { name:'Francotirador',   mag:5,  reserve:20,  fireMs:1300, auto:false, dmg:80, head:100, reloadMs:2600, zoom:2.6,  hipMiss:0.7, snd:'sniper' }
};
const ORDER = ['rifle', 'pistol', 'sniper'];
const W = () => WEAPONS[S.wpn];
const fullAmmo = () => Object.fromEntries(ORDER.map(k => [k, { mag:WEAPONS[k].mag, res:WEAPONS[k].reserve }]));
const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);

/* modos y reglas que elige el creador de la partida */
const MODES = { ffa:'Todos contra todos', tdm:'Por equipos' };
const TEAMS = { r:{ name:'Rojo', color:'#ff3b4e' }, b:{ name:'Azul', color:'#3b8bff' } };
const RESPAWNS = [5, 10];
const GOALS = [5, 10, 20];
const ID_MIN = 0.6, ID_MARGIN = 0.05;   // parecido mínimo de ropa, y ventaja sobre el segundo

const S = {
  mode:null, code:null, isHost:false, hostId:null, phase:'room', gid:0,
  cfg:{ m:'ffa', rs:5, w:10 }, team:'', overLabel:'',
  model:null, stream:null, hp:CFG.maxHp, k:0, d:0, lastAttacker:null, lastTarget:null,
  wpn:'rifle', ammo:fullAmmo(), reloading:false, reloadTimer:0, switching:false, trigger:false, autoTimer:0, lightTimer:0,
  lastShot:0, dead:false, shieldUntil:0, preds:[], predT:0, busy:false, detMs:0, detN:0, lowQ:false,
  name:'', lastHitIn:{}, ads:false, gunInit:false, soloHits:0, audio:null, wake:null, regOn:false, deadTimer:0
};

try { $('name').value = localStorage.getItem('zc-name') || ''; } catch(e){}

/* ---------- avisos de compatibilidad ---------- */
const UA = navigator.userAgent || '';
const IN_APP = /FBAN|FBAV|Instagram|WhatsApp|Line\/|Twitter|TikTok|Snapchat|MicroMessenger|; wv\)/i.test(UA);
if (IN_APP) {
  $('inapp').classList.remove('hide');
  $('linkTxt').textContent = location.href.split('#')[0];
}
$('bCopy').onclick = async () => {
  try { await navigator.clipboard.writeText(location.href.split('#')[0]); $('bCopy').textContent = 'Enlace copiado'; }
  catch(e) { $('bCopy').textContent = 'Cópialo a mano'; }
};

/* ---------- portada ---------- */
function msg(t){ $('lobbyMsg').textContent = t || ''; }
function lockLobby(on){ ['bCreate','bJoin','bSolo'].forEach(i => $(i).disabled = on); }
function getName(){
  const n = cleanName($('name').value, 'Jugador');
  try { localStorage.setItem('zc-name', n); } catch(e){}
  return n;
}
function cleanName(n, def){ return String(n || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e]/g, '').trim().slice(0, 14) || def || 'Jugador'; }
const randCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');

$('bCreate').onclick = () => start('host');
$('bJoin').onclick = () => {
  const c = ($('code').value || '').trim().toUpperCase();
  if (!/^[A-Z2-9]{4}$/.test(c)) return msg('Escribe el código de 4 letras.');
  start('join', c);
};
$('bSolo').onclick = () => start('solo');
$('code').addEventListener('keydown', e => { if (e.key === 'Enter') $('bJoin').click(); });

async function openCamera(){
  return navigator.mediaDevices.getUserMedia({ audio:false, video:{ facingMode:{ideal:'environment'}, width:{ideal:1280}, height:{ideal:720} } });
}
async function start(mode, code){
  msg(''); lockLobby(true);
  S.mode = mode; S.name = getName();
  if (!window.isSecureContext) { lockLobby(false); return msg('La cámara solo funciona en una web con https.'); }
  if (!navigator.mediaDevices?.getUserMedia) {
    lockLobby(false);
    return msg(IN_APP ? 'Esta app no deja usar la cámara. Abre el enlace en Safari o Chrome.' : 'Este navegador no permite usar la cámara. Prueba con Safari o Chrome actualizados.');
  }
  initAudio();
  try { S.stream = await openCamera(); }
  catch(e) { lockLobby(false); return msg('No hay acceso a la cámara. Dale permiso en el navegador y vuelve a intentarlo.'); }
  $('cam').srcObject = S.stream;
  try { await $('cam').play(); } catch(e){}
  $('lobby').classList.add('hide'); $('game').classList.remove('hide');
  try { await document.documentElement.requestFullscreen?.(); } catch(e){}
  try { S.wake = await navigator.wakeLock?.request('screen'); } catch(e){}
  if (!S.gunInit && window.Gun3D) S.gunInit = Gun3D.init($('gun3d'));
  clearInterval(S.lightTimer); S.lightTimer = setInterval(sampleLight, 500);
  $('meName').textContent = S.name;
  resetMatch();
  if (mode === 'solo') {
    S.phase = 'play';
    $('score').classList.add('solo'); $('score').textContent = 'PRÁCTICA';
    setTarget(null); $('rivName').textContent = 'Impactos: 0'; $('rivCard').classList.remove('hide'); $('rivBar').classList.add('hide');
    status('Modo práctica: apunta a una persona y dispara.');
  } else {
    $('score').classList.remove('solo'); $('rivBar').classList.remove('hide');
    S.isHost = mode === 'host'; S.hostId = S.isHost ? myId : null;
    S.phase = 'room'; S.gid = 0; S.cfg = { m:'ffa', rs:5, w:10 }; S.team = '';
    connect(mode === 'host' ? randCode() : code, mode);
    showRoom();
  }
  loadModel();
}

/* ---------- visión ---------- */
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
    const t0 = performance.now();
    try {
      const p = await S.model.detect(v, 6, CFG.minScore);
      S.preds = p.filter(d => d.class === 'person');
      S.predT = performance.now();
    } catch(e){}
    // móviles lentos: baja la calidad del arma 3D para dejar sitio a la detección
    S.detMs = S.detMs * 0.9 + (performance.now() - t0) * 0.1; S.detN++;
    if (!S.lowQ && S.detN > 20 && S.detMs > 200) { S.lowQ = true; window.Gun3D?.setQuality?.('low'); }
    S.busy = false;
    draw();
  }
  if (!$('game').classList.contains('hide')) requestAnimationFrame(loop);
}
/* coordenadas del vídeo -> pantalla (object-fit: cover + zoom al apuntar) */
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
      if (!best || p.score > best.score) best = { r, head, score:p.score, bbox:p.bbox };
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
  if (S.switching || S.dead || S.phase === 'over') return;
  releaseTrigger();
  clearTimeout(S.reloadTimer); S.reloading = false;
  const next = ORDER[(ORDER.indexOf(S.wpn) + 1) % ORDER.length];
  S.switching = true; window.Gun3D?.setWeapon(next); sfx('swap');
  setTimeout(() => { S.wpn = next; ammoUI(); applyView(); }, CFG.swapMs / 2);
  setTimeout(() => { S.switching = false; }, CFG.swapMs);
}

/* ¿a quién le he dado? Con un solo rival vivo no hace falta mirar la ropa. */
function identify(t){
  const now = performance.now();
  const others = [...players.entries()].filter(([, p]) => now - p.last < NET.goneMs && !p.dead);
  if (!others.length) return { err:'Nadie más en la partida' };
  let id = null;
  if (others.length === 1) id = others[0][0];
  else {
    const sig = Ident.signature($('cam'), t.bbox);
    let b1 = 0, b2 = 0;
    for (const [pid] of others) {
      const s = Ident.similarity(sig, sigs.get(pid));
      if (s > b1) { b2 = b1; b1 = s; id = pid; } else if (s > b2) b2 = s;
    }
    if (!id || b1 < ID_MIN || b1 - b2 < ID_MARGIN) return { err:'No identificado' };
  }
  const p = players.get(id);
  if (S.cfg.m === 'tdm' && p.tm && p.tm === S.team) return { err:'¡Es de tu equipo!' };
  return { id, p };
}

function shoot(){
  if (S.dead || S.phase !== 'play' || S.reloading || S.switching || S.regOn) return;
  const w = W(), a = S.ammo[S.wpn], now = performance.now();
  if (now - S.lastShot < w.fireMs * 0.95) return;
  if (a.mag <= 0) { releaseTrigger(); sfx('empty'); reload(); return; }
  S.lastShot = now; a.mag--; ammoUI();
  sfx(w.snd); window.Gun3D?.fire();
  let t = target();
  if (t && !S.ads && w.hipMiss && Math.random() < w.hipMiss) t = null;   // el francotirador sin apuntar falla mucho
  if (t) {
    const dmg = t.head ? w.head : w.dmg;
    if (S.mode === 'solo') {
      hitmarker(t.head); pop((t.head ? '¡CABEZA! ' : '') + '-' + dmg, t.head ? '#ffd60a' : '#fff'); sfx('tick');
      S.soloHits++; $('rivName').textContent = 'Impactos: ' + S.soloHits;
    } else {
      const who = identify(t);
      if (who.err) pop(who.err, '#ffd60a');
      else {
        hitmarker(t.head); pop((t.head ? '¡CABEZA! ' : '') + '-' + dmg, t.head ? '#ffd60a' : '#fff'); sfx('tick');
        setTarget(who.id);
        send({ t:'hit', to:who.id, w:S.wpn, head:t.head });
      }
    }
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
function feed(html){
  const d = document.createElement('div'); d.innerHTML = html;
  $('feed').prepend(d); while ($('feed').children.length > 4) $('feed').lastChild.remove();
  setTimeout(() => d.remove(), 5000);
}
const tag = (id) => {
  const p = id === myId ? { name:S.name, tm:S.team } : players.get(id);
  if (!p) return '<b>?</b>';
  const col = S.cfg.m === 'tdm' && TEAMS[p.tm] ? TEAMS[p.tm].color : '#fff';
  return '<b style="color:' + col + '">' + esc(p.name) + '</b>';
};

/* ---------- recibir daño, morir y reaparecer ---------- */
function takeHit(dmg, head, from){
  if (S.dead || S.phase !== 'play' || performance.now() < S.shieldUntil) return;
  S.hp = Math.max(0, S.hp - dmg); S.lastAttacker = from;
  const h = $('hit'); h.classList.add('on'); setTimeout(() => h.classList.remove('on'), 60);
  try { navigator.vibrate?.(head ? [80,40,120] : 90); } catch(e){}
  sfx('hurt');
  hpUI(); heartbeat();
  if (S.hp <= 0) die();
}
function die(){
  releaseTrigger(); setAds(false);
  S.dead = true; S.d++;
  send({ t:'dead', by:S.lastAttacker });
  feed(tag(S.lastAttacker) + ' te ha eliminado');
  heartbeat();
  $('dead').classList.remove('hide');
  let n = S.cfg.rs;
  $('deadTxt').textContent = 'Reapareces en ' + n;
  clearInterval(S.deadTimer);
  S.deadTimer = setInterval(() => {
    n--; $('deadTxt').textContent = 'Reapareces en ' + n;
    if (n <= 0) { clearInterval(S.deadTimer); respawn(); }
  }, 1000);
}
function respawn(){
  if (S.phase !== 'play') return;
  S.dead = false; S.hp = CFG.maxHp; S.ammo = fullAmmo(); S.reloading = false; clearTimeout(S.reloadTimer);
  S.shieldUntil = performance.now() + CFG.shieldMs;
  $('dead').classList.add('hide'); hpUI(); ammoUI(); heartbeat();
}
function resetMatch(){
  clearTimeout(S.reloadTimer); clearInterval(S.deadTimer);
  Object.assign(S, { hp:CFG.maxHp, k:0, d:0, ammo:fullAmmo(), reloading:false, dead:false, soloHits:0, shieldUntil:0, lastAttacker:null, lastHitIn:{} });
  for (const p of players.values()) { p.k = 0; p.d = 0; }
  $('over').classList.add('hide'); $('dead').classList.add('hide');
  hpUI(); scoreUI(); ammoUI();
}
function hpUI(){
  $('meBar').firstElementChild.style.width = S.hp + '%';
  $('meBar').classList.toggle('low', S.hp <= 25);
  const p = S.lastTarget && players.get(S.lastTarget);
  if (p) {
    $('rivBar').firstElementChild.style.width = p.hp + '%';
    $('rivBar').classList.toggle('low', p.hp <= 25);
  }
}
function setTarget(id){
  S.lastTarget = id;
  const p = id && players.get(id);
  $('rivCard').classList.toggle('hide', !p && S.mode !== 'solo');
  if (p) { $('rivName').textContent = p.name; hpUI(); }
}

/* ---------- marcador ---------- */
function roster(){
  const now = performance.now();
  const list = [{ id:myId, name:S.name, tm:S.team, k:S.k, d:S.d, me:true }];
  for (const [id, p] of players) if (now - p.last < NET.goneMs) list.push({ id, name:p.name, tm:p.tm, k:p.k, d:p.d });
  return list;
}
function teamScore(t){ return roster().filter(p => p.tm === t).reduce((a, p) => a + p.k, 0); }
function scoreUI(){
  if (S.mode === 'solo') return;
  const sc = $('score');
  if (S.phase === 'room') { sc.innerHTML = 'SALA<small>' + esc(S.code || '') + '</small>'; return; }
  if (S.cfg.m === 'tdm') {
    sc.innerHTML = '<span style="color:' + TEAMS.r.color + '">' + teamScore('r') + '</span> – <span style="color:' + TEAMS.b.color + '">' + teamScore('b') + '</span><small>a ' + S.cfg.w + ' · marcador</small>';
  } else {
    const top = roster().sort((a, b) => b.k - a.k)[0];
    sc.innerHTML = S.k + '<small>' + (top && !top.me && top.k > S.k ? 'líder: ' + esc(top.name) + ' ' + top.k : 'a ' + S.cfg.w + ' · marcador') + '</small>';
  }
}
function boardHTML(){
  const list = roster().sort((a, b) => b.k - a.k || a.d - b.d);
  const dot = p => S.cfg.m === 'tdm' && TEAMS[p.tm] ? '<i class="dot" style="background:' + TEAMS[p.tm].color + '"></i>' : '';
  let h = '';
  if (S.cfg.m === 'tdm') h += '<p class="teams"><b style="color:' + TEAMS.r.color + '">Rojo ' + teamScore('r') + '</b> · <b style="color:' + TEAMS.b.color + '">Azul ' + teamScore('b') + '</b></p>';
  h += '<table><tr><th>Jugador</th><th>Bajas</th><th>Muertes</th></tr>' +
    list.map(p => '<tr' + (p.me ? ' class="me"' : '') + '><td>' + dot(p) + esc(p.name) + (p.me ? ' (tú)' : '') + '</td><td>' + p.k + '</td><td>' + p.d + '</td></tr>').join('') + '</table>';
  return h;
}
$('score').onclick = () => {
  if (S.mode === 'solo') return;
  if (S.phase === 'room') return showRoom();
  $('boardBody').innerHTML = boardHTML(); $('board').classList.remove('hide');
};
$('board').onclick = () => $('board').classList.add('hide');

/* ---------- sala: el creador elige modo y reglas, todos eligen equipo y se registran ---------- */
function smallerTeam(){
  const c = { r:0, b:0 }; roster().forEach(p => { if (!p.me && c[p.tm] != null) c[p.tm]++; });
  return c.r <= c.b ? 'r' : 'b';
}
function showRoom(){
  if (S.mode === 'solo') return;
  lastRoom = '';
  $('room').classList.remove('hide'); renderRoom();
}
let lastRoom = '', lastReg = '';
function renderRoom(){
  if ($('room').classList.contains('hide')) return;
  const host = S.isHost, c = S.cfg, list = roster(), inPlay = S.phase === 'play';
  const seg = (key, opts, val, label) => host
    ? '<div class="seg">' + opts.map(([v, t]) => '<button class="ui' + (v === val ? ' on' : '') + '" data-set="' + key + ':' + v + '">' + t + '</button>').join('') + '</div>'
    : '<p class="ro">' + label + '</p>';
  let h = '<div class="code"><small>Código de la partida</small><b>' + esc(S.code || '…') + '</b><small>Pásaselo a los demás jugadores</small></div>';
  h += '<h3>Modo</h3>' + seg('m', Object.entries(MODES), c.m, MODES[c.m]);
  h += '<h3>Reaparecer</h3>' + seg('rs', RESPAWNS.map(v => [v, 'A los ' + v + ' s']), c.rs, 'A los ' + c.rs + ' s');
  h += '<h3>' + (c.m === 'tdm' ? 'Bajas del equipo para ganar' : 'Bajas para ganar') + '</h3>' + seg('w', GOALS.map(v => [v, v]), c.w, c.w);
  if (c.m === 'tdm') h += '<h3>Tu equipo</h3><div class="seg">' + Object.entries(TEAMS).map(([k, t]) =>
    '<button class="ui team' + (S.team === k ? ' on' : '') + '" data-team="' + k + '" style="--tc:' + t.color + '">' + t.name + '</button>').join('') + '</div>';
  h += '<h3>Jugadores (' + list.length + '/' + CFG.maxPlayers + ')</h3><ul class="plist">' + list.map(p => {
    const dot = c.m === 'tdm' && TEAMS[p.tm] ? '<i class="dot" style="background:' + TEAMS[p.tm].color + '"></i>' : '';
    const reg = p.me ? '' : (sigs.has(p.id) ? '<span class="ok">registrado</span>' : '<span class="no">sin registrar</span>');
    const crown = (p.me ? S.isHost : p.id === S.hostId) ? ' <small>(crea la partida)</small>' : '';
    return '<li>' + dot + esc(p.name) + (p.me ? ' (tú)' : '') + crown + reg + '</li>';
  }).join('') + '</ul>';
  const unreg = list.filter(p => !p.me && !sigs.has(p.id)).length;
  if (list.length > 2) h += '<p class="hint">Con más de 2 jugadores el juego reconoce a cada uno por su ropa. Toca «Registrar jugadores», apunta a cada persona y toca su nombre.' + (unreg ? ' Faltan ' + unreg + '.' : ' ¡Todos registrados!') + '</p>';
  else h += '<p class="hint">Con 2 jugadores no hace falta registrar a nadie. Si vais a ser más, cuantos más colores distintos llevéis, mejor os reconoce.</p>';
  h += '<button class="btn alt ui" data-act="reg">Registrar jugadores</button>';
  if (inPlay) h += '<button class="btn ui" data-act="close">Volver a la partida</button>';
  else if (host) h += '<button class="btn ui" data-act="start"' + (list.length < 2 ? ' disabled' : '') + '>' + (list.length < 2 ? 'Esperando jugadores…' : 'Empezar partida') + '</button>';
  else h += '<p class="wait">Esperando a que ' + esc(players.get(S.hostId)?.name || 'el creador') + ' empiece la partida…</p>';
  h += '<button class="btn ghost ui" data-act="leave">Salir</button>';
  if (h !== lastRoom) { lastRoom = h; $('roomBody').innerHTML = h; }   // no redibuja si nada cambió (no corta los toques)
}
$('room').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.set && S.isHost) {
    const [k, v] = b.dataset.set.split(':');
    if (k === 'm' && has(MODES, v)) S.cfg.m = v;
    if (k === 'rs' && RESPAWNS.includes(+v)) S.cfg.rs = +v;
    if (k === 'w' && GOALS.includes(+v)) S.cfg.w = +v;
    if (S.cfg.m === 'tdm' && !S.team) S.team = smallerTeam();
    heartbeat(); renderRoom(); scoreUI();
  } else if (b.dataset.team && has(TEAMS, b.dataset.team)) {
    S.team = b.dataset.team; heartbeat(); renderRoom();
  } else switch (b.dataset.act) {
    case 'reg': startReg(); break;
    case 'start': if (S.isHost && roster().length >= 2) hostStart(); break;
    case 'close': $('room').classList.add('hide'); break;
    case 'leave': leave(); break;
  }
});

/* ---------- registro de ropa ---------- */
function startReg(){
  S.regOn = true; $('game').classList.add('reging'); $('room').classList.add('hide'); $('reg').classList.remove('hide'); renderReg();
}
function renderReg(){
  if (!S.regOn) return;
  const list = roster().filter(p => !p.me);
  const h = list.length ? list.map(p =>
    '<button class="ui chip' + (sigs.has(p.id) ? ' ok' : '') + '" data-reg="' + esc(p.id) + '">' + esc(p.name) + (sigs.has(p.id) ? ' ✓' : '') + '</button>').join('')
    : '<p>Todavía no hay más jugadores en la sala.</p>';
  if (h !== lastReg) { lastReg = h; $('regChips').innerHTML = h; }
}
$('regChips').addEventListener('click', async e => {
  const b = e.target.closest('[data-reg]'); if (!b || b.disabled) return;
  const id = b.dataset.reg; if (!players.has(id)) return;
  if (!target()) { pop('Pon a la persona en la mira', '#ffd60a'); return; }
  b.disabled = true; b.textContent = 'Escaneando…';
  const samples = [];
  for (let i = 0; i < 6; i++) {
    const t = target();
    if (t) samples.push(Ident.signature($('cam'), t.bbox));
    await new Promise(r => setTimeout(r, 200));
  }
  b.disabled = false; lastReg = '';
  const sig = samples.length >= 3 ? Ident.average(samples) : null;
  if (!sig) { pop('No se ha visto bien. Prueba otra vez', '#ffd60a'); renderReg(); return; }
  sigs.set(id, sig); send({ t:'sig', id, v:Ident.encode(sig) });
  sfx('ready'); pop((players.get(id)?.name || '') + ' registrado', '#36f1a1');
  renderReg(); renderRoom();
});
$('regDone').onclick = () => { S.regOn = false; $('game').classList.remove('reging'); $('reg').classList.add('hide'); showRoom(); };

/* ---------- inicio y fin de partida (los decide quien la crea) ---------- */
function hostStart(){
  S.gid++; S.phase = 'play'; S.overLabel = '';
  send({ t:'start', g:S.gid, c:S.cfg });
  applyStart();
}
function applyStart(){
  S.phase = 'play'; resetMatch();
  if (S.cfg.m === 'tdm' && !S.team) S.team = smallerTeam();
  if (S.cfg.m !== 'tdm') S.team = '';
  $('room').classList.add('hide'); $('reg').classList.add('hide'); S.regOn = false; $('game').classList.remove('reging');
  setTarget(null); scoreUI(); heartbeat();
  status(''); pop('¡A jugar!', '#36f1a1'); sfx('ready');
}
function checkWin(){
  if (!S.isHost || S.phase !== 'play') return;
  let label = '';
  if (S.cfg.m === 'tdm') {
    const r = teamScore('r'), b = teamScore('b');
    if (r >= S.cfg.w || b >= S.cfg.w) label = r >= b ? 'r' : 'b';
  } else {
    const top = roster().sort((a, b) => b.k - a.k)[0];
    if (top && top.k >= S.cfg.w) label = 'p:' + top.id;
  }
  if (label) { send({ t:'over', g:S.gid, l:label }); applyOver(label); }
}
function applyOver(label){
  if (S.phase === 'over') return;
  S.phase = 'over'; S.overLabel = label;
  releaseTrigger(); setAds(false); clearInterval(S.deadTimer); $('dead').classList.add('hide');
  let won = false, title = '';
  if (label === 'r' || label === 'b') { won = S.team === label; title = 'Gana el equipo ' + TEAMS[label].name; }
  else if (label.startsWith('p:')) {
    const id = label.slice(2); won = id === myId;
    title = won ? 'Has ganado' : 'Gana ' + (players.get(id)?.name || 'otro jugador');
  }
  $('overT').textContent = won ? '¡VICTORIA!' : 'DERROTA';
  $('overS').textContent = title;
  $('overBoard').innerHTML = boardHTML();
  $('bRoom').classList.toggle('hide', !S.isHost);
  $('overWait').classList.toggle('hide', S.isHost);
  $('over').classList.remove('hide');
  sfx(won ? 'win' : 'lose');
}
function applyRoom(){
  S.phase = 'room'; resetMatch(); setTarget(null); scoreUI(); showRoom();
}
$('bRoom').onclick = () => { if (!S.isHost) return; send({ t:'room', g:S.gid }); applyRoom(); heartbeat(); };
$('bExit').onclick = $('quit').onclick = () => leave();

function leave(){
  netClose(); releaseTrigger(); setAds(false); clearInterval(S.lightTimer); clearInterval(S.deadTimer);
  S.regOn = false; $('game').classList.remove('reging'); ['room','reg','board','over','dead'].forEach(i => $(i).classList.add('hide'));
  S.stream?.getTracks().forEach(t => t.stop());
  try { S.wake?.release(); } catch(e){}
  try { document.fullscreenElement && document.exitFullscreen(); } catch(e){}
  $('game').classList.add('hide'); $('lobby').classList.remove('hide'); lockLobby(false);
}

/* ---------- red: mensajes reenviados por servidores MQTT públicos ----------
   Funciona con Wi-Fi o datos móviles porque va por WebSocket seguro (como una web normal).
   Se conecta a dos servidores a la vez y quita los mensajes repetidos: si uno falla, sigue el otro.
   Por aquí solo viaja: nombre, equipo, vida, bajas, impactos y la huella de color de la ropa.
   Nada de imágenes de la cámara ni datos tuyos. */
function status(html){ const s = $('status'); s.classList.toggle('hide', !html); s.innerHTML = html || ''; }

const BROKERS = location.hostname === 'localhost'
  ? ['ws://localhost:9001']
  : ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt'];
const TOPIC = 'zonacero-ar/v3/';
const NET = { hbMs: 1500, goneMs: 6500, findMs: 7000 };
const myId = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => 'abcdefghijklmnopqrstuvwxyz234567'[b % 32]).join('');
const ID_RE = /^[a-z2-7]{8}$/;
let clients = [], seq = 0, hbTimer = 0, dedupe = new Set(), dedupeQ = [];
const players = new Map();   // id -> { name, hp, tm, k, d, dead, host, last }
const sigs = new Map();      // id -> huella de ropa

function connect(code, mode){
  S.code = code;
  players.clear(); sigs.clear(); dedupe.clear(); dedupeQ = [];
  status('Conectando…');
  const topic = TOPIC + S.code;
  let up = 0;
  clients = BROKERS.map(url => {
    const c = mqtt.connect(url, { clientId: 'zca_' + myId + '_' + Math.random().toString(36).slice(2, 6), clean: true, keepalive: 30, connectTimeout: 8000, reconnectPeriod: 2000, resubscribe: true });
    c.on('connect', () => {
      c.subscribe(topic, { qos: 0 });
      up++; if (up === 1) onNetUp(mode);
      heartbeat();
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
  status('');
  if (mode === 'host') return renderRoom();
  status('Buscando la partida ' + S.code + '…');
  setTimeout(() => {
    if ($('game').classList.contains('hide') || S.mode !== 'join') return;
    const n = activeCount();
    if (!n) { leave(); msg('No encuentro la partida ' + S.code + '. Revisa el código.'); }
    else if (n >= CFG.maxPlayers) { leave(); msg('Esa partida ya está llena.'); }
    else status('');
  }, NET.findMs);
}
function activeCount(){ const now = performance.now(); let n = 0; for (const p of players.values()) if (now - p.last < NET.goneMs) n++; return n; }

function heartbeat(){
  if (!clients.length) return;
  hostCheck();
  const m = { t:'hb', n:S.name, hp:S.hp, tm:S.team, k:S.k, d:S.d, x:S.dead ? 1 : 0 };
  if (S.isHost) m.c = { m:S.cfg.m, rs:S.cfg.rs, w:S.cfg.w, ph:S.phase, g:S.gid, l:S.overLabel };
  send(m);
  checkWin(); scoreUI(); renderRoom(); renderReg();
}
/* si quien creó la partida se va, la lleva el jugador con el identificador más bajo */
function hostCheck(){
  const now = performance.now();
  const alive = id => id === myId || (players.get(id) && now - players.get(id).last < NET.goneMs);
  if (S.hostId && alive(S.hostId)) return;
  if (!S.hostId && S.mode === 'join') return;   // aún no hemos oído a nadie
  const ids = [myId, ...[...players.entries()].filter(([, p]) => now - p.last < NET.goneMs).map(([id]) => id)].sort();
  S.hostId = ids[0];
  if (ids[0] === myId && !S.isHost) { S.isHost = true; feed('Ahora llevas tú la partida'); }
}
function send(m){
  if (!clients.length) return;
  m.f = myId; m.s = ++seq;
  const payload = JSON.stringify(m);
  for (const c of clients) if (c.connected) { try { c.publish(TOPIC + S.code, payload, { qos: 0 }); } catch(e){} }
}
const num = (v, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : lo; };
function readCfg(c){
  if (!c || typeof c !== 'object') return null;
  if (!has(MODES, c.m) || !RESPAWNS.includes(c.rs) || !GOALS.includes(c.w)) return null;
  if (!['room','play','over'].includes(c.ph) || !Number.isInteger(c.g) || c.g < 0) return null;
  const l = typeof c.l === 'string' && (/^[rb]$/.test(c.l) || /^p:[a-z2-7]{8}$/.test(c.l)) ? c.l : '';
  return { m:c.m, rs:c.rs, w:c.w, ph:c.ph, g:c.g, l };
}
function onRaw(buf){
  if (!buf || buf.length > 2000) return;
  let m; try { m = JSON.parse(new TextDecoder().decode(buf)); } catch(e) { return; }
  if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string') return;
  if (typeof m.f !== 'string' || !ID_RE.test(m.f) || m.f === myId || !Number.isInteger(m.s)) return;
  const key = m.f + ':' + m.s;                // el mismo mensaje llega por los dos servidores
  if (dedupe.has(key)) return;
  dedupe.add(key); dedupeQ.push(key); if (dedupeQ.length > 600) dedupe.delete(dedupeQ.shift());

  const now = performance.now();
  let p = players.get(m.f);
  const isNew = !p || now - p.last > NET.goneMs;
  if (!p) {
    if (activeCount() >= CFG.maxPlayers - 1) return;   // sala llena
    p = { name:'Jugador', hp:CFG.maxHp, tm:'', k:0, d:0, dead:false, host:false, last:0 };
    players.set(m.f, p);
  }
  p.last = now;
  if (m.t === 'bye') { p.last = 0; feed(tag(m.f) + ' ha salido'); renderRoom(); return; }

  switch (m.t) {
    case 'hb': {
      p.name = cleanName(m.n); p.hp = num(m.hp, 0, CFG.maxHp);
      p.tm = has(TEAMS, m.tm) ? m.tm : ''; p.k = num(m.k, 0, 999); p.d = num(m.d, 0, 999); p.dead = m.x === 1;
      if (isNew) {
        feed(tag(m.f) + ' se ha unido'); sfx('ready');
        if (S.isHost && sigs.size) {             // le pasamos las huellas que ya tenemos
          const l = {}; for (const [id, s] of sigs) l[id] = Ident.encode(s);
          send({ t:'sigs', l });
        }
      }
      const c = m.c && readCfg(m.c);
      if (c) onHostState(m.f, c);
      if (m.f === S.lastTarget) hpUI();
      break;
    }
    case 'sig': {
      if (!ID_RE.test(m.id) || m.id === myId) break;
      const s = Ident.decode(m.v); if (s) { sigs.set(m.id, s); renderRoom(); renderReg(); }
      break;
    }
    case 'sigs': {
      if (!m.l || typeof m.l !== 'object') break;
      Object.keys(m.l).slice(0, CFG.maxPlayers).forEach(id => {
        if (!ID_RE.test(id) || id === myId || sigs.has(id)) return;
        const s = Ident.decode(m.l[id]); if (s) sigs.set(id, s);
      });
      renderRoom(); renderReg();
      break;
    }
    case 'hit': {
      if (m.to !== myId || S.phase !== 'play') break;
      if (!has(WEAPONS, m.w)) break;                                    // solo armas conocidas
      if (S.cfg.m === 'tdm' && p.tm && p.tm === S.team) break;          // sin fuego amigo
      const w = WEAPONS[m.w];
      if (now - (S.lastHitIn[m.f] || 0) < w.fireMs * 0.8) break;        // ignora ráfagas imposibles
      S.lastHitIn[m.f] = now;
      takeHit(m.head === true ? w.head : w.dmg, m.head === true, m.f);
      break;
    }
    case 'dead': {
      p.dead = true; p.d++;
      const by = typeof m.by === 'string' && ID_RE.test(m.by) ? m.by : null;
      if (by === myId) { S.k++; pop('¡Has eliminado a ' + p.name + '!', '#ff2d55'); sfx('kill'); heartbeat(); }
      else if (by && players.get(by)) players.get(by).k++;
      feed((by ? tag(by) : '<b>?</b>') + ' ha eliminado a ' + tag(m.f));
      scoreUI();
      break;
    }
    case 'start': {
      if (m.f !== S.hostId) break;
      const c = readCfg(Object.assign({}, m.c, { ph:'play', g:m.g, l:'' }));
      if (c && c.g > S.gid) { S.gid = c.g; S.cfg = { m:c.m, rs:c.rs, w:c.w }; applyStart(); }
      break;
    }
    case 'over': {
      if (m.f !== S.hostId || m.g !== S.gid || S.phase !== 'play') break;
      const c = readCfg({ m:S.cfg.m, rs:S.cfg.rs, w:S.cfg.w, ph:'over', g:S.gid, l:m.l });
      if (c && c.l) applyOver(c.l);
      break;
    }
    case 'room': if (m.f === S.hostId && S.phase !== 'room') applyRoom(); break;
  }
}
/* estado que anuncia quien lleva la partida: sirve también para quien entra tarde o pierde un mensaje */
function onHostState(id, c){
  if (S.isHost) {
    if (id < myId) { S.isHost = false; S.hostId = id; } else return;   // dos creadores a la vez: gana el id más bajo
  }
  S.hostId = id;
  const changed = c.m !== S.cfg.m || c.rs !== S.cfg.rs || c.w !== S.cfg.w;
  S.cfg = { m:c.m, rs:c.rs, w:c.w };
  if (S.cfg.m === 'tdm' && !S.team) { S.team = smallerTeam(); heartbeat(); }
  if (S.cfg.m !== 'tdm' && S.team) S.team = '';
  if (c.ph === 'play' && (S.phase !== 'play' || c.g > S.gid)) { S.gid = c.g; applyStart(); }
  else if (c.ph === 'over' && S.phase === 'play' && c.l) applyOver(c.l);
  else if (c.ph === 'room' && S.phase !== 'room') { S.gid = c.g; applyRoom(); }
  if (changed) { renderRoom(); scoreUI(); }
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
      try { S.stream = await openCamera(); v.srcObject = S.stream; }
      catch(e) { status('Se ha perdido la cámara. Sal y vuelve a entrar.'); }
    }
    try { await v.play(); } catch(e){}
  }
});
}
