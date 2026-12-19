"use strict";
/* Identificación de jugadores por la ropa.
   Una "huella" son dos histogramas de color (torso y piernas) de la persona detectada.
   No se guarda ni se envía ninguna imagen: solo 32 números por jugador. */
{
const CW = 24, CH = 48, BINS = 16;          // 12 tonos de color + 4 niveles de gris por zona
const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH;
const cx = cv.getContext('2d', { willReadFrequently: true });
const ZONES = [ { y0: 0.2, y1: 0.52, x0: 0.25, x1: 0.75 },   // torso
                { y0: 0.56, y1: 0.88, x0: 0.3, x1: 0.7 } ];  // piernas

function signature(video, bbox){
  const [bx, by, bw, bh] = bbox;
  if (!(bw > 4 && bh > 4)) return null;
  cx.drawImage(video, bx, by, bw, bh, 0, 0, CW, CH);
  const d = cx.getImageData(0, 0, CW, CH).data, out = new Float32Array(BINS * 2);
  ZONES.forEach((z, zi) => {
    const o = zi * BINS; let n = 0;
    for (let y = Math.floor(z.y0 * CH); y < Math.ceil(z.y1 * CH); y++)
      for (let x = Math.floor(z.x0 * CW); x < Math.ceil(z.x1 * CW); x++) {
        const i = (y * CW + x) * 4, r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), c = mx - mn, s = mx ? c / mx : 0;
        if (s > 0.28 && mx > 0.18) {
          let h = mx === r ? ((g - b) / c) % 6 : mx === g ? (b - r) / c + 2 : (r - g) / c + 4;
          h = (h * 60 + 360) % 360;
          out[o + Math.floor(h / 30) % 12] += 1;
        } else out[o + 12 + Math.min(3, Math.floor(mx * 4))] += 1;
        n++;
      }
    if (n) for (let k = 0; k < BINS; k++) out[o + k] /= n;
  });
  return out;
}
function average(list){
  const ok = list.filter(Boolean); if (!ok.length) return null;
  const out = new Float32Array(BINS * 2);
  ok.forEach(s => s.forEach((v, i) => out[i] += v / ok.length));
  return out;
}
/* parecido entre 0 y 1 (coeficiente de Bhattacharyya), el torso pesa más */
function similarity(a, b){
  if (!a || !b) return 0;
  let t = 0, l = 0;
  for (let k = 0; k < BINS; k++) { t += Math.sqrt(a[k] * b[k]); l += Math.sqrt(a[BINS + k] * b[BINS + k]); }
  return 0.62 * t + 0.38 * l;
}
function encode(sig){
  let s = ''; for (const v of sig) s += String.fromCharCode(Math.max(0, Math.min(255, Math.round(v * 255))));
  return btoa(s);
}
function decode(str){
  if (typeof str !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(str)) return null;
  let raw; try { raw = atob(str); } catch (e) { return null; }
  if (raw.length !== BINS * 2) return null;
  const out = new Float32Array(BINS * 2);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i) / 255;
  for (let z = 0; z < 2; z++) {           // renormaliza cada zona
    let sum = 0; for (let k = 0; k < BINS; k++) sum += out[z * BINS + k];
    if (sum > 0) for (let k = 0; k < BINS; k++) out[z * BINS + k] /= sum;
  }
  return out;
}
window.Ident = { signature, average, similarity, encode, decode };
}
