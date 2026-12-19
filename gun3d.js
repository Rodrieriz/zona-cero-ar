"use strict";
/* Arma en 3D en primera persona (rifle con mira de punto rojo), hecha con Three.js.
   Expone window.Gun3D = { init, fire, reload, setAds, flashOK } */
{
const T = window.THREE;
let renderer, scene, camera, rig, gun, flash, flashLight, dot, mag;
let ads = false, adsT = 0, recoil = 0, recoilV = 0, reloadUntil = 0, reloadMs = 1, flashUntil = 0, last = 0;

const HIP = { x: 0.16, y: -0.2, z: -0.42, yaw: 0.05 };
const AIM = { x: 0, y: -0.088, z: -0.4, yaw: 0 };   // y = altura del punto rojo: queda en el centro

const mat = {
  metal:  new T.MeshStandardMaterial({ color: 0x2a2e35, metalness: 0.55, roughness: 0.42 }),
  dark:   new T.MeshStandardMaterial({ color: 0x15171b, metalness: 0.3, roughness: 0.7 }),
  tan:    new T.MeshStandardMaterial({ color: 0x7d6e53, metalness: 0.1, roughness: 0.8 }),
  glove:  new T.MeshStandardMaterial({ color: 0x23251f, metalness: 0.0, roughness: 0.9 }),
  sleeve: new T.MeshStandardMaterial({ color: 0x4a4f3a, metalness: 0.0, roughness: 0.95 }),
  glass:  new T.MeshStandardMaterial({ color: 0x9fd8ff, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.18 }),
  red:    new T.MeshBasicMaterial({ color: 0xff2030 })
};

function box(w, h, d, m, x, y, z, parent){
  const o = new T.Mesh(new T.BoxGeometry(w, h, d), m);
  o.position.set(x, y, z); (parent || gun).add(o); return o;
}
function cyl(r1, r2, len, m, x, y, z, parent){
  const o = new T.Mesh(new T.CylinderGeometry(r1, r2, len, 16), m);
  o.rotation.x = Math.PI / 2; o.position.set(x, y, z); (parent || gun).add(o); return o;
}
function limb(r, len, m, from, to, parent){
  const a = new T.Vector3(...from), b = new T.Vector3(...to);
  const o = new T.Mesh(new T.CapsuleGeometry(r, len, 6, 12), m);
  o.position.copy(a.clone().add(b).multiplyScalar(0.5));
  o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  (parent || gun).add(o); return o;
}

function buildGun(){
  gun = new T.Group();
  // cajón y raíl superior
  box(0.05, 0.07, 0.30, mat.metal, 0, 0, -0.20);
  box(0.03, 0.012, 0.30, mat.dark, 0, 0.041, -0.21);
  for (let i = 0; i < 12; i++) box(0.034, 0.006, 0.008, mat.dark, 0, 0.049, -0.07 - i * 0.022);
  box(0.052, 0.02, 0.08, mat.dark, 0, -0.03, -0.12);            // ventana de expulsión
  // guardamanos con raíles laterales
  box(0.058, 0.062, 0.26, mat.tan, 0, 0.002, -0.48);
  for (let i = 0; i < 9; i++) {
    box(0.064, 0.008, 0.012, mat.dark, 0, 0.018, -0.37 - i * 0.026);
    box(0.064, 0.008, 0.012, mat.dark, 0, -0.016, -0.37 - i * 0.026);
  }
  box(0.03, 0.012, 0.26, mat.dark, 0, 0.039, -0.48);
  // cañón y bocacha
  cyl(0.011, 0.011, 0.16, mat.metal, 0, 0.006, -0.69);
  cyl(0.018, 0.018, 0.06, mat.dark, 0, 0.006, -0.79);
  for (let i = 0; i < 3; i++) box(0.04, 0.004, 0.008, mat.metal, 0, 0.022, -0.77 - i * 0.016);
  // cargador, empuñadura y culata
  mag = box(0.032, 0.16, 0.07, mat.dark, 0, -0.11, -0.25); mag.rotation.x = 0.22;
  const grip = box(0.034, 0.11, 0.045, mat.dark, 0, -0.085, -0.05); grip.rotation.x = -0.35;
  box(0.04, 0.075, 0.22, mat.dark, 0, -0.01, 0.12);
  box(0.02, 0.03, 0.05, mat.metal, 0, -0.045, -0.14);            // guardamonte
  // mira de punto rojo
  box(0.036, 0.018, 0.06, mat.dark, 0, 0.056, -0.2);
  box(0.006, 0.05, 0.014, mat.dark, -0.024, 0.088, -0.2);
  box(0.006, 0.05, 0.014, mat.dark, 0.024, 0.088, -0.2);
  box(0.054, 0.008, 0.014, mat.dark, 0, 0.114, -0.2);
  const g = new T.Mesh(new T.PlaneGeometry(0.042, 0.044), mat.glass); g.position.set(0, 0.088, -0.2); gun.add(g);
  dot = new T.Mesh(new T.CircleGeometry(0.0022, 16), mat.red); dot.position.set(0, 0.088, -0.199); gun.add(dot);
  // manos con guantes
  limb(0.024, 0.05, mat.glove, [-0.03, -0.035, -0.5], [0.03, -0.035, -0.5]);     // mano izquierda bajo el guardamanos
  limb(0.012, 0.035, mat.glove, [-0.03, -0.01, -0.52], [-0.03, 0.03, -0.46]);   // pulgar izquierdo
  limb(0.026, 0.04, mat.glove, [0, -0.06, -0.06], [0.0, -0.11, -0.03]);         // mano derecha en la empuñadura
  // fogonazo
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,240,1)'); gr.addColorStop(0.25, 'rgba(255,220,120,.9)');
  gr.addColorStop(0.55, 'rgba(255,120,30,.45)'); gr.addColorStop(1, 'rgba(255,80,0,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  flash = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(c), blending: T.AdditiveBlending, depthWrite: false, transparent: true }));
  flash.scale.set(0.3, 0.3, 1); flash.position.set(0, 0.006, -0.84); flash.visible = false; gun.add(flash);
  flashLight = new T.PointLight(0xffb060, 0, 1.2); flashLight.position.set(0, 0.02, -0.8); gun.add(flashLight);
  return gun;
}

function size(){
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // en vertical el campo de visión horizontal es estrecho: se abre para que el arma no ocupe media pantalla
  camera.fov = w < h ? 62 : 50;
  camera.updateProjectionMatrix();
  const port = w < h;
  HIP.x = port ? 0.085 : 0.16; HIP.y = port ? -0.17 : -0.2;
  rig.scale.setScalar(port ? 0.8 : 1);
}

const lerp = (a, b, t) => a + (b - a) * t;
function frame(t){
  requestAnimationFrame(frame);
  if (!renderer || document.hidden) return;
  const dt = Math.min(0.05, (t - last) / 1000 || 0.016); last = t;
  adsT = lerp(adsT, ads ? 1 : 0, 1 - Math.pow(0.0005, dt));
  // retroceso como un muelle
  recoilV += (-recoil * 180 - recoilV * 22) * dt; recoil += recoilV * dt;
  const breathe = (1 - adsT * 0.85);
  const sx = Math.sin(t / 900) * 0.004 * breathe, sy = Math.sin(t / 450) * 0.003 * breathe;
  let rl = 0;
  if (t < reloadUntil) { const p = 1 - (reloadUntil - t) / reloadMs; rl = Math.sin(p * Math.PI); }
  rig.position.set(lerp(HIP.x, AIM.x, adsT) + sx, lerp(HIP.y, AIM.y, adsT) + sy - rl * 0.08, lerp(HIP.z, AIM.z, adsT) + recoil * 0.6);
  rig.rotation.set(recoil * 2.2 - rl * 0.5, lerp(HIP.yaw, AIM.yaw, adsT), rl * 0.6);
  mag.position.y = -0.11 - Math.max(0, rl - 0.4) * 0.25;
  const on = t < flashUntil;
  flash.visible = on; flash.material.rotation = Math.random() * 6.28; flashLight.intensity = on ? 3 : 0;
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
      scene = new T.Scene();
      camera = new T.PerspectiveCamera(60, 1, 0.01, 10);
      scene.add(new T.HemisphereLight(0xdfe8ff, 0x3a3328, 1.6));
      const sun = new T.DirectionalLight(0xffffff, 2.2); sun.position.set(0.6, 1, 0.4); scene.add(sun);
      const rim = new T.DirectionalLight(0x9ccaff, 0.8); rim.position.set(-1, 0.3, -1); scene.add(rim);
      rig = new T.Group(); rig.add(buildGun()); scene.add(rig);
      size(); addEventListener('resize', size);
      requestAnimationFrame(frame);
      this.ok = true;
    } catch (e) { this.ok = false; }
    return this.ok;
  },
  fire(){ recoil = Math.min(recoil + (ads ? 0.03 : 0.05), 0.09); recoilV = 0; flashUntil = performance.now() + 55; },
  reload(ms){ reloadMs = ms; reloadUntil = performance.now() + ms; },
  setAds(on){ ads = !!on; },
  get aiming(){ return ads; }
};
}
