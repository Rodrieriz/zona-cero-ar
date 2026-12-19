"use strict";
/* Armas en 3D en primera persona con Three.js: fusil, pistola y francotirador.
   Expone window.Gun3D = { init, setWeapon, fire, reload, setAds, setLight } */
{
const T = window.THREE;
let renderer, scene, camera, rig, hemi, sun, flash, flashLight;
const models = {};
let cur = 'rifle', want = 'rifle', swapStart = -1;
let ads = false, adsT = 0, recoil = 0, recoilV = 0, reloadUntil = 0, reloadMs = 1, flashUntil = 0, last = 0;
let expo = 1, expoTarget = 1, port = true;

/* posición de cadera y de apuntado de cada arma (y de apuntado = -altura de la mira) */
const POSE = {
  rifle:  { hip: [0.16, -0.2, -0.42],  aim: [0, -0.099, -0.40], kick: 0.05, flashZ: -0.75 },
  pistol: { hip: [0.11, -0.12, -0.34], aim: [0, -0.049, -0.33], kick: 0.08, flashZ: -0.2 },
  sniper: { hip: [0.17, -0.21, -0.46], aim: [0, -0.085, -0.30], kick: 0.11, flashZ: -1.1 }
};

/* ---------- texturas y materiales ---------- */
function noiseTex(lo, hi, size){
  const c = document.createElement('canvas'); c.width = c.height = size || 128;
  const x = c.getContext('2d'), d = x.createImageData(c.width, c.height);
  for (let i = 0; i < d.data.length; i += 4) { const v = lo + Math.random() * (hi - lo); d.data[i] = d.data[i+1] = d.data[i+2] = v; d.data[i+3] = 255; }
  x.putImageData(d, 0, 0);
  const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(4, 4); return t;
}
const grain = noiseTex(205, 255), rough = noiseTex(150, 255);
grain.colorSpace = T.SRGBColorSpace;
const M = (o) => new T.MeshStandardMaterial(o);
const mat = {
  metal:   M({ color: 0x2c2f34, metalness: 0.85, roughness: 0.38, roughnessMap: rough }),
  blued:   M({ color: 0x17191c, metalness: 0.8, roughness: 0.3 }),
  steel:   M({ color: 0x55595e, metalness: 0.95, roughness: 0.25 }),
  poly:    M({ color: 0x1d1e21, metalness: 0.0, roughness: 0.78, map: grain }),
  fde:     M({ color: 0x8c7b5b, metalness: 0.0, roughness: 0.72, map: grain }),
  olive:   M({ color: 0x4b5038, metalness: 0.0, roughness: 0.8, map: grain }),
  hole:    M({ color: 0x050506, metalness: 0.0, roughness: 1 }),
  glove:   M({ color: 0x2e2f2a, metalness: 0.0, roughness: 0.95, map: grain }),
  pad:     M({ color: 0x18181a, metalness: 0.0, roughness: 0.6 }),
    lens:    M({ color: 0x3a6fa0, metalness: 0.9, roughness: 0.05, transparent: true, opacity: 0.55 }),
  glass:   M({ color: 0xbfe6ff, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.16, side: T.DoubleSide }),
  white:   new T.MeshBasicMaterial({ color: 0xf2f2f2 }),
  red:     new T.MeshBasicMaterial({ color: 0xff2533 })
};

/* ---------- piezas ---------- */
let G; // grupo en construcción
function rboxGeo(w, h, d, r){
  r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
  const g = new T.BoxGeometry(w, h, d, 4, 4, 4), p = g.attributes.position, n = g.attributes.normal;
  const hw = w / 2 - r, hh = h / 2 - r, hd = d / 2 - r, v = new T.Vector3(), c = new T.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    c.set(Math.max(-hw, Math.min(hw, v.x)), Math.max(-hh, Math.min(hh, v.y)), Math.max(-hd, Math.min(hd, v.z)));
    v.sub(c);
    if (v.lengthSq() > 1e-12) { v.normalize(); n.setXYZ(i, v.x, v.y, v.z); v.multiplyScalar(r); }
    p.setXYZ(i, c.x + v.x, c.y + v.y, c.z + v.z);
  }
  return g;
}
function add(geo, m, x, y, z, rx, ry, rz){
  const o = new T.Mesh(geo, m); o.position.set(x, y, z);
  o.rotation.set(rx || 0, ry || 0, rz || 0); G.add(o); return o;
}
const rbox = (w, h, d, r, m, x, y, z, rx, ry, rz) => add(rboxGeo(w, h, d, r), m, x, y, z, rx, ry, rz);
const box = (w, h, d, m, x, y, z, rx, ry, rz) => add(new T.BoxGeometry(w, h, d), m, x, y, z, rx, ry, rz);
/* cilindro a lo largo de Z: r1 = radio delantero (-Z), r2 = radio trasero (+Z) */
function tube(r1, r2, len, m, x, y, z, open){
  const g = new T.CylinderGeometry(r2, r1, len, 24, 1, !!open);
  if (open) m = m.clone(), m.side = T.DoubleSide;
  return add(g, m, x, y, z, Math.PI / 2);
}
function limb(r, from, to, m){
  const a = new T.Vector3(...from), b = new T.Vector3(...to), len = a.distanceTo(b);
  const o = new T.Mesh(new T.CapsuleGeometry(r, Math.max(0.001, len), 6, 12), m || mat.glove);
  o.position.copy(a).add(b).multiplyScalar(0.5);
  o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.sub(a).normalize());
  G.add(o); return o;
}
/* perfil lateral (z, y) extruido de lado a lado */
function profile(pts, width, m, x, y, z, bevel){
  const s = new T.Shape(); pts.forEach(([a, b], i) => i ? s.lineTo(a, b) : s.moveTo(a, b)); s.closePath();
  const bv = bevel == null ? 0.003 : bevel;
  const g = new T.ExtrudeGeometry(s, { depth: width - 2 * bv, bevelEnabled: bv > 0, bevelThickness: bv, bevelSize: bv, bevelSegments: 3, curveSegments: 8 });
  g.rotateY(-Math.PI / 2); g.translate((width - 2 * bv) / 2, 0, 0);
  return add(g, m, x, y, z);
}
function rail(len, x, y, z){ // raíl picatinny
  box(0.024, 0.008, len, mat.blued, x, y, z);
  const n = Math.floor(len / 0.01);
  for (let i = 0; i < n; i++) box(0.026, 0.004, 0.005, mat.blued, x, y + 0.006, z - len / 2 + 0.005 + i * 0.01);
}
function finger(x0, y0, z, x1, y1, x2, y2){ limb(0.0085, [x0, y0, z], [x1, y1, z]); limb(0.008, [x1, y1, z], [x2, y2, z]); }

/* ---------- fusil de asalto ---------- */
function buildRifle(){
  G = new T.Group();
  rbox(0.046, 0.05, 0.19, 0.006, mat.metal, 0, -0.008, -0.13);          // receptor inferior
  rbox(0.05, 0.046, 0.23, 0.007, mat.metal, 0, 0.036, -0.15);           // receptor superior
  rail(0.23, 0, 0.063, -0.15);
  box(0.002, 0.016, 0.05, mat.hole, 0.0255, 0.033, -0.12);              // ventana de expulsión
  box(0.002, 0.018, 0.054, mat.blued, 0.0262, 0.031, -0.118);           // tapa guardapolvo
  tube(0.007, 0.007, 0.03, mat.blued, 0.026, 0.05, -0.05).rotation.set(0, Math.PI / 2, 0); // asistente de cierre
  rbox(0.036, 0.008, 0.012, 0.003, mat.blued, 0, 0.06, 0.04);           // palanca de carga
  rbox(0.036, 0.04, 0.075, 0.005, mat.metal, 0, -0.043, -0.17);         // brocal del cargador
  profile([[0.034, 0], [0.028, -0.08], [0.012, -0.16], [-0.052, -0.15], [-0.044, -0.075], [-0.036, 0]], 0.027, mat.poly, 0, -0.06, -0.17); // cargador curvo
  for (let i = 0; i < 4; i++) box(0.029, 0.003, 0.05, mat.hole, 0, -0.09 - i * 0.018, -0.172 + i * 0.006);
  profile([[-0.022, 0], [0.018, 0], [0.052, -0.098], [0.014, -0.104]], 0.03, mat.poly, 0, -0.03, -0.02, 0.005); // empuñadura
  box(0.008, 0.005, 0.064, mat.metal, 0, -0.052, -0.078);               // guardamonte
  box(0.004, 0.022, 0.006, mat.steel, 0, -0.038, -0.072, -0.3);         // gatillo
  tube(0.014, 0.014, 0.14, mat.metal, 0, 0.022, 0.08);                  // tubo de culata
  rbox(0.042, 0.075, 0.12, 0.012, mat.poly, 0, 0.0, 0.18);              // culata
  // guardamanos con ranuras
  rbox(0.058, 0.058, 0.30, 0.012, mat.fde, 0, 0.034, -0.415);
  for (let r = 0; r < 2; r++) for (let i = 0; i < 5; i++) {
    const z = -0.31 - i * 0.05, y = 0.034 + (r ? -0.012 : 0.012);
    box(0.0015, 0.007, 0.03, mat.hole, 0.0292, y, z); box(0.0015, 0.007, 0.03, mat.hole, -0.0292, y, z);
  }
  rail(0.30, 0, 0.067, -0.415);
  tube(0.009, 0.009, 0.13, mat.blued, 0, 0.034, -0.63);                 // cañón
  tube(0.013, 0.012, 0.05, mat.blued, 0, 0.034, -0.715);                // apagallamas
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 4; box(0.003, 0.028, 0.03, mat.hole, 0, 0.034, -0.718, 0, 0, a); }
  rbox(0.026, 0.024, 0.012, 0.004, mat.blued, 0, 0.083, -0.04);         // alza abatida
  // mira de punto rojo en tubo
  rbox(0.03, 0.014, 0.05, 0.003, mat.blued, 0, 0.078, -0.15);
  tube(0.02, 0.02, 0.06, mat.blued, 0, 0.099, -0.15, true);
  tube(0.022, 0.022, 0.008, mat.blued, 0, 0.099, -0.18, true);
  tube(0.007, 0.007, 0.014, mat.blued, 0.024, 0.099, -0.15).rotation.set(0, 0, Math.PI / 2);
  tube(0.007, 0.007, 0.014, mat.blued, 0, 0.122, -0.15).rotation.set(0, 0, 0);
  add(new T.CircleGeometry(0.019, 24), mat.glass, 0, 0.099, -0.175);
  add(new T.SphereGeometry(0.0016, 8, 8), mat.red, 0, 0.099, -0.17);
  // mano izquierda en el guardamanos
  rbox(0.024, 0.045, 0.08, 0.011, mat.glove, -0.036, 0.022, -0.45, 0, 0, 0.15);
  [-0.425, -0.445, -0.465, -0.485].forEach(z => finger(-0.03, 0.0, z, 0.012, -0.004, 0.034, 0.02));
  limb(0.009, [-0.036, 0.045, -0.42], [-0.03, 0.062, -0.47]);
  rbox(0.02, 0.03, 0.05, 0.008, mat.pad, -0.049, 0.024, -0.45, 0, 0, 0.15);
  // mano derecha en la empuñadura
  rbox(0.04, 0.055, 0.045, 0.014, mat.glove, 0.004, -0.065, 0.02, -0.35);
  [-0.06, -0.077, -0.094].forEach(y => finger(0.022, y, 0.01, 0.018, y - 0.004, -0.004, y - 0.006));
  limb(0.008, [0.022, -0.045, -0.02], [0.023, -0.042, -0.062]);          // índice junto al gatillo
  limb(0.009, [-0.02, -0.03, 0.02], [-0.027, -0.012, -0.03]);            // pulgar
  return G;
}

/* ---------- pistola ---------- */
function buildPistol(){
  G = new T.Group();
  rbox(0.03, 0.032, 0.19, 0.004, mat.metal, 0, 0.026, -0.07);           // corredera
  for (let i = 0; i < 7; i++) { box(0.0312, 0.022, 0.0025, mat.hole, 0, 0.024, 0.012 - i * 0.006); }
  box(0.012, 0.0015, 0.034, mat.hole, 0.004, 0.0425, -0.06);            // ventana de expulsión
  tube(0.0055, 0.0055, 0.004, mat.hole, 0, 0.022, -0.166);              // boca del cañón
  rbox(0.028, 0.022, 0.165, 0.004, mat.poly, 0, 0.0, -0.075);           // armazón
  for (let i = 0; i < 4; i++) box(0.022, 0.003, 0.004, mat.poly, 0, -0.012, -0.12 - i * 0.01);
  profile([[-0.03, 0], [0.016, 0], [0.042, -0.112], [-0.004, -0.118]], 0.03, mat.poly, 0, -0.008, 0.0, 0.005); // empuñadura
  rbox(0.032, 0.008, 0.042, 0.003, mat.metal, 0, -0.127, 0.022, -0.22); // base del cargador
  box(0.007, 0.005, 0.042, mat.poly, 0, -0.03, -0.05);                 // guardamonte
  box(0.007, 0.024, 0.005, mat.poly, 0, -0.019, -0.072);
  box(0.004, 0.018, 0.005, mat.steel, 0, -0.018, -0.045, -0.25);         // gatillo
  // miras metálicas con puntos
  box(0.004, 0.008, 0.004, mat.blued, 0, 0.046, -0.155);
  add(new T.CircleGeometry(0.0012, 12), mat.white, 0, 0.0485, -0.1527).rotation.y = Math.PI;
  box(0.026, 0.004, 0.008, mat.blued, 0, 0.044, 0.01);
  box(0.006, 0.009, 0.008, mat.blued, -0.008, 0.0475, 0.01); box(0.006, 0.009, 0.008, mat.blued, 0.008, 0.0475, 0.01);
  // las dos manos en la empuñadura
  rbox(0.042, 0.06, 0.046, 0.015, mat.glove, 0.006, -0.055, 0.03, -0.25);
  rbox(0.036, 0.062, 0.05, 0.015, mat.glove, -0.02, -0.058, 0.005, -0.2, 0.25, 0);
  [-0.045, -0.063, -0.081].forEach(y => finger(-0.026, y, -0.03, 0.004, y - 0.006, 0.022, y - 0.004));
  limb(0.008, [0.022, -0.02, -0.03], [0.022, -0.016, -0.058]);            // índice
  limb(0.0095, [-0.022, -0.012, 0.0], [-0.022, -0.006, -0.06]);           // pulgares
  limb(0.0095, [-0.017, -0.02, 0.0], [-0.016, -0.016, -0.055]);
  return G;
}

/* ---------- francotirador ---------- */
function buildSniper(){
  G = new T.Group();
  rbox(0.042, 0.045, 0.24, 0.007, mat.metal, 0, 0.02, -0.13);           // cajón de mecanismos
  limb(0.005, [0.02, 0.03, -0.03], [0.05, 0.0, -0.02], mat.steel);       // manilla del cerrojo
  add(new T.SphereGeometry(0.01, 16, 12), mat.blued, 0.052, -0.002, -0.02);
  rbox(0.056, 0.052, 0.34, 0.012, mat.olive, 0, 0.0, -0.43);            // guardamanos del chasis
  for (let i = 0; i < 6; i++) { box(0.0015, 0.008, 0.03, mat.hole, 0.0285, 0.0, -0.3 - i * 0.045); box(0.0015, 0.008, 0.03, mat.hole, -0.0285, 0.0, -0.3 - i * 0.045); }
  tube(0.013, 0.014, 0.46, mat.blued, 0, 0.022, -0.83);                 // cañón pesado
  rbox(0.036, 0.028, 0.065, 0.005, mat.blued, 0, 0.022, -1.08);         // freno de boca
  for (let i = 0; i < 3; i++) { box(0.038, 0.012, 0.008, mat.hole, 0, 0.022, -1.06 - i * 0.017); }
  rbox(0.03, 0.05, 0.07, 0.004, mat.poly, 0, -0.035, -0.15);            // cargador
  profile([[-0.022, 0], [0.018, 0], [0.05, -0.1], [0.012, -0.106]], 0.032, mat.olive, 0, -0.02, -0.02, 0.006);
  box(0.008, 0.005, 0.06, mat.metal, 0, -0.045, -0.075);
  box(0.004, 0.02, 0.006, mat.steel, 0, -0.032, -0.07, -0.3);
  rbox(0.046, 0.06, 0.2, 0.012, mat.olive, 0, 0.0, 0.14);               // culata
  rbox(0.03, 0.02, 0.1, 0.008, mat.poly, 0, 0.04, 0.12);                // carrillera
  limb(0.004, [0.018, -0.03, -0.56], [0.018, -0.03, -0.38], mat.blued); // bípode plegado
  limb(0.004, [-0.018, -0.03, -0.56], [-0.018, -0.03, -0.38], mat.blued);
  // visor
  rbox(0.03, 0.03, 0.012, 0.004, mat.blued, 0, 0.065, -0.09); rbox(0.03, 0.03, 0.012, 0.004, mat.blued, 0, 0.065, -0.21);
  tube(0.013, 0.013, 0.2, mat.blued, 0, 0.085, -0.15);
  tube(0.024, 0.014, 0.07, mat.blued, 0, 0.085, -0.285);
  tube(0.014, 0.019, 0.06, mat.blued, 0, 0.085, -0.02);
  add(new T.CircleGeometry(0.022, 24), mat.lens, 0, 0.085, -0.3205).rotation.y = Math.PI;
  add(new T.CircleGeometry(0.017, 24), mat.lens, 0, 0.085, 0.0105);
  tube(0.009, 0.009, 0.02, mat.metal, 0, 0.106, -0.15).rotation.set(0, 0, 0);
  tube(0.009, 0.009, 0.02, mat.metal, 0.021, 0.085, -0.15).rotation.set(0, 0, Math.PI / 2);
  // manos
  rbox(0.024, 0.045, 0.08, 0.011, mat.glove, -0.034, -0.01, -0.45, 0, 0, 0.15);
  [-0.425, -0.445, -0.465, -0.485].forEach(z => finger(-0.028, -0.03, z, 0.012, -0.034, 0.032, -0.01));
  limb(0.009, [-0.034, 0.014, -0.42], [-0.028, 0.03, -0.47]);
  rbox(0.04, 0.055, 0.045, 0.014, mat.glove, 0.004, -0.06, 0.02, -0.35);
  [-0.055, -0.072, -0.089].forEach(y => finger(0.022, y, 0.01, 0.018, y - 0.004, -0.004, y - 0.006));
  limb(0.008, [0.022, -0.04, -0.02], [0.023, -0.037, -0.062]);
  return G;
}

/* ---------- entorno para reflejos del metal ---------- */
function makeEnv(){
  const s = new T.Scene();
  const g = new T.SphereGeometry(5, 32, 16), cols = [], c = new T.Color(), top = new T.Color(0xdfe6ee), mid = new T.Color(0x80868d), low = new T.Color(0x34302b);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 5; c.copy(y > 0 ? mid.clone().lerp(top, y) : mid.clone().lerp(low, -y)); cols.push(c.r, c.g, c.b); }
  g.setAttribute('color', new T.Float32BufferAttribute(cols, 3));
  s.add(new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide })));
  const panel = (w, h, x, y, z, k) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ side: T.DoubleSide })); m.material.color.setScalar(k); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
  panel(4, 2, 0, 4.5, 0, 3); panel(2, 3, 4.5, 1, -1, 1.6); panel(2, 3, -4.5, 0.5, 2, 0.9);
  const pm = new T.PMREMGenerator(renderer), tex = pm.fromScene(s, 0.03).texture; pm.dispose(); return tex;
}

function size(){
  const w = innerWidth, h = innerHeight;
  port = w < h;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.fov = port ? 62 : 50; camera.updateProjectionMatrix();
  rig.scale.setScalar(port ? 0.8 : 1);
}

const lerp = (a, b, t) => a + (b - a) * t;
function frame(t){
  requestAnimationFrame(frame);
  if (!renderer || document.hidden) return;
  const dt = Math.min(0.05, (t - last) / 1000 || 0.016); last = t;
  // cambio de arma: baja, cambia el modelo y sube
  let sw = 0;
  if (swapStart >= 0) {
    const p = (t - swapStart) / 450;
    if (p >= 0.5 && cur !== want) { models[cur].visible = false; cur = want; models[cur].visible = true; }
    if (p >= 1) swapStart = -1; else sw = Math.sin(Math.min(p, 1) * Math.PI);
  }
  const P = POSE[cur];
  adsT = lerp(adsT, ads ? 1 : 0, 1 - Math.pow(cur === 'sniper' ? 0.002 : 0.0005, dt));
  recoilV += (-recoil * 180 - recoilV * 22) * dt; recoil += recoilV * dt;
  const br = 1 - adsT * 0.85;
  const sx = Math.sin(t / 900) * 0.004 * br, sy = Math.sin(t / 450) * 0.003 * br;
  let rl = 0;
  if (t < reloadUntil) rl = Math.sin((1 - (reloadUntil - t) / reloadMs) * Math.PI);
  const hx = P.hip[0] * (port ? 0.55 : 1), hy = P.hip[1] * (port ? 0.88 : 1);
  rig.position.set(lerp(hx, P.aim[0], adsT) + sx, lerp(hy, P.aim[1], adsT) + sy - rl * 0.08 - sw * 0.3, lerp(P.hip[2], P.aim[2], adsT) + recoil * 0.6);
  rig.rotation.set(recoil * (cur === 'pistol' ? 4 : 2.2) - rl * 0.5 - sw * 0.6, lerp(0.05, 0, adsT), rl * 0.6);
  rig.visible = !(cur === 'sniper' && adsT > 0.8);
  const on = t < flashUntil;
  flash.visible = on; flash.position.z = P.flashZ; flash.position.y = cur === 'rifle' ? 0.034 : 0.022;
  flash.material.rotation = Math.random() * 6.28; flashLight.position.copy(flash.position); flashLight.intensity = on ? 4 : 0;
  expo = lerp(expo, expoTarget, 1 - Math.pow(0.1, dt)); renderer.toneMappingExposure = expo;
  renderer.render(scene, camera);
}

window.Gun3D = {
  ok: false,
  init(canvas){
    try {
      renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      scene = new T.Scene();
      scene.environment = makeEnv();
      camera = new T.PerspectiveCamera(60, 1, 0.01, 10);
      hemi = new T.HemisphereLight(0xffffff, 0x40382e, 0.9); scene.add(hemi);
      sun = new T.DirectionalLight(0xfff4e6, 1.8); sun.position.set(0.5, 1, 0.3); scene.add(sun);
      rig = new T.Group(); scene.add(rig);
      models.rifle = buildRifle(); models.pistol = buildPistol(); models.sniper = buildSniper();
      for (const k in models) { models[k].visible = k === cur; rig.add(models[k]); }
      // fogonazo
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(255,255,240,1)'); gr.addColorStop(0.2, 'rgba(255,225,130,.95)');
      gr.addColorStop(0.5, 'rgba(255,130,30,.45)'); gr.addColorStop(1, 'rgba(255,80,0,0)');
      x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 6; i++) { x.save(); x.translate(64, 64); x.rotate(i * Math.PI / 3); x.fillStyle = 'rgba(255,200,90,.55)'; x.beginPath(); x.moveTo(0, -4); x.lineTo(60, 0); x.lineTo(0, 4); x.fill(); x.restore(); }
      flash = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(c), blending: T.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
      flash.scale.set(0.28, 0.28, 1); flash.visible = false; rig.add(flash);
      flashLight = new T.PointLight(0xffb060, 0, 1.5); rig.add(flashLight);
      size(); addEventListener('resize', size);
      requestAnimationFrame(frame);
      this.ok = true;
    } catch (e) { this.ok = false; }
    return this.ok;
  },
  setWeapon(id){ if (!models[id] || id === want) return; want = id; swapStart = performance.now(); },
  fire(){ const k = POSE[cur].kick * (ads ? 0.6 : 1); recoil = Math.min(recoil + k, 0.12); recoilV = 0; flashUntil = performance.now() + 50; },
  reload(ms){ reloadMs = ms; reloadUntil = performance.now() + ms; },
  setAds(on){ ads = !!on; },
  setQuality(q){ if (renderer && q === 'low') { renderer.setPixelRatio(1); size(); } },
  /* luz media de la cámara (0..1) para que el arma se integre con la escena real */
  setLight(lum, r, g, b){
    expoTarget = 0.55 + Math.min(1, Math.max(0, lum)) * 0.9;
    if (hemi) hemi.color.setRGB(0.7 + r * 0.3, 0.7 + g * 0.3, 0.7 + b * 0.3);
  }
};
}
