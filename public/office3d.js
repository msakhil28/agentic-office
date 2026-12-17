// 3D office: an architectural Three.js headquarters (Executive Suite, Glass Boardroom, Studio Pods, Artisanal Café & Lounge).
// Uses globals from index.html: TEAM_COLOR, SPR, PALS, avatarLook, go, render, office3dFailed.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const WALL_H = 2.75, SEAT_W = 2.18, POD_D = 2.95, BOSS_W = 7.4, LOUNGE_W = 10.8, WALK = 2.25;
const reducedMedia = matchMedia('(prefers-reduced-motion:reduce)');
let reduced = reducedMedia.matches;
reducedMedia.addEventListener?.('change', (e) => { reduced = e.matches; syncMotionBtn(); });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mix = (a, b, t) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();

// ---------- resource management (zero leaks across dynamic roster rebuilds) ----------
const PERSIST_GEOS = new Set();
const PGEO = (g) => { PERSIST_GEOS.add(g); return g; };
let buildGeos = [], buildMats = [], buildTexs = [];
const BGEO = (g) => { buildGeos.push(g); return g; };
const BMAT = (m) => { buildMats.push(m); return m; };
const BTEX = (t) => { buildTexs.push(t); return t; };

const BOX = PGEO(new THREE.BoxGeometry(1, 1, 1));
const mats = new Map();
function M(color, o = {}) {
  const key = color + JSON.stringify(o);
  if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.04, ...o }));
  return mats.get(key);
}

function box(parent, w, h, d, m, x, y, z, shadow = true) {
  const mesh = new THREE.Mesh(BOX, typeof m === 'string' ? M(m) : m);
  mesh.scale.set(w, h, d);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

const rboxCache = new Map();
function rboxGeo(w, h, d, seg = 2, r = 0.04, persist = false) {
  if (persist) {
    const key = `${w}|${h}|${d}|${seg}|${r}`;
    if (!rboxCache.has(key)) rboxCache.set(key, PGEO(new RoundedBoxGeometry(w, h, d, seg, r)));
    return rboxCache.get(key);
  }
  return BGEO(new RoundedBoxGeometry(w, h, d, seg, r));
}

function rbox(parent, w, h, d, r, m, x, y, z, { seg = 2, persist = false, shadow = true } = {}) {
  const mesh = new THREE.Mesh(rboxGeo(w, h, d, seg, r, persist), typeof m === 'string' ? M(m) : m);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

const cylCache = new Map();
function cyl(parent, rt, rb, h, m, x, y, z, seg = 18, persist = true) {
  const key = `${rt}|${rb}|${h}|${seg}`;
  let geo;
  if (persist) {
    if (!cylCache.has(key)) cylCache.set(key, PGEO(new THREE.CylinderGeometry(rt, rb, h, seg)));
    geo = cylCache.get(key);
  } else {
    geo = BGEO(new THREE.CylinderGeometry(rt, rb, h, seg));
  }
  const mesh = new THREE.Mesh(geo, typeof m === 'string' ? M(m) : m);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function plane(parent, w, d, m, x, z, y = 0.01) {
  const mesh = new THREE.Mesh(BGEO(new THREE.PlaneGeometry(w, d)), typeof m === 'string' ? M(m) : m);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function canvasTex(w, h, draw, { repeat, smooth = true, persist = false } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (!smooth) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestMipmapLinearFilter; }
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  t.anisotropy = 4;
  return persist ? t : BTEX(t);
}

const texMat = (t, o = {}, persist = false) => {
  const mat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.75, ...o });
  return persist ? mat : BMAT(mat);
};

// ---------- persistent procedural architectural textures ----------
const CONTACT_SHADOW_TEX = canvasTex(64, 64, (g) => {
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  gr.addColorStop(0, 'rgba(12, 14, 22, 0.36)');
  gr.addColorStop(0.6, 'rgba(12, 14, 22, 0.14)');
  gr.addColorStop(1, 'rgba(12, 14, 22, 0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
}, { persist: true });
const CONTACT_SHADOW_MAT = new THREE.MeshBasicMaterial({ map: CONTACT_SHADOW_TEX, transparent: true, depthWrite: false });
const CONTACT_SHADOW_GEO = PGEO(new THREE.PlaneGeometry(0.68, 0.68));

const SLAT_TEX = canvasTex(256, 128, (g) => {
  g.fillStyle = '#1d1916';
  g.fillRect(0, 0, 256, 128);
  const tones = ['#b68454', '#c2905e', '#aa7849', '#bc8a58'];
  for (let i = 0; i < 16; i++) {
    const x = i * 16 + 3;
    g.fillStyle = tones[i % 4];
    g.fillRect(x, 0, 10, 128);
    g.fillStyle = 'rgba(255,235,210,0.14)';
    g.fillRect(x, 0, 2, 128);
    g.fillStyle = 'rgba(30,18,10,0.28)';
    g.fillRect(x + 8, 0, 2, 128);
  }
}, { repeat: [2, 1], persist: true });
const SLAT_MAT = texMat(SLAT_TEX, { roughness: 0.52, metalness: 0.04 }, true);

const FLUTED_OAK_TEX = canvasTex(256, 128, (g) => {
  for (let i = 0; i < 32; i++) {
    const x = i * 8;
    const gr = g.createLinearGradient(x, 0, x + 8, 0);
    gr.addColorStop(0, '#78502e');
    gr.addColorStop(0.38, '#b58354');
    gr.addColorStop(0.75, '#9b6b3e');
    gr.addColorStop(1, '#664225');
    g.fillStyle = gr;
    g.fillRect(x, 0, 8, 128);
  }
}, { repeat: [2, 1], persist: true });
const FLUTED_OAK_MAT = texMat(FLUTED_OAK_TEX, { roughness: 0.46, metalness: 0.05 }, true);

const MARBLE_TEX = canvasTex(256, 256, (g) => {
  g.fillStyle = '#f4f1eb';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(148, 142, 134, 0.22)';
  g.lineWidth = 1.6;
  for (let i = 0; i < 9; i++) {
    g.beginPath();
    let y = (i * 31) % 256;
    g.moveTo(0, y);
    g.bezierCurveTo(75, y + ((i % 3) - 1) * 26, 175, y - ((i % 2) ? 22 : -18), 256, y + 14);
    g.stroke();
  }
  g.strokeStyle = 'rgba(196, 164, 112, 0.12)';
  g.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    g.beginPath();
    g.moveTo(0, 40 + i * 55);
    g.bezierCurveTo(90, 20 + i * 55, 160, 75 + i * 55, 256, 48 + i * 55);
    g.stroke();
  }
}, { persist: true });
const MARBLE_MAT = texMat(MARBLE_TEX, { roughness: 0.22, metalness: 0.06 }, true);

const CODE_SCREEN_TEX = canvasTex(256, 144, (g) => {
  g.fillStyle = '#0f131d';
  g.fillRect(0, 0, 256, 144);
  g.fillStyle = '#161c2a';
  g.fillRect(0, 0, 46, 144);
  g.fillRect(46, 0, 210, 16);
  ['#ff5f56', '#ffbd2e', '#27c93f'].forEach((c, i) => {
    g.fillStyle = c; g.beginPath(); g.arc(10 + i * 9, 8, 2.5, 0, 7); g.fill();
  });
  const cols = ['#56b6c2', '#c678dd', '#98c379', '#61afef', '#e5c07b', '#7f8ea3'];
  for (let i = 0; i < 11; i++) {
    g.fillStyle = 'rgba(130,148,176,0.22)';
    g.fillRect(8, 24 + i * 10, 26 + (i % 3) * 4, 3);
    const indent = 56 + ((i === 2 || i === 3 || i === 6 || i === 7) ? 14 : (i === 4 ? 26 : 0));
    g.fillStyle = cols[i % cols.length];
    g.fillRect(indent, 24 + i * 10, 28 + ((i * 19) % 52), 4);
    if (i % 2 === 0) {
      g.fillStyle = cols[(i + 2) % cols.length];
      g.fillRect(indent + 36 + ((i * 19) % 52), 24 + i * 10, 22 + ((i * 13) % 36), 4);
    }
  }
  // Right split terminal / graph card
  g.fillStyle = '#141a28';
  g.fillRect(182, 22, 66, 114);
  g.fillStyle = '#3ee08f';
  for (let b = 0; b < 6; b++) {
    const bh = 14 + ((b * 11) % 32);
    g.fillRect(190 + b * 9, 82 - bh, 6, bh);
  }
}, { persist: true });

const BACKDROP_FLOOR_TEX = canvasTex(512, 512, (g) => {
  const gr = g.createRadialGradient(256, 256, 30, 256, 256, 256);
  gr.addColorStop(0, '#ffffff');
  gr.addColorStop(0.55, '#f2f0ec');
  gr.addColorStop(1, '#d8d5ce');
  g.fillStyle = gr;
  g.fillRect(0, 0, 512, 512);
}, { persist: true });

// ---------- architectural furniture & biophilic landscaping ----------
const LEAF_GEO = PGEO(new THREE.SphereGeometry(0.16, 12, 10));
const MONSTERA_GEO = PGEO(new THREE.CylinderGeometry(0.17, 0.14, 0.016, 12));
const SNAKE_GEO = PGEO(new THREE.ConeGeometry(0.042, 0.52, 5));

function plantFiddle(parent, x, z, s = 1, potColor = '#ebe6dc') {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.scale.setScalar(s);
  parent.add(g);
  // Ribbed tapered architectural ceramic planter
  cyl(g, 0.24, 0.17, 0.44, M(potColor, { roughness: 0.55 }), 0, 0, 0);
  cyl(g, 0.248, 0.248, 0.035, M(mix(potColor, '#000000', 0.08), { roughness: 0.5 }), 0, 0.41, 0);
  cyl(g, 0.22, 0.22, 0.025, M('#34261c', { roughness: 0.95 }), 0, 0.42, 0);
  // Branching woody stems
  const woodM = M('#6e4f35', { roughness: 0.82 });
  const trunk = cyl(g, 0.026, 0.038, 0.72, woodM, 0, 0.42, 0, 10);
  trunk.rotation.z = 0.04;
  const b1 = cyl(g, 0.018, 0.024, 0.38, woodM, 0.07, 0.78, 0.03, 8); b1.rotation.z = -0.35;
  const b2 = cyl(g, 0.018, 0.024, 0.36, woodM, -0.06, 0.72, -0.03, 8); b2.rotation.z = 0.38;
  // Sculpted broad fiddle-leaf clusters
  const lDark = M('#2d5e3a', { roughness: 0.52 }), lMid = M('#3f7a4d', { roughness: 0.48 }), lBright = M('#589665', { roughness: 0.48 });
  [
    [0, 1.24, 0, 1.15, 0.52, 0.95, 0.1, 0, lBright],
    [0.19, 1.08, 0.08, 1.0, 0.45, 0.85, -0.2, 0.3, lMid],
    [-0.18, 1.02, -0.06, 1.05, 0.45, 0.88, 0.22, -0.28, lMid],
    [0.1, 0.9, -0.14, 0.9, 0.42, 0.8, 0.25, 0.18, lDark],
    [-0.11, 0.88, 0.14, 0.92, 0.42, 0.8, -0.24, -0.2, lDark],
    [0.03, 1.38, -0.02, 0.78, 0.42, 0.72, 0.05, 0.12, lBright],
  ].forEach(([lx, ly, lz, sx, sy, sz, rx, rz, mat]) => {
    const leaf = new THREE.Mesh(LEAF_GEO, mat);
    leaf.position.set(lx, ly, lz);
    leaf.scale.set(sx, sy, sz);
    leaf.rotation.set(rx, lx * 2, rz);
    leaf.castShadow = true;
    g.add(leaf);
  });
  return g;
}

function plantMonstera(parent, x, z, s = 1) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.scale.setScalar(s);
  parent.add(g);
  cyl(g, 0.23, 0.19, 0.34, M('#262a34', { roughness: 0.48, metalness: 0.15 }), 0, 0, 0);
  cyl(g, 0.21, 0.21, 0.02, M('#36291e', { roughness: 0.95 }), 0, 0.33, 0);
  const stemM = M('#356640', { roughness: 0.6 });
  const leafM1 = M('#2e693c', { roughness: 0.42 }), leafM2 = M('#458552', { roughness: 0.44 });
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2 + 0.3;
    const rad = 0.14 + (i % 2) * 0.07;
    const h = 0.56 + (i % 3) * 0.13;
    const st = cyl(g, 0.012, 0.016, h - 0.28, stemM, Math.cos(ang) * rad * 0.45, 0.33, Math.sin(ang) * rad * 0.45, 6);
    st.rotation.z = -Math.cos(ang) * 0.32;
    st.rotation.x = Math.sin(ang) * 0.32;
    const blade = new THREE.Mesh(MONSTERA_GEO, i % 2 ? leafM1 : leafM2);
    blade.position.set(Math.cos(ang) * rad, h, Math.sin(ang) * rad);
    blade.scale.set(1.15, 1, 0.85);
    blade.rotation.set(Math.sin(ang) * 0.42, -ang, -Math.cos(ang) * 0.42);
    blade.castShadow = true;
    g.add(blade);
  }
  return g;
}

function planterTrough(parent, x, z, len = 2.0, alongX = false) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  if (alongX) g.rotation.y = Math.PI / 2;
  parent.add(g);
  rbox(g, 0.42, 0.38, len, 0.03, M('#222630', { roughness: 0.42, metalness: 0.35 }), 0, 0, 0, { persist: false });
  box(g, 0.34, 0.03, len - 0.08, M('#dfd9ce', { roughness: 0.85 }), 0, 0.36, 0, false); // white river pebbles
  const m1 = M('#356841', { roughness: 0.45 }), m2 = M('#548c5c', { roughness: 0.45 });
  const count = Math.max(4, Math.floor(len * 4.5));
  for (let i = 0; i < count; i++) {
    const tz = -len / 2 + 0.16 + (i / (count - 1)) * (len - 0.32);
    const tx = ((i % 3) - 1) * 0.07;
    const blade = new THREE.Mesh(SNAKE_GEO, i % 2 ? m1 : m2);
    const sc = 0.82 + ((i * 7) % 5) * 0.1;
    blade.scale.set(1.1, sc, 0.45);
    blade.position.set(tx, 0.37 + 0.24 * sc, tz);
    blade.rotation.y = (i * 0.7) % 1.2 - 0.6;
    blade.rotation.z = tx * 0.5;
    blade.castShadow = true;
    g.add(blade);
  }
  return g;
}

// Sculpted ergonomic office & executive chairs
function chair(parent, x, z, rot, { seat = '#303440', back = '#252833', base = '#1b1e26', tall = false, brass = false } = {}) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rot;
  parent.add(g);
  const baseMat = brass ? M('#b89456', { roughness: 0.28, metalness: 0.82 }) : M(base, { roughness: 0.38, metalness: 0.45 });
  // 5-star caster base
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = box(g, 0.036, 0.026, 0.25, baseMat, Math.sin(a) * 0.12, 0.035, Math.cos(a) * 0.12);
    leg.rotation.y = a;
    cyl(g, 0.022, 0.022, 0.035, M('#15171e', { roughness: 0.5 }), Math.sin(a) * 0.23, 0, Math.cos(a) * 0.23, 8);
  }
  cyl(g, 0.026, 0.03, 0.36, M('#2b2f3a', { roughness: 0.3, metalness: 0.7 }), 0, 0.05, 0, 10);
  // Contoured rounded seat cushion
  rbox(g, 0.50, 0.075, 0.48, 0.03, M(seat, { roughness: 0.62 }), 0, 0.41, 0.01, { persist: true });
  // Spine post & sculpted backrest
  box(g, 0.05, 0.24, 0.04, baseMat, 0, 0.43, -0.22);
  const bh = tall ? 0.68 : 0.46;
  rbox(g, 0.47, bh, 0.065, 0.028, M(back, { roughness: tall ? 0.46 : 0.68 }), 0, 0.54, -0.22, { persist: true });
  if (tall) {
    rbox(g, 0.34, 0.13, 0.07, 0.03, M(seat, { roughness: 0.45 }), 0, 1.21, -0.21, { persist: true }); // headrest
  }
  // Slim T-armrests
  [-0.26, 0.26].forEach((ax) => {
    box(g, 0.028, 0.18, 0.035, baseMat, ax, 0.44, -0.04);
    rbox(g, 0.06, 0.025, 0.23, 0.01, M('#1f222b', { roughness: 0.45 }), ax, 0.61, -0.02, { persist: true });
  });
  return g;
}

function bistroChair(parent, x, z, rot, cushion = '#3b4252') {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rot;
  parent.add(g);
  const legM = M('#222630', { roughness: 0.38, metalness: 0.5 });
  [[-0.17, -0.16], [0.17, -0.16], [-0.17, 0.16], [0.17, 0.16]].forEach(([lx, lz]) => {
    cyl(g, 0.015, 0.012, 0.42, legM, lx, 0, lz, 8);
  });
  cyl(g, 0.22, 0.21, 0.055, M(cushion, { roughness: 0.65 }), 0, 0.42, 0, 18);
  rbox(g, 0.42, 0.24, 0.05, 0.022, M('#9c6f44', { roughness: 0.48 }), 0, 0.56, -0.18, { persist: true });
  box(g, 0.03, 0.16, 0.03, legM, -0.15, 0.44, -0.17);
  box(g, 0.03, 0.16, 0.03, legM, 0.15, 0.44, -0.17);
  return g;
}

// Modern sit-stand workstation with cantilevered matte-black T-legs, oak top, acoustic spine & status LED
function workstationDesk(parent, x, z, w, teamColor, boss = false) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  parent.add(g);

  if (boss) {
    // Grand Executive Walnut & Brushed Brass Desk
    const walnut = M('#593a22', { roughness: 0.34, metalness: 0.06 });
    const matteBlk = M('#1b1e26', { roughness: 0.42, metalness: 0.35 });
    const brass = M('#c6a15b', { roughness: 0.26, metalness: 0.85 });
    rbox(g, w, 0.068, 0.94, 0.03, walnut, 0, 0.71, 0);
    // Sculpted architectural pedestals & recessed modesty panel with brass inlay
    rbox(g, 0.44, 0.71, 0.78, 0.03, matteBlk, -w / 2 + 0.32, 0, 0);
    rbox(g, 0.44, 0.71, 0.78, 0.03, matteBlk, w / 2 - 0.32, 0, 0);
    box(g, w - 0.95, 0.48, 0.05, walnut, 0, 0.18, 0.30);
    box(g, w - 0.92, 0.018, 0.056, brass, 0, 0.52, 0.30, false);
    box(g, 0.45, 0.02, 0.79, brass, -w / 2 + 0.32, 0.02, 0, false);
    box(g, 0.45, 0.02, 0.79, brass, w / 2 - 0.32, 0.02, 0, false);
    // Dark saddle leather desk pad
    box(g, 0.96, 0.008, 0.46, M('#1c1d24', { roughness: 0.55 }), 0, 0.778, -0.10, false);
    // Designer brushed-brass mushroom desk lamp
    cyl(g, 0.065, 0.075, 0.02, brass, w / 2 - 0.34, 0.778, 0.22, 16);
    cyl(g, 0.016, 0.02, 0.24, brass, w / 2 - 0.34, 0.795, 0.22, 12);
    const shade = new THREE.Mesh(
      PGEO(new THREE.SphereGeometry(0.13, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.52)),
      BMAT(new THREE.MeshStandardMaterial({ color: '#d8b46a', emissive: '#ffbe6b', emissiveIntensity: 0.45, roughness: 0.28, metalness: 0.65 }))
    );
    shade.position.set(w / 2 - 0.34, 0.97, 0.22);
    shade.castShadow = true;
    g.add(shade);
    const statusLed = BMAT(new THREE.MeshStandardMaterial({ color: '#c6a15b', emissive: '#000000', emissiveIntensity: 0, roughness: 0.3 }));
    box(g, 0.9, 0.014, 0.02, statusLed, 0, 0.70, 0.46, false);
    return { group: g, statusLed, lampMat: shade.material };
  }

  // Open-plan sit-stand desk: rounded white-oak slab + matte-black T-legs with open legroom
  const oakTop = M('#d7b68a', { roughness: 0.38, metalness: 0.04 });
  const legMetal = M('#1f232c', { roughness: 0.36, metalness: 0.58 });
  rbox(g, w, 0.052, 0.78, 0.022, oakTop, 0, 0.715, 0);
  [-w / 2 + 0.16, w / 2 - 0.16].forEach((lx) => {
    rbox(g, 0.06, 0.032, 0.66, 0.014, legMetal, lx, 0, 0, { persist: true }); // floor foot
    box(g, 0.048, 0.68, 0.055, legMetal, lx, 0.032, 0.02);                    // vertical column
    box(g, 0.05, 0.03, 0.56, legMetal, lx, 0.685, 0);                         // top cantilever bracket
  });
  box(g, w - 0.36, 0.035, 0.06, legMetal, 0, 0.67, 0.04); // under-desk cable tray
  // Acoustic charcoal felt privacy spine + team-color trim + live status LED bar (low profile so avatars & hands stay visible)
  rbox(g, w - 0.14, 0.15, 0.032, 0.014, M('#2b2f3a', { roughness: 0.92 }), 0, 0.75, 0.36);
  if (teamColor) box(g, w - 0.18, 0.015, 0.036, M(teamColor, { roughness: 0.45 }), 0, 0.895, 0.36, false);
  const statusLed = BMAT(new THREE.MeshStandardMaterial({ color: '#2b3240', emissive: '#000000', emissiveIntensity: 0, roughness: 0.3 }));
  box(g, 0.68, 0.016, 0.018, statusLed, 0, 0.74, 0.38, false);
  // Dark wool-felt desk mat
  box(g, 0.82, 0.006, 0.36, M('#232732', { roughness: 0.88 }), 0, 0.768, -0.12, false);
  return { group: g, statusLed };
}

// Dual thin-bezel pro displays on an articulated VESA arm
const SCREEN_PLANE_W = PGEO(new THREE.PlaneGeometry(0.66, 0.36));
const SCREEN_PLANE_S = PGEO(new THREE.PlaneGeometry(0.32, 0.36));
function dualMonitors(parent, x, z, faceX, faceZ, side = 1, boss = false) {
  const g = new THREE.Group();
  g.position.set(x, 0.768, z);
  g.rotation.y = Math.atan2(faceX - x, faceZ - z);
  parent.add(g);

  const metal = M('#1b1e26', { roughness: 0.32, metalness: 0.65 });
  const bezel = M('#14171f', { roughness: 0.28, metalness: 0.45 });
  // Desk clamp & articulated dual VESA arm
  cyl(g, 0.038, 0.044, 0.018, metal, 0, 0, -0.08, 12);
  cyl(g, 0.018, 0.018, 0.24, metal, 0, 0.018, -0.08, 10);
  box(g, 0.46, 0.022, 0.024, metal, side * 0.12, 0.22, -0.06);

  const screenMat = BMAT(new THREE.MeshStandardMaterial({
    map: CODE_SCREEN_TEX,
    emissiveMap: CODE_SCREEN_TEX,
    color: '#d8e2f2',
    emissive: '#000000',
    emissiveIntensity: 0,
    roughness: 0.16,
    metalness: 0.08,
  }));

  // Primary ultrawide display + rear edge ambient status bar
  const p1 = new THREE.Group();
  p1.position.set(-side * 0.06, 0.23, -0.01);
  p1.rotation.y = side * 0.14;
  g.add(p1);
  rbox(p1, boss ? 0.72 : 0.66, 0.38, 0.026, 0.012, bezel, 0, -0.19, 0, { persist: true });
  box(p1, boss ? 0.56 : 0.50, 0.016, 0.03, screenMat, 0, 0.175, -0.002, false);
  const scr1 = new THREE.Mesh(SCREEN_PLANE_W, screenMat);
  scr1.scale.set(boss ? 1.04 : 0.96, 0.96, 1);
  scr1.position.set(0, 0, 0.014);
  p1.add(scr1);

  // Secondary angled coder / reference display (angled so screen glow is visible from camera too)
  const p2 = new THREE.Group();
  p2.position.set(side * (boss ? 0.47 : 0.42), 0.23, 0.08);
  p2.rotation.y = -side * 0.48;
  g.add(p2);
  rbox(p2, 0.34, 0.38, 0.024, 0.012, bezel, 0, -0.19, 0, { persist: true });
  const scr2 = new THREE.Mesh(SCREEN_PLANE_S, screenMat);
  scr2.scale.set(0.96, 0.96, 1);
  scr2.position.set(0, 0, 0.013);
  p2.add(scr2);

  return screenMat;
}

// Artisanal café food & espresso props
function food(kind) {
  const g = new THREE.Group();
  if (kind === 'burger') {
    cyl(g, 0.15, 0.14, 0.014, M('#8b5e38', { roughness: 0.5 }), 0, 0, 0, 16); // walnut serving board
    cyl(g, 0.105, 0.098, 0.038, '#dfa04b', 0, 0.014, 0, 16);
    cyl(g, 0.112, 0.112, 0.034, '#5e3018', 0, 0.05, 0, 16);
    cyl(g, 0.116, 0.116, 0.012, '#5ca15e', 0, 0.082, 0, 16);
    box(g, 0.16, 0.01, 0.16, '#f2c14e', 0, 0.092, 0);
    const top = new THREE.Mesh(PGEO(new THREE.SphereGeometry(0.105, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2)), M('#dfa04b', { roughness: 0.55 }));
    top.scale.y = 0.68; top.position.y = 0.10; top.castShadow = true; g.add(top);
  } else if (kind === 'pizza') {
    cyl(g, 0.16, 0.15, 0.012, M('#f4f1ea', { roughness: 0.3 }), 0, 0, 0, 18); // ceramic plate
    const slice = cyl(g, 0.14, 0.14, 0.022, '#eaba62', 0, 0.012, 0, 3);
    slice.rotation.y = Math.PI / 6;
    cyl(g, 0.024, 0.024, 0.026, '#bf3b2c', 0.03, 0.014, 0.01, 10);
    cyl(g, 0.02, 0.02, 0.026, '#4c8c52', -0.03, 0.014, -0.02, 10);
  } else if (kind === 'noodles') {
    cyl(g, 0.135, 0.085, 0.105, M('#232732', { roughness: 0.35 }), 0, 0, 0, 18); // stoneware ramen bowl
    cyl(g, 0.122, 0.122, 0.016, '#e8be6b', 0, 0.088, 0, 16);
    cyl(g, 0.03, 0.03, 0.018, '#fffdf8', -0.03, 0.092, 0.02, 12);
    const a = box(g, 0.01, 0.01, 0.25, '#a87544', 0.03, 0.11, 0); a.rotation.x = -0.35;
    const b = box(g, 0.01, 0.01, 0.25, '#a87544', 0.055, 0.11, 0); b.rotation.x = -0.35;
  } else if (kind === 'coffee') {
    cyl(g, 0.085, 0.075, 0.012, M('#e8e2d8', { roughness: 0.3 }), 0, 0, 0, 16); // saucer
    cyl(g, 0.054, 0.042, 0.095, M('#f7f4ee', { roughness: 0.28 }), 0, 0.012, 0, 16); // ceramic cup
    cyl(g, 0.049, 0.049, 0.01, M('#b87c4c', { roughness: 0.45 }), 0, 0.099, 0, 14); // crema latte art
  } else {
    // Craft sparkling / kombucha can
    cyl(g, 0.044, 0.044, 0.135, M('#2a9d8f', { roughness: 0.28, metalness: 0.45 }), 0, 0, 0, 14);
    cyl(g, 0.045, 0.045, 0.036, M('#f7f4ee', { roughness: 0.4 }), 0, 0.055, 0, 14);
    cyl(g, 0.041, 0.041, 0.008, M('#d4d8e0', { roughness: 0.2, metalness: 0.85 }), 0, 0.135, 0, 14);
  }
  return g;
}

// ---------- smooth stylized modern 3D characters ----------
const HEAD_GEO = rboxGeo(0.39, 0.39, 0.37, 4, 0.13, true);
const EAR_GEO = PGEO(new THREE.SphereGeometry(0.042, 10, 8));
const HAND_GEO = PGEO(new THREE.SphereGeometry(0.058, 12, 10));
const TORSO_GEO = rboxGeo(0.43, 0.47, 0.25, 3, 0.085, true);
const LEG_GEO = rboxGeo(0.155, 0.50, 0.17, 2, 0.058, true);
const SHOE_GEO = rboxGeo(0.165, 0.075, 0.24, 2, 0.032, true);
const ARM_GEO = rboxGeo(0.125, 0.36, 0.135, 2, 0.052, true);
const FACE_PLANE = PGEO(new THREE.PlaneGeometry(0.28, 0.26));
const CAP_DOME_GEO = PGEO(new THREE.SphereGeometry(0.215, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52));

function smoothFaceTex(look) {
  return canvasTex(128, 128, (g) => {
    g.clearRect(0, 0, 128, 128);
    // Expressive eyebrows
    g.strokeStyle = mix(look.hair, '#141218', 0.25);
    g.lineWidth = 5.5;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(26, 40); g.quadraticCurveTo(38, 35, 48, 39); g.stroke();
    g.beginPath(); g.moveTo(80, 39); g.quadraticCurveTo(90, 35, 102, 40); g.stroke();
    // Crisp dark eyes + specular catchlights
    [38, 90].forEach((ex) => {
      g.fillStyle = '#181520';
      g.beginPath(); g.ellipse(ex, 58, 7.5, 9, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(ex - 2.5, 54.5, 2.7, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(ex + 2.5, 61, 1.2, 0, Math.PI * 2); g.fill();
    });
    // Soft rosy cheek blush
    g.fillStyle = 'rgba(228, 112, 98, 0.28)';
    g.beginPath(); g.ellipse(23, 74, 10, 6, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(105, 74, 10, 6, 0, 0, Math.PI * 2); g.fill();
    // Friendly subtle smile
    g.strokeStyle = '#8e3d32';
    g.lineWidth = 4.5;
    g.beginPath(); g.arc(64, 79, 12, 0.22, Math.PI - 0.22); g.stroke();
  }, { smooth: true });
}

function person(id, isBoss = false) {
  const look = avatarLook(id);
  const root = new THREE.Group();

  // Grounded soft contact shadow disc (stays on floor)
  const shadow = new THREE.Mesh(CONTACT_SHADOW_GEO, CONTACT_SHADOW_MAT);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.012;
  root.add(shadow);

  // Body group (moves up/down when sitting or walking)
  const body = new THREE.Group();
  root.add(body);

  const skin = M(look.skin, { roughness: 0.56 });
  const shirtCol = isBoss ? '#222634' : look.shirt;
  const shirt = M(shirtCol, { roughness: 0.62 });
  const pants = M(isBoss ? '#1a1d26' : '#2d3344', { roughness: 0.72 });
  const hairCol = look.style === 2 ? mix(shirtCol, '#101218', 0.25) : look.hair;
  const hair = M(hairCol, { roughness: 0.58 });
  const shoeMat = M('#1f222b', { roughness: 0.5 });
  const soleMat = M('#f4f1ea', { roughness: 0.6 });

  const makeLeg = (sx) => {
    const p = new THREE.Group();
    p.position.set(sx, 0.58, 0);
    body.add(p);
    const l = new THREE.Mesh(LEG_GEO, pants);
    l.position.set(0, -0.25, 0);
    l.castShadow = l.receiveShadow = true;
    p.add(l);
    const sh = new THREE.Mesh(SHOE_GEO, shoeMat);
    sh.position.set(0, -0.53, 0.032);
    sh.castShadow = true;
    p.add(sh);
    box(p, 0.168, 0.022, 0.244, soleMat, 0, -0.575, 0.032, false);
    return p;
  };

  const makeArm = (sx) => {
    const p = new THREE.Group();
    p.position.set(sx, 1.03, 0);
    body.add(p);
    const sl = new THREE.Mesh(ARM_GEO, shirt);
    sl.position.set(0, -0.18, 0);
    sl.castShadow = true;
    p.add(sl);
    const h = new THREE.Mesh(HAND_GEO, skin);
    h.position.set(0, -0.39, 0);
    h.castShadow = true;
    p.add(h);
    return p;
  };

  const legL = makeLeg(-0.105), legR = makeLeg(0.105);
  const armL = makeArm(-0.285), armR = makeArm(0.285);

  // Rounded stylized torso + tailored collar / lapel detail
  const torso = new THREE.Mesh(TORSO_GEO, shirt);
  torso.position.set(0, 0.82, 0);
  torso.castShadow = torso.receiveShadow = true;
  body.add(torso);
  rbox(body, 0.435, 0.045, 0.256, 0.015, M('#191b22', { roughness: 0.5 }), 0, 0.58, 0, { persist: true }); // belt
  rbox(body, 0.16, 0.08, 0.03, 0.01, M('#f7f4ee', { roughness: 0.5 }), 0, 0.99, 0.118, { persist: true }); // crisp shirt collar
  if (isBoss) {
    // Executive tie / gold lapel pin
    box(body, 0.042, 0.22, 0.02, M('#c89b4b', { roughness: 0.35, metalness: 0.5 }), 0, 0.79, 0.128, false);
  }

  // Neck & smooth rounded head
  cyl(body, 0.075, 0.085, 0.09, skin, 0, 1.04, 0, 12);
  const head = new THREE.Group();
  head.position.set(0, 1.28, 0);
  body.add(head);

  const skull = new THREE.Mesh(HEAD_GEO, skin);
  skull.castShadow = skull.receiveShadow = true;
  head.add(skull);

  [-0.20, 0.20].forEach((ex) => {
    const ear = new THREE.Mesh(EAR_GEO, skin);
    ear.position.set(ex, -0.01, 0);
    ear.scale.set(0.65, 1.0, 0.8);
    head.add(ear);
  });

  // High-DPI smooth face decal
  const faceMat = BMAT(new THREE.MeshStandardMaterial({
    map: smoothFaceTex(look),
    transparent: true,
    roughness: 0.55,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  }));
  const faceMesh = new THREE.Mesh(FACE_PLANE, faceMat);
  faceMesh.position.set(0, -0.015, 0.187);
  head.add(faceMesh);

  // Sculpted 3D eyeglasses frames when look.glasses is true
  if (look.glasses) {
    const frameM = M('#232836', { roughness: 0.25, metalness: 0.65 });
    const lensM = M('#bce0f7', { transparent: true, opacity: 0.22, roughness: 0.08, metalness: 0.2 });
    [-0.075, 0.075].forEach((gx) => {
      rbox(head, 0.11, 0.082, 0.018, 0.018, frameM, gx, -0.03, 0.192, { persist: true, shadow: false });
      box(head, 0.086, 0.058, 0.022, lensM, gx, -0.002, 0.192, false);
    });
    box(head, 0.042, 0.014, 0.016, frameM, 0, 0.008, 0.194, false); // nose bridge
  }

  // Sculpted 3D hairstyles matching avatarLook.style
  if (look.style === 2) {
    // Stylish curved modern cap
    const dome = new THREE.Mesh(CAP_DOME_GEO, hair);
    dome.position.set(0, 0.08, 0);
    dome.scale.set(0.98, 0.85, 0.98);
    dome.castShadow = true;
    head.add(dome);
    rbox(head, 0.34, 0.028, 0.18, 0.012, hair, 0, 0.10, 0.21, { persist: true }); // visor brim
  } else if (look.style === 1) {
    // Flowing bob / shoulder-length hair
    rbox(head, 0.43, 0.13, 0.41, 0.055, hair, 0, 0.11, -0.01, { persist: true });
    rbox(head, 0.43, 0.44, 0.11, 0.045, hair, 0, -0.22, -0.16, { persist: true });
    rbox(head, 0.075, 0.38, 0.34, 0.032, hair, -0.195, -0.18, -0.02, { persist: true });
    rbox(head, 0.075, 0.38, 0.34, 0.032, hair, 0.195, -0.18, -0.02, { persist: true });
    rbox(head, 0.24, 0.07, 0.08, 0.03, hair, -0.07, 0.11, 0.16, { persist: true }); // side-swept fringe
  } else {
    // Modern textured crop / side part
    rbox(head, 0.42, 0.13, 0.40, 0.055, hair, 0, 0.115, -0.01, { persist: true });
    rbox(head, 0.41, 0.24, 0.08, 0.035, hair, 0, -0.03, -0.17, { persist: true });
    rbox(head, 0.06, 0.16, 0.32, 0.025, hair, -0.195, 0.01, -0.02, { persist: true });
    rbox(head, 0.06, 0.16, 0.32, 0.025, hair, 0.195, 0.01, -0.02, { persist: true });
    rbox(head, 0.28, 0.075, 0.10, 0.032, hair, 0.04, 0.125, 0.155, { persist: true }); // sculpted quiff
  }

  const hand = new THREE.Group();
  hand.position.set(0, -0.43, 0.11);
  armR.add(hand);

  return { root, body, legL, legR, armL, armR, head, hand, shadow };
}

let motionPaused = false;
try { motionPaused = localStorage.getItem('office3dPaused') === '1'; } catch {}
const canAnimate = () => !reduced && !motionPaused;

function posePerson(p, mode, state, t) {
  const anim = canAnimate();
  p.head.rotation.set(0, 0, 0);
  p.armL.rotation.z = 0;
  p.armR.rotation.z = 0;

  if (mode === 'sit' || mode === 'eat') {
    p.body.position.y = -0.15;
    p.legL.rotation.x = p.legR.rotation.x = -Math.PI / 2;
    if (mode === 'eat') {
      p.armL.rotation.x = -0.85;
      p.armR.rotation.x = anim ? -1.15 - Math.max(0, Math.sin(t * 2.4)) * 0.52 : -0.95;
      if (anim) p.head.rotation.x = Math.max(0, Math.sin(t * 2.4)) * 0.08;
    } else if (state === 'on') {
      const kL = anim ? Math.sin(t * 17) * 0.13 : 0;
      const kR = anim ? Math.cos(t * 19) * 0.13 : 0;
      p.armL.rotation.x = -1.02 + kL;
      p.armR.rotation.x = -1.02 + kR;
      if (anim) {
        p.head.rotation.y = Math.sin(t * 1.35) * 0.15;
        p.head.rotation.x = 0.05 + Math.cos(t * 2.7) * 0.025;
      }
    } else if (state === 'ask') {
      p.armL.rotation.x = -0.85;
      p.armR.rotation.x = anim ? -2.05 + Math.sin(t * 5.2) * 0.16 : -1.85;
      p.armR.rotation.z = anim ? -0.18 + Math.cos(t * 5.2) * 0.14 : -0.15;
      if (anim) p.head.rotation.z = Math.sin(t * 2.2) * 0.07;
    } else {
      // Calm seated breathing
      p.armL.rotation.x = p.armR.rotation.x = -0.78;
      if (anim) p.head.rotation.x = Math.sin(t * 1.3) * 0.025;
    }
  } else if (mode === 'walk') {
    const s = anim ? Math.sin(t * 9.2) * 0.56 : 0;
    p.legL.rotation.x = s;
    p.legR.rotation.x = -s;
    p.armL.rotation.x = -s * 0.72;
    p.armR.rotation.x = p.carry ? -0.92 : s * 0.72;
    p.body.position.y = anim ? Math.abs(Math.cos(t * 9.2)) * 0.038 : 0;
  } else {
    // Standing / chatting / ordering
    p.body.position.y = 0;
    p.legL.rotation.x = p.legR.rotation.x = 0;
    p.armL.rotation.x = anim ? Math.sin(t * 2.1) * 0.05 : 0;
    p.armR.rotation.x = p.carry ? -0.92 : (anim ? -Math.sin(t * 2.1) * 0.06 : 0);
    if (anim) p.head.rotation.y = Math.sin(t * 1.6) * 0.09;
  }
}

// ---------- high-resolution boardroom OLED telemetry display (1024 x 512) ----------
const dash = { tex: null, g: null, key: '', stats: { done: 0, running: 0, questions: 0, cost: '$0.00' } };
function drawDash(st) {
  if (!st) return;
  const key = JSON.stringify(st);
  if (!dash.g || key === dash.key) return;
  dash.key = key;
  const g = dash.g, W = 1024, H = 512;

  // Deep obsidian glass background with subtle radial sheen
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0d111a');
  bg.addColorStop(1, '#141b29');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  // Top telemetry header bar
  g.fillStyle = 'rgba(255,255,255,0.04)';
  g.fillRect(0, 0, W, 76);
  g.fillStyle = 'rgba(255,255,255,0.1)';
  g.fillRect(36, 75, W - 72, 1.5);

  g.fillStyle = '#e89a45';
  g.beginPath(); g.roundRect(38, 25, 10, 26, 4); g.fill();
  g.fillStyle = '#f2f5fb';
  g.font = '700 24px Inter, ui-sans-serif, system-ui, sans-serif';
  g.textAlign = 'left';
  g.fillText('AGENTIC HQ  ·  LIVE TELEMETRY', 62, 46);

  // Live pill indicator
  g.fillStyle = 'rgba(62, 224, 143, 0.14)';
  g.beginPath(); g.roundRect(W - 186, 21, 148, 34, 17); g.fill();
  g.fillStyle = '#3ee08f';
  g.beginPath(); g.arc(W - 160, 38, 6, 0, Math.PI * 2); g.fill();
  g.font = '700 16px ui-monospace, SFMono-Regular, Menlo, monospace';
  g.fillText('REALTIME', W - 142, 44);

  const cards = [
    ['TASKS COMPLETED', st.done, '#3ee08f', 'Delivered this session'],
    ['ACTIVE RUNS', st.running, '#38bdf8', 'Agents currently executing'],
    ['OPEN QUESTIONS', st.questions, '#ffb020', 'Awaiting owner input'],
    ['TODAY’S SPEND', st.cost, '#c084fc', 'Tracked CLI usage'],
  ];

  cards.forEach(([title, val, accent, sub], i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 38 + col * 484, y = 100 + row * 194, cw = 464, ch = 174;
    g.fillStyle = 'rgba(255, 255, 255, 0.045)';
    g.beginPath(); g.roundRect(x, y, cw, ch, 18); g.fill();
    g.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    g.lineWidth = 1.5;
    g.stroke();

    // Left accent bar
    g.fillStyle = accent;
    g.beginPath(); g.roundRect(x + 18, y + 22, 6, ch - 44, 3); g.fill();

    g.fillStyle = '#96a2b8';
    g.font = '700 17px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(title, x + 40, y + 44);

    g.fillStyle = '#ffffff';
    g.font = '800 64px Inter, ui-sans-serif, system-ui, sans-serif';
    g.fillText(String(val), x + 40, y + 116);

    g.fillStyle = '#6d7a92';
    g.font = '500 16px Inter, ui-sans-serif, system-ui, sans-serif';
    g.fillText(sub, x + 40, y + 148);
  });

  if (dash.tex) dash.tex.needsUpdate = true;
}

// ---------- scene, renderer & PBR environment ----------
const webgl = (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } })();
if (!webgl) { office3dFailed = true; render(); throw new Error('3D office needs WebGL2; using the pixel office'); }

const el = document.createElement('div');
el.className = 'o3view' + (motionPaused ? ' paused' : '');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
el.appendChild(renderer.domElement);

const tagsEl = document.createElement('div');
tagsEl.className = 'o3tags';
el.appendChild(tagsEl);

el.insertAdjacentHTML('beforeend',
  `<div class="o3hint">Drag to orbit · Right-drag to pan · ⌘/Ctrl + scroll to zoom · Click anyone for Live</div>` +
  `<div class="o3ctl" role="toolbar" aria-label="3D office controls">` +
    `<button type="button" data-cam="all" class="on" aria-label="View full headquarters" title="Full HQ overview">All</button>` +
    `<button type="button" data-cam="exec" aria-label="View Executive Suite and Boardroom" title="Executive Suite & Boardroom">Exec</button>` +
    `<button type="button" data-cam="studio" aria-label="View Studio Team Pods" title="Open Engineering & Product Pods">Studio</button>` +
    `<button type="button" data-cam="cafe" aria-label="View Artisanal Café and Lounge" title="Artisanal Café & Velvet Lounge">Café</button>` +
    `<span class="o3sep" aria-hidden="true"></span>` +
    `<button type="button" data-act="theme" aria-label="Ambiance: Daylight" title="Cycle lighting ambiance">☀ Day</button>` +
    `<button type="button" data-act="motion" aria-label="Pause 3D animations" title="Pause 3D animations">⏸</button>` +
    `<span class="o3sep" aria-hidden="true"></span>` +
    `<button type="button" data-z="in" aria-label="Zoom in" title="Zoom in">+</button>` +
    `<button type="button" data-z="out" aria-label="Zoom out" title="Zoom out">−</button>` +
    `<button type="button" data-z="reset" aria-label="Reset camera view" title="Reset view">⟲</button>` +
  `</div>`
);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

const camera = new THREE.PerspectiveCamera(24, 2, 0.2, 420);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.enableZoom = false; // Modifier-gated wheel zoom below prevents page scroll trapping
controls.minPolarAngle = 0.38;
controls.maxPolarAngle = 1.28;
controls.minAzimuthAngle = -0.85;
controls.maxAzimuthAngle = 1.15;
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

const hemi = new THREE.HemisphereLight('#f6f9ff', '#b5aca0', 1.15);
const sun = new THREE.DirectionalLight('#fff8ed', 2.3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.00035;
sun.shadow.normalBias = 0.022;
const rim = new THREE.DirectionalLight('#dce9ff', 0.52);
scene.add(hemi, sun, sun.target, rim);

// ---------- 3 lighting ambiance themes (Daylight Studio, Golden Hour, Midnight Crunch) ----------
const THEMES = {
  day: {
    label: '☀ Day', name: 'Daylight',
    bg: '#e8e4dc', floor: '#e2ddd4', fog: 0.0034, exp: 1.04, env: 0.72,
    hemiSky: '#f7faff', hemiGnd: '#b5aba0', hemiInt: 1.15,
    sunCol: '#fff7ea', sunInt: 2.35, sunDir: [0.75, 22, 0.85],
    rimCol: '#d6e6ff', rimInt: 0.52,
    ptInt: 0.4, pendant: 0.55, cove: 0.45, plinth: 0.5,
    winCol: '#d6ecfa', winEm: '#9ecdf0', winInt: 0.62,
    spillCol: '#fff7e5', spillOp: 0.14, idleScr: 0.08,
  },
  sunset: {
    label: '🌇 Sunset', name: 'Golden Hour',
    bg: '#2c222d', floor: '#342733', fog: 0.0044, exp: 1.06, env: 0.56,
    hemiSky: '#ffd3a8', hemiGnd: '#59444e', hemiInt: 0.92,
    sunCol: '#ff984c', sunInt: 2.65, sunDir: [-0.82, 11, 0.95],
    rimCol: '#95a3ff', rimInt: 0.48,
    ptInt: 1.4, pendant: 1.5, cove: 1.25, plinth: 1.1,
    winCol: '#ffb074', winEm: '#ff8a42', winInt: 1.05,
    spillCol: '#ffa95e', spillOp: 0.22, idleScr: 0.18,
  },
  night: {
    label: '🌙 Night', name: 'Midnight Crunch',
    bg: '#0d111a', floor: '#111622', fog: 0.0052, exp: 1.08, env: 0.26,
    hemiSky: '#3b5185', hemiGnd: '#171b26', hemiInt: 0.58,
    sunCol: '#7ca2ea', sunInt: 0.72, sunDir: [-0.55, 18, 0.8],
    rimCol: '#4f71bd', rimInt: 0.45,
    ptInt: 2.8, pendant: 2.5, cove: 1.9, plinth: 1.5,
    winCol: '#17233b', winEm: '#1f3663', winInt: 0.6,
    spillCol: '#7ca2ea', spillOp: 0.05, idleScr: 0.38,
  },
};
const THEME_ORDER = ['day', 'sunset', 'night'];
function defaultAppDark() {
  const m = document.querySelector('meta[name="color-scheme"]')?.content;
  return m === 'dark' || (m !== 'light' && matchMedia('(prefers-color-scheme:dark)').matches);
}
let themePinned = false, themeKey = defaultAppDark() ? 'night' : 'day';
try {
  const saved = localStorage.getItem('office3dTheme');
  if (saved && THEMES[saved]) { themeKey = saved; themePinned = true; }
} catch {}

let themeRefs = { backdropMat: null, pts: [], pendants: [], coves: [], plinths: [], windows: [], spills: [], lamps: [] };

function applyTheme() {
  const th = THEMES[themeKey];
  scene.background = new THREE.Color(th.bg);
  scene.fog = new THREE.FogExp2(th.bg, th.fog);
  renderer.toneMappingExposure = th.exp;
  if ('environmentIntensity' in scene) scene.environmentIntensity = th.env;

  hemi.color.set(th.hemiSky);
  hemi.groundColor.set(th.hemiGnd);
  hemi.intensity = th.hemiInt;

  sun.color.set(th.sunCol);
  sun.intensity = th.sunInt;
  sun.position.set(size.w / 2 + th.sunDir[0] * size.w * 0.65, th.sunDir[1], size.d / 2 + th.sunDir[2] * size.d * 0.85);
  sun.target.position.set(size.w / 2, 0, size.d / 2);

  rim.color.set(th.rimCol);
  rim.intensity = th.rimInt;
  rim.position.set(-10, 14, -10);

  if (themeRefs.backdropMat) themeRefs.backdropMat.color.set(th.floor);
  themeRefs.pts.forEach((l) => { l.intensity = th.ptInt; });
  themeRefs.pendants.forEach((m) => { m.emissiveIntensity = th.pendant; });
  themeRefs.coves.forEach((m) => { m.emissiveIntensity = th.cove; });
  themeRefs.plinths.forEach((m) => { m.emissiveIntensity = th.plinth; });
  themeRefs.lamps.forEach((m) => { m.emissiveIntensity = 0.45 + th.pendant * 0.65; });
  themeRefs.windows.forEach((m) => {
    m.color.set(th.winCol);
    m.emissive.set(th.winEm);
    m.emissiveIntensity = th.winInt;
  });
  themeRefs.spills.forEach((m) => {
    m.color.set(th.spillCol);
    m.opacity = th.spillOp;
  });

  const btn = el.querySelector('[data-act="theme"]');
  if (btn) {
    btn.textContent = th.label;
    btn.setAttribute('aria-label', `Ambiance: ${th.name}. Activate to switch`);
    btn.title = `Lighting: ${th.name} (click to switch)`;
  }
}

function syncMotionBtn() {
  const paused = motionPaused || reduced;
  el.classList.toggle('paused', paused);
  const btn = el.querySelector('[data-act="motion"]');
  if (!btn) return;
  btn.textContent = paused ? '▶' : '⏸';
  const label = paused ? 'Play 3D animations' : 'Pause 3D animations';
  btn.setAttribute('aria-label', label);
  btn.title = label;
}

// ---------- architectural HQ builder ----------
let office = null;
let size = { w: 30, d: 15, rd: 5.8, loungeX: 19.2, laneZ: 13.6, spots: [], dining: [] };
let people = new Map(), roster = '', userMoved = false, activePreset = 'all', lastData = null;

function disposeOldBuild() {
  if (office) {
    scene.remove(office);
    office.traverse((o) => {
      if (o.geometry && !PERSIST_GEOS.has(o.geometry)) o.geometry.dispose();
    });
  }
  buildGeos.forEach((g) => g.dispose());
  buildMats.forEach((m) => m.dispose());
  buildTexs.forEach((t) => t.dispose());
  buildGeos = []; buildMats = []; buildTexs = [];
  themeRefs = { backdropMat: null, pts: [], pendants: [], coves: [], plinths: [], windows: [], spills: [], lamps: [] };
}

function build(data) {
  disposeOldBuild();
  for (const p of people.values()) p.tag.remove();
  people = new Map();
  office = new THREE.Group();
  scene.add(office);

  // 1. Dynamic widescreen-optimized team pod packing
  const order = Object.keys(TEAM_COLOR);
  const teams = [...new Set(data.agents.map((a) => a.team))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const podW = (t) => Math.max(1, data.agents.filter((a) => a.team === t).length) * SEAT_W + 0.65;
  const POD_GAP = 0.95;
  const targetRowW = Math.max(18.0, Math.min(28.0, Math.ceil(Math.sqrt(Math.max(1, data.agents.length)) * 5.7)));
  const rows = [];
  let curRow = [], curW = 0;
  teams.forEach((t) => {
    const w = podW(t);
    if (curRow.length && curW + POD_GAP + w > targetRowW) {
      rows.push(curRow);
      curRow = [t];
      curW = w;
    } else {
      curW += (curRow.length ? POD_GAP : 0) + w;
      curRow.push(t);
    }
  });
  if (curRow.length) rows.push(curRow);

  const rowW = rows.map((r) => r.reduce((s, t) => s + podW(t), 0) + (r.length - 1) * POD_GAP);
  const openW = Math.max(18.2, BOSS_W + 10.2, ...rowW.map((w) => w + 2.2));
  const RD = 5.8;
  const podRowsCount = Math.max(1, rows.length);
  const D = RD + 1.0 + podRowsCount * (POD_D + 1.2) + 2.3;
  const X1 = openW, W = X1 + LOUNGE_W, laneZ = D - 1.25;
  size = { w: W, d: D, rd: RD, loungeX: X1, laneZ, spots: [], dining: [] };

  // 2. Studio Backdrop Floor & Chamfered Dark Architectural Plinth
  const backdropMat = BMAT(new THREE.MeshStandardMaterial({ map: BACKDROP_FLOOR_TEX, color: '#e2ddd4', roughness: 0.95, metalness: 0 }));
  themeRefs.backdropMat = backdropMat;
  plane(office, 240, 240, backdropMat, W / 2, D / 2, -0.45);

  // Lower dark plinth base + warm LED perimeter reveal + upper dark-bronze bevel slab
  rbox(office, W + 0.42, 0.16, D + 0.42, 0.04, M('#171a23', { roughness: 0.5, metalness: 0.3 }), W / 2, -0.44, D / 2, { shadow: false });
  const plinthLed = BMAT(new THREE.MeshStandardMaterial({ color: '#ffd399', emissive: '#ffaa4c', emissiveIntensity: 0.6, roughness: 0.3 }));
  themeRefs.plinths.push(plinthLed);
  box(office, W + 0.46, 0.028, D + 0.46, plinthLed, W / 2, -0.28, D / 2, false);
  rbox(office, W + 0.56, 0.25, D + 0.56, 0.05, M('#232733', { roughness: 0.42, metalness: 0.38 }), W / 2, -0.252, D / 2);

  // 3. Multi-Material Architectural Flooring
  // 3a. Main Studio: European White-Oak Plank Flooring
  const oakFloorTex = canvasTex(512, 512, (g) => {
    const tones = ['#dfc39b', '#d7b98f', '#e5caa5', '#d1b186', '#dcc098'];
    const rowsN = 8, colsN = 4, ph = 512 / rowsN, pw = 512 / colsN;
    for (let r = 0; r < rowsN; r++) {
      const off = (r % 2) * (pw * 0.5);
      for (let c = -1; c <= colsN; c++) {
        const x = c * pw + off, y = r * ph;
        g.fillStyle = tones[(r * 3 + c + 5) % tones.length];
        g.fillRect(x, y, pw, ph);
        g.strokeStyle = 'rgba(130, 88, 46, 0.12)';
        g.lineWidth = 1;
        for (let k = 0; k < 3; k++) {
          g.beginPath();
          g.moveTo(x + 4, y + 12 + k * 18);
          g.bezierCurveTo(x + pw * 0.35, y + 8 + k * 18, x + pw * 0.7, y + 16 + k * 18, x + pw - 4, y + 11 + k * 18);
          g.stroke();
        }
        g.fillStyle = 'rgba(95, 64, 34, 0.28)';
        g.fillRect(x, y, pw, 1.4);
        g.fillRect(x, y, 1.4, ph);
      }
    }
  }, { repeat: [X1 / 3.8, D / 3.8] });
  plane(office, X1, D, texMat(oakFloorTex, { roughness: 0.42, metalness: 0.04 }), X1 / 2, D / 2, 0.002);

  // 3b. Artisanal Café & Lounge Wing: Honed Warm Travertine / Venetian Terrazzo Tile
  const terrazzoTex = canvasTex(512, 512, (g) => {
    g.fillStyle = '#e8e1d5';
    g.fillRect(0, 0, 512, 512);
    const specks = ['#c6b8a3', '#a89279', '#d6c8b4', '#7e766d', '#c5926e', '#f5f1e8'];
    for (let i = 0; i < 420; i++) {
      g.fillStyle = specks[i % specks.length];
      const sx = (i * 97) % 512, sy = (i * 151) % 512, sr = 1.5 + (i % 4) * 0.9;
      g.beginPath(); g.arc(sx, sy, sr, 0, Math.PI * 2); g.fill();
    }
    g.strokeStyle = 'rgba(150, 138, 122, 0.32)';
    g.lineWidth = 2;
    for (let k = 0; k <= 4; k++) {
      g.beginPath(); g.moveTo(k * 128, 0); g.lineTo(k * 128, 512); g.stroke();
      g.beginPath(); g.moveTo(0, k * 128); g.lineTo(512, k * 128); g.stroke();
    }
  }, { repeat: [LOUNGE_W / 3.2, D / 3.2] });
  plane(office, LOUNGE_W, D, texMat(terrazzoTex, { roughness: 0.30, metalness: 0.05 }), X1 + LOUNGE_W / 2, D / 2, 0.003);

  // Brushed-brass architectural floor transition strip between Studio Oak & Café Terrazzo
  const brassMat = M('#c6a15b', { roughness: 0.28, metalness: 0.84 });
  box(office, 0.07, 0.008, D, brassMat, X1, 0.002, D / 2, false);

  // 3c. Executive Suite & Boardroom Plush Woven Carpet Inlays
  const carpetInlay = (cx, cz, cw, cd, baseHex, altHex) => {
    const ct = canvasTex(128, 128, (g) => {
      g.fillStyle = baseHex; g.fillRect(0, 0, 128, 128);
      g.fillStyle = altHex;
      for (let y = 0; y < 128; y += 4) for (let x = (y % 8) ? 2 : 0; x < 128; x += 4) g.fillRect(x, y, 2, 2);
    }, { repeat: [cw * 1.5, cd * 1.5] });
    plane(office, cw + 0.08, cd + 0.08, brassMat, cx, cz, 0.006);
    plane(office, cw, cd, texMat(ct, { roughness: 0.92, metalness: 0.02 }), cx, cz, 0.009);
  };
  carpetInlay(BOSS_W / 2, RD / 2, BOSS_W - 0.55, RD - 0.55, '#343843', '#3d424f');
  carpetInlay(BOSS_W + (X1 - BOSS_W) / 2, RD / 2, X1 - BOSS_W - 0.6, RD - 0.55, '#46423c', '#504b44');

  // Helper for rounded woven rugs
  const wovenRug = (cx, cz, rw, rd, color, borderCol, op = 0.88) => {
    const cw = 256, ch = Math.max(64, Math.round(256 * (rd / rw)));
    const rt = canvasTex(cw, ch, (g) => {
      g.clearRect(0, 0, cw, ch);
      g.globalAlpha = op;
      g.fillStyle = color;
      g.beginPath(); g.roundRect(3, 3, cw - 6, ch - 6, 20); g.fill();
      g.strokeStyle = borderCol;
      g.lineWidth = 4;
      g.beginPath(); g.roundRect(10, 10, cw - 20, ch - 20, 14); g.stroke();
    });
    return plane(office, rw, rd, BMAT(new THREE.MeshStandardMaterial({ map: rt, transparent: true, roughness: 0.94, depthWrite: false })), cx, cz, 0.011);
  };

  // 4. Perimeter Architecture: Limestone Plaster Walls, Acoustic Oak Slats, Curtain-Wall Windows & Cove LEDs
  const plasterM = M('#efeae0', { roughness: 0.82 });
  const mullionM = M('#1d212a', { roughness: 0.34, metalness: 0.72 });
  const corniceM = M('#262a35', { roughness: 0.4, metalness: 0.5 });

  // Back wall & left wall with dark-bronze architectural top cap
  box(office, W + 0.34, WALL_H, 0.26, plasterM, W / 2, 0, -0.13);
  box(office, W + 0.38, 0.08, 0.32, corniceM, W / 2, WALL_H, -0.13);
  box(office, W + 0.2, 0.11, 0.05, mullionM, W / 2, 0, 0.02); // dark bronze baseboard

  box(office, 0.26, WALL_H, D + 0.26, plasterM, -0.13, 0, D / 2 - 0.13);
  box(office, 0.32, 0.08, D + 0.3, corniceM, -0.13, WALL_H, D / 2 - 0.13);
  box(office, 0.05, 0.11, D, mullionM, 0.02, 0, D / 2);

  // Recessed warm linear top cove LED strips along back & left perimeter
  const coveMat = BMAT(new THREE.MeshStandardMaterial({ color: '#ffdfad', emissive: '#ffb866', emissiveIntensity: 0.5, roughness: 0.3 }));
  themeRefs.coves.push(coveMat);
  box(office, W - 0.4, 0.035, 0.04, coveMat, W / 2, WALL_H - 0.09, 0.03, false);
  box(office, 0.04, 0.035, D - 0.4, coveMat, 0.03, WALL_H - 0.09, D / 2, false);

  // Acoustic vertical oak wood-slat feature panels
  box(office, BOSS_W - 0.7, WALL_H - 0.24, 0.045, SLAT_MAT, BOSS_W / 2, 0.12, 0.025);
  box(office, 1.5, WALL_H - 0.24, 0.045, SLAT_MAT, BOSS_W + 0.95, 0.12, 0.025);
  box(office, 1.5, WALL_H - 0.24, 0.045, SLAT_MAT, X1 - 0.95, 0.12, 0.025);
  box(office, LOUNGE_W - 0.6, WALL_H - 0.24, 0.045, SLAT_MAT, X1 + LOUNGE_W / 2, 0.12, 0.025);

  // Floor-to-ceiling dark-bronze mullioned curtain-wall windows + floor light spill
  const winPaneMat = BMAT(new THREE.MeshStandardMaterial({ color: '#d6ecfa', emissive: '#9ecdf0', emissiveIntensity: 0.62, roughness: 0.12, metalness: 0.1 }));
  themeRefs.windows.push(winPaneMat);
  const spillTex = canvasTex(128, 128, (g) => {
    const gr = g.createLinearGradient(0, 0, 128, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0.85)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(0, 10); g.lineTo(128, 28); g.lineTo(128, 118); g.lineTo(0, 100); g.closePath(); g.fill();
  });
  const spillMat = BMAT(new THREE.MeshBasicMaterial({ map: spillTex, color: '#fff7e5', transparent: true, opacity: 0.14, depthWrite: false }));
  themeRefs.spills.push(spillMat);

  const curtainWindowLeft = (cz, wSpan = 2.4) => {
    const h = WALL_H - 0.34, y0 = 0.16;
    box(office, 0.07, h, wSpan, mullionM, 0.02, y0, cz);
    box(office, 0.03, h - 0.12, wSpan - 0.14, winPaneMat, 0.052, y0 + 0.06, cz, false);
    // Vertical & horizontal bronze mullions
    box(office, 0.045, h - 0.08, 0.045, mullionM, 0.06, y0 + 0.04, cz);
    box(office, 0.045, 0.045, wSpan - 0.08, mullionM, 0.06, y0 + h * 0.66, cz);
    plane(office, 2.3, wSpan, spillMat, 1.22, cz + 0.2, 0.012);
  };
  curtainWindowLeft(RD * 0.5, 3.2);
  for (let wz = RD + 2.1; wz < D - 1.8; wz += 3.3) curtainWindowLeft(wz, 2.5);

  // Mullioned Architectural Glass Partitions (Executive Suite & Boardroom)
  const clearGlass = BMAT(new THREE.MeshStandardMaterial({
    color: '#dcecf8', transparent: true, opacity: 0.21, roughness: 0.06, metalness: 0.18, depthWrite: false,
  }));
  const frostGlass = BMAT(new THREE.MeshStandardMaterial({
    color: '#eef4f8', transparent: true, opacity: 0.34, roughness: 0.38, metalness: 0.08, depthWrite: false,
  }));

  const glassPartition = (len, cx, cz, alongX) => {
    if (len <= 0.2) return;
    const h = WALL_H - 0.08;
    const sx = alongX ? len : 0.045, sz = alongX ? 0.045 : len;
    const glassMesh = box(office, sx, h - 0.14, sz, clearGlass, cx, 0.07, cz, false);
    glassMesh.renderOrder = 2;
    // Translucent frosted mid-height privacy band
    const fx = alongX ? len - 0.04 : 0.052, fz = alongX ? 0.052 : len - 0.04;
    const frostMesh = box(office, fx, 0.52, fz, frostGlass, cx, 0.88, cz, false);
    frostMesh.renderOrder = 3;
    // Anodized dark-bronze top & bottom rails + vertical mullions
    box(office, alongX ? len : 0.085, 0.08, alongX ? 0.085 : len, mullionM, cx, h - 0.07, cz);
    box(office, alongX ? len : 0.085, 0.07, alongX ? 0.085 : len, mullionM, cx, 0, cz);
    const bays = Math.max(1, Math.round(len / 1.85));
    for (let i = 0; i <= bays; i++) {
      const off = -len / 2 + (i / bays) * len;
      box(office, 0.065, h, 0.085, mullionM, cx + (alongX ? off : 0), 0, cz + (alongX ? 0 : off));
    }
  };

  const gate = 1.95;
  glassPartition(BOSS_W - gate, (BOSS_W - gate) / 2, RD, true);                         // Boss glass front (doorway right)
  glassPartition(RD, BOSS_W, RD / 2, false);                                            // Suite / Boardroom glass wall
  glassPartition(X1 - BOSS_W - gate, BOSS_W + gate + (X1 - BOSS_W - gate) / 2, RD, true); // Boardroom glass front (doorway left)

  // Open glass door leaves with brushed-brass vertical pull handles
  const openDoorLeaf = (hx, hz, dir) => {
    const leaf = new THREE.Group();
    leaf.position.set(hx, 0, hz);
    leaf.rotation.y = dir * 0.42;
    office.add(leaf);
    box(leaf, 0.82, WALL_H - 0.2, 0.04, clearGlass, dir * 0.41, 0.06, 0, false).renderOrder = 2;
    box(leaf, 0.84, 0.06, 0.06, mullionM, dir * 0.41, WALL_H - 0.14, 0);
    cyl(leaf, 0.014, 0.014, 0.56, brassMat, dir * 0.72, 0.86, 0.045, 10);
  };
  openDoorLeaf(BOSS_W - gate, RD, 1);
  openDoorLeaf(BOSS_W + gate, RD, -1);

  // 5. Zone 1: Executive Boss Corner Suite
  const bx = BOSS_W * 0.54, bz = RD * 0.46;
  // Built-in Backlit Walnut Architectural Bookcase (NO Lego pixel blocks!)
  const bcX = bx, bcZ = 0.24, bcW = 4.1, bcH = 2.28;
  const walnutDark = M('#4a301c', { roughness: 0.42 }), walnutMid = M('#684428', { roughness: 0.42 });
  rbox(office, bcW, bcH, 0.36, 0.02, walnutDark, bcX, 0.08, bcZ);
  box(office, bcW - 0.16, bcH - 0.16, 0.28, M('#261a12', { roughness: 0.75 }), bcX, 0.16, bcZ + 0.05);
  const bookTones = ['#d8cfc2', '#3a4659', '#8c4a32', '#c59b57', '#415c4b', '#e8e2d5', '#2a2e39'];
  for (let s = 0; s < 4; s++) {
    const sy = 0.20 + s * 0.52;
    box(office, bcW - 0.14, 0.04, 0.33, walnutMid, bcX, sy, bcZ + 0.02);
    if (s < 3) {
      box(office, bcW - 0.28, 0.015, 0.03, coveMat, bcX, sy + 0.48, bcZ + 0.13, false);
      // Curated minimalist art books + brass sphere sculptures & ceramic vessels
      for (let b = 0; b < 3; b++) {
        const gx = bcX - 1.45 + b * 1.42;
        if ((s + b) % 2 === 0) {
          for (let k = 0; k < 5; k++) {
            const bh = 0.24 + ((k + s) % 3) * 0.04;
            box(office, 0.048, bh, 0.21, M(bookTones[(s * 3 + b + k) % bookTones.length], { roughness: 0.65 }), gx - 0.16 + k * 0.056, sy + 0.04, bcZ + 0.04);
          }
          const orb = new THREE.Mesh(PGEO(new THREE.SphereGeometry(0.075, 16, 12)), brassMat);
          orb.position.set(gx + 0.26, sy + 0.115, bcZ + 0.05);
          office.add(orb);
        } else {
          // Horizontal coffee-table art book stack + ceramic vessel
          box(office, 0.34, 0.045, 0.23, M('#e6e0d4', { roughness: 0.6 }), gx - 0.08, sy + 0.04, bcZ + 0.04);
          box(office, 0.30, 0.04, 0.21, M('#364152', { roughness: 0.6 }), gx - 0.08, sy + 0.085, bcZ + 0.04);
          cyl(office, 0.055, 0.075, 0.21, M('#d8cfc2', { roughness: 0.4 }), gx + 0.24, sy + 0.04, bcZ + 0.05, 14);
        }
      }
    }
  }

  // Executive Designer Lounge Vignette (cream bouclé sofa + travertine table + guest chairs)
  const execSofa = new THREE.Group();
  execSofa.position.set(0.95, 0, RD - 1.75);
  execSofa.rotation.y = Math.PI / 2;
  office.add(execSofa);
  const boucleM = M('#e6dfd3', { roughness: 0.88 });
  rbox(execSofa, 1.95, 0.36, 0.82, 0.08, boucleM, 0, 0.06, 0);
  rbox(execSofa, 1.95, 0.44, 0.22, 0.07, boucleM, 0, 0.36, -0.30);
  rbox(execSofa, 0.22, 0.34, 0.82, 0.06, boucleM, -0.88, 0.34, 0);
  rbox(execSofa, 0.22, 0.34, 0.82, 0.06, boucleM, 0.88, 0.34, 0);
  rbox(execSofa, 0.32, 0.24, 0.12, 0.04, M('#9e5430', { roughness: 0.72 }), -0.58, 0.42, -0.14); // cognac throw pillow
  cyl(office, 0.36, 0.36, 0.035, MARBLE_MAT, 2.05, 0.36, RD - 1.75, 24);
  cyl(office, 0.16, 0.22, 0.36, M('#232732', { roughness: 0.45 }), 2.05, 0, RD - 1.75, 16);

  // Two sculpted cognac leather guest chairs facing Boss's desk
  chair(office, bx - 0.62, bz + 1.28, Math.PI, { seat: '#8c4b2b', back: '#733b20', brass: true });
  chair(office, bx + 0.62, bz + 1.28, Math.PI, { seat: '#8c4b2b', back: '#733b20', brass: true });
  plantFiddle(office, 0.75, 0.88, 1.15, '#252934');
  plantMonstera(office, BOSS_W - 0.65, 0.75, 0.95);

  // 6. Zone 2: Glass Boardroom & High-Res Wall Telemetry
  const mx = BOSS_W + (X1 - BOSS_W) / 2, mz = RD * 0.54;

  // High-Res 1024x512 OLED Telemetry Wall Screen
  dash.tex = canvasTex(1024, 512, () => {}, { smooth: true });
  dash.g = dash.tex.image.getContext('2d');
  dash.key = '';
  drawDash(dash.stats);
  const oledW = Math.min(4.1, (X1 - BOSS_W) * 0.46), oledH = oledW * 0.46;
  const oledX = mx + 0.85;
  rbox(office, oledW + 0.14, oledH + 0.14, 0.07, 0.025, M('#151821', { roughness: 0.28, metalness: 0.6 }), oledX, 0.78, 0.09);
  const oledMat = BMAT(new THREE.MeshStandardMaterial({
    map: dash.tex, emissiveMap: dash.tex, color: '#ffffff', emissive: '#ffffff', emissiveIntensity: 0.88, roughness: 0.15,
  }));
  const oledPlane = new THREE.Mesh(BGEO(new THREE.PlaneGeometry(oledW, oledH)), oledMat);
  oledPlane.position.set(oledX, 0.78 + (oledH + 0.14) / 2, 0.128);
  office.add(oledPlane);

  // Fluted walnut media credenza & Swiss architectural analog wall clock
  const credX = BOSS_W + 1.85;
  rbox(office, 2.05, 0.76, 0.46, 0.025, FLUTED_OAK_MAT, credX, 0.08, 0.29);
  rbox(office, 2.1, 0.038, 0.50, 0.015, MARBLE_MAT, credX, 0.84, 0.29);
  box(office, 1.85, 0.08, 0.36, mullionM, credX, 0, 0.29);
  cyl(office, 0.08, 0.06, 0.22, brassMat, credX - 0.45, 0.88, 0.29, 14);
  const clockTex = canvasTex(256, 256, (g) => {
    g.fillStyle = '#f8f5ef'; g.beginPath(); g.arc(128, 128, 118, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#c6a15b'; g.lineWidth = 10; g.stroke();
    g.fillStyle = '#1b1e26';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.save(); g.translate(128 + Math.sin(a) * 94, 128 - Math.cos(a) * 94); g.rotate(a);
      g.fillRect(-3, -9, 6, 18); g.restore();
    }
    g.strokeStyle = '#1b1e26'; g.lineCap = 'round';
    g.lineWidth = 7; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 - 42, 128 - 36); g.stroke();
    g.lineWidth = 5; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + 62, 128 - 48); g.stroke();
    g.fillStyle = '#d9731a'; g.beginPath(); g.arc(128, 128, 7, 0, Math.PI * 2); g.fill();
  });
  const clockMesh = new THREE.Mesh(BGEO(new THREE.CircleGeometry(0.32, 32)), texMat(clockTex, { roughness: 0.3 }));
  clockMesh.position.set(credX, 1.82, 0.08);
  office.add(clockMesh);

  // Sculpted Boat-Shaped Walnut & Carrara Marble Conference Table + 6–8 Chairs
  const tblW = Math.min(3.8, (X1 - BOSS_W) * 0.44), tblD = 1.32;
  cyl(office, 0.22, 0.28, 0.70, FLUTED_OAK_MAT, mx - tblW * 0.26, 0, mz, 20, false);
  cyl(office, 0.22, 0.28, 0.70, FLUTED_OAK_MAT, mx + tblW * 0.26, 0, mz, 20, false);
  cyl(office, 0.29, 0.29, 0.025, brassMat, mx - tblW * 0.26, 0, mz, 20, false);
  cyl(office, 0.29, 0.29, 0.025, brassMat, mx + tblW * 0.26, 0, mz, 20, false);
  rbox(office, tblW, 0.065, tblD, 0.03, M('#5c3c24', { roughness: 0.34 }), mx, 0.70, mz);
  rbox(office, tblW - 0.55, 0.014, 0.42, 0.006, MARBLE_MAT, mx, 0.762, mz);
  box(office, tblW - 1.2, 0.018, 0.09, brassMat, mx, 0.764, mz);

  // Sleek open laptop on conference table
  box(office, 0.32, 0.012, 0.22, M('#b8bec9', { roughness: 0.28, metalness: 0.75 }), mx - 0.55, 0.766, mz + 0.34);

  const confSeats = [
    [-tblW * 0.28, -0.96, 0], [0, -0.96, 0], [tblW * 0.28, -0.96, 0],
    [-tblW * 0.28, 0.96, Math.PI], [0, 0.96, Math.PI], [tblW * 0.28, 0.96, Math.PI],
    [-tblW / 2 - 0.42, 0, Math.PI / 2], [tblW / 2 + 0.42, 0, -Math.PI / 2],
  ];
  confSeats.forEach(([dx, dz, rot]) => {
    chair(office, mx + dx, mz + dz, rot, { seat: '#383c48', back: '#2b2f3a', brass: true });
  });

  // Suspended Ultra-Slim Architectural Halo Linear LED Pendant above Conference Table
  const pendantGlow = BMAT(new THREE.MeshStandardMaterial({ color: '#fff2db', emissive: '#ffbe6b', emissiveIntensity: 0.65, roughness: 0.25 }));
  themeRefs.pendants.push(pendantGlow);
  const addLinearPendant = (px, pz, pw) => {
    rbox(office, pw, 0.042, 0.11, 0.018, mullionM, px, 2.38, pz, { shadow: false });
    box(office, pw - 0.08, 0.016, 0.075, pendantGlow, px, 2.368, pz, false);
    [-pw * 0.36, pw * 0.36].forEach((cx) => cyl(office, 0.005, 0.005, WALL_H - 2.4, mullionM, px + cx, 2.42, pz, 6));
  };
  addLinearPendant(mx, mz, tblW * 0.78);
  plantFiddle(office, X1 - 0.65, 0.75, 1.1, '#ebe6dc');

  // 7. Zone 3: Artisanal Tech Café, Culinary Bar & Velvet Lounge (Right Wing)
  // Biophilic architectural divider troughs between Studio & Café
  planterTrough(office, X1, RD + 1.35, 2.1, false);
  if (D - RD > 7.5) planterTrough(office, X1, D - 3.3, 2.0, false);

  // Continuous Fluted-Oak & Carrara Marble Culinary Bar along Back Wall (Replaces Carnival Food Stalls!)
  const barX0 = X1 + 0.75, barW = LOUNGE_W - 2.45, barCX = barX0 + barW / 2;
  rbox(office, barW, 0.94, 0.74, 0.03, FLUTED_OAK_MAT, barCX, 0.06, 1.12);
  box(office, barW - 0.08, 0.06, 0.66, mullionM, barCX, 0, 1.12);
  box(office, barW - 0.12, 0.02, 0.03, coveMat, barCX, 0.05, 1.46, false); // warm toe-kick LED underglow
  rbox(office, barW + 0.12, 0.065, 0.84, 0.02, MARBLE_MAT, barCX, 0.99, 1.12); // Carrara marble waterfall top

  // Backlit walnut upper shelves & architectural menu boards
  rbox(office, barW, 0.24, 0.48, 0.02, walnutDark, barCX, 2.32, 0.28);
  [1.36, 1.80].forEach((sy) => {
    box(office, barW - 0.2, 0.038, 0.32, walnutMid, barCX, sy, 0.24);
    box(office, barW - 0.3, 0.015, 0.03, coveMat, barCX, sy - 0.015, 0.35, false);
  });
  addLinearPendant(barCX, 1.15, barW * 0.78);

  const stations = [
    ['burger', 'SMASH · GRILL', '#e89a45'],
    ['pizza', 'HEARTH · OVEN', '#e06c4c'],
    ['noodles', 'UMAMI · RAMEN', '#4ecdc4'],
  ];
  const spots = [];
  const stationStep = barW / 3;
  stations.forEach(([kind, title, accent], i) => {
    const sx = barX0 + stationStep * (i + 0.5);
    // Sleek dark-bronze illuminated menu sign
    const signTex = canvasTex(512, 128, (g) => {
      g.fillStyle = '#141720'; g.fillRect(0, 0, 512, 128);
      g.fillStyle = accent; g.fillRect(24, 30, 8, 68);
      g.fillStyle = '#f5f2eb'; g.font = '700 38px Inter, ui-sans-serif, system-ui, sans-serif';
      g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillText(title, 52, 66);
    });
    const signMat = BMAT(new THREE.MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: '#ffffff', emissiveIntensity: 0.65, roughness: 0.25 }));
    rbox(office, stationStep - 0.28, 0.34, 0.05, 0.015, mullionM, sx, 2.02, 0.42);
    const sp = new THREE.Mesh(BGEO(new THREE.PlaneGeometry(stationStep - 0.34, 0.28)), signMat);
    sp.position.set(sx, 2.19, 0.448);
    office.add(sp);

    // Artisanal culinary equipment & shelf ceramics
    cyl(office, 0.05, 0.045, 0.14, M('#ebe5da', { roughness: 0.3 }), sx - 0.35, 1.40, 0.24, 12);
    cyl(office, 0.045, 0.055, 0.18, M('#2f4858', { roughness: 0.25 }), sx + 0.32, 1.40, 0.24, 12);

    if (kind === 'burger') {
      rbox(office, 0.62, 0.045, 0.42, 0.015, M('#22252e', { roughness: 0.35, metalness: 0.7 }), sx - 0.18, 1.055, 1.08);
    } else if (kind === 'pizza') {
      // Domed copper-trimmed artisan hearth oven on back counter
      const dome = new THREE.Mesh(PGEO(new THREE.SphereGeometry(0.36, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2)), M('#b86b43', { roughness: 0.32, metalness: 0.68 }));
      dome.position.set(sx - 0.18, 1.055, 0.98);
      dome.castShadow = true;
      office.add(dome);
      box(office, 0.22, 0.12, 0.05, coveMat, sx - 0.18, 1.06, 1.31, false);
    } else {
      // Brushed brass ramen broth kettle + stacked bowls
      cyl(office, 0.16, 0.17, 0.24, brassMat, sx - 0.22, 1.055, 1.05, 18);
      cyl(office, 0.09, 0.06, 0.08, M('#232732', { roughness: 0.35 }), sx + 0.08, 1.055, 0.98, 14);
    }
    const dish = food(kind);
    dish.scale.setScalar(1.35);
    dish.position.set(sx + 0.32, 1.058, 1.18);
    office.add(dish);
    spots.push({ kind, x: sx, z: 2.05 });
  });

  // Sleek Matte-Black Glass-Front Craft Beverage Cooler (replaces boxy blue vending machine!)
  const vx = W - 0.95;
  rbox(office, 1.05, 2.08, 0.74, 0.035, M('#191c24', { roughness: 0.34, metalness: 0.55 }), vx, 0, 0.62);
  box(office, 0.88, 1.72, 0.56, M('#232836', { roughness: 0.5 }), vx, 0.20, 0.66);
  box(office, 0.84, 0.02, 0.04, coveMat, vx, 1.88, 0.86, false);
  const canCols = ['#2a9d8f', '#e76f51', '#e9c46a', '#457b9d', '#8ab17d'];
  for (let sh = 0; sh < 4; sh++) {
    const sy = 0.34 + sh * 0.40;
    box(office, 0.84, 0.022, 0.46, M('#cfd6e2', { roughness: 0.3, metalness: 0.7 }), vx, sy, 0.70);
    for (let c = 0; c < 5; c++) {
      cyl(office, 0.036, 0.036, 0.13, M(canCols[(sh + c) % canCols.length], { roughness: 0.25, metalness: 0.5 }), vx - 0.30 + c * 0.15, sy + 0.022, 0.76, 10);
    }
  }
  box(office, 0.88, 1.72, 0.03, clearGlass, vx, 0.20, 0.98, false).renderOrder = 2;
  cyl(office, 0.012, 0.012, 0.48, brassMat, vx + 0.38, 0.86, 1.02, 8);
  spots.push({ kind: 'soda', x: vx, z: 1.85 });

  // Gleaming Chrome Espresso & Pour-Over Coffee Island along right counter
  const espZ = Math.min(4.3, D * 0.33);
  const esp = new THREE.Group();
  esp.position.set(W - 0.85, 0, espZ);
  esp.rotation.y = -Math.PI / 2;
  office.add(esp);
  rbox(esp, 2.05, 0.94, 0.72, 0.03, FLUTED_OAK_MAT, 0, 0, 0);
  rbox(esp, 2.15, 0.06, 0.80, 0.02, MARBLE_MAT, 0, 0.94, 0);
  const chromeMat = M('#dfe5ee', { roughness: 0.14, metalness: 0.92 });
  // Dual-group La Marzocco style chrome & walnut espresso machine
  rbox(esp, 0.68, 0.42, 0.42, 0.03, chromeMat, -0.35, 1.0, -0.04);
  rbox(esp, 0.64, 0.06, 0.38, 0.02, walnutDark, -0.35, 1.41, -0.04);
  cyl(esp, 0.015, 0.012, 0.18, brassMat, -0.52, 1.04, 0.20, 8);
  cyl(esp, 0.015, 0.012, 0.18, brassMat, -0.18, 1.04, 0.20, 8);
  // Twin matte-black conical burr grinders + stacked ceramic cups
  cyl(esp, 0.08, 0.09, 0.26, mullionM, 0.26, 1.0, -0.06, 14);
  cyl(esp, 0.095, 0.06, 0.16, clearGlass, 0.26, 1.26, -0.06, 14);
  cyl(esp, 0.08, 0.09, 0.24, mullionM, 0.50, 1.0, -0.06, 14);
  cyl(esp, 0.05, 0.04, 0.14, M('#f7f4ee', { roughness: 0.3 }), 0.78, 1.0, 0.06, 12);
  spots.push({ kind: 'coffee', x: W - 1.85, z: espZ });

  // Bistro Dining Zone: Round Carrara Marble Café Tables with Cordless Warm Brass Lamps
  const lampGlow = BMAT(new THREE.MeshStandardMaterial({ color: '#fff3d6', emissive: '#ffb85c', emissiveIntensity: 0.8, roughness: 0.25 }));
  themeRefs.lamps.push(lampGlow);
  const seats = [];
  const bistroRows = D > 14.5 ? [D * 0.40, D * 0.40 + 2.55] : [D * 0.44];
  bistroRows.forEach((tz, ri) => {
    [0, 1].forEach((ci) => {
      const tx = X1 + 2.35 + ci * 2.95 + (ri % 2) * 0.25;
      cyl(office, 0.54, 0.54, 0.042, MARBLE_MAT, tx, 0.72, tz, 28, false);
      cyl(office, 0.545, 0.545, 0.016, brassMat, tx, 0.708, tz, 28, false);
      cyl(office, 0.038, 0.045, 0.70, mullionM, tx, 0.02, tz, 14);
      cyl(office, 0.24, 0.26, 0.025, mullionM, tx, 0, tz, 20);
      // Tiny cordless warm brass table lamp
      cyl(office, 0.035, 0.042, 0.015, brassMat, tx, 0.762, tz, 12);
      cyl(office, 0.01, 0.012, 0.11, brassMat, tx, 0.775, tz, 8);
      const miniShade = new THREE.Mesh(PGEO(new THREE.ConeGeometry(0.068, 0.065, 16)), lampGlow);
      miniShade.position.set(tx, 0.89, tz);
      office.add(miniShade);

      [[-0.44, -0.52, 0.55], [0.44, -0.52, -0.55]].forEach(([dx, dz, rot]) => {
        bistroChair(office, tx + dx, tz + dz, rot, (ri + ci) % 2 ? '#344052' : '#4a3d38');
        seats.push({
          x: tx + dx * 0.88,
          z: tz + dz * 0.86,
          approachZ: tz - 1.22,
          plate: new THREE.Vector3(tx + dx * 0.42, 0.765, tz - 0.18),
          taken: null,
        });
      });
      bistroChair(office, tx, tz + 0.66, Math.PI, '#38414e');
    });
  });

  // Cozy Forest-Emerald Velvet Sectional Lounge Corner + Brushed Brass Arc Lamp
  const lz = D - 2.95, lx = W - 2.85;
  wovenRug(lx - 0.35, lz, 4.7, 3.2, '#ded6c7', '#b8ad9a', 0.82);
  const velvetM = M('#1f4e45', { roughness: 0.78 });
  const velvetDark = M('#183d36', { roughness: 0.82 });
  const sect = new THREE.Group();
  sect.position.set(lx + 0.85, 0, lz + 0.15);
  sect.rotation.y = -Math.PI / 2;
  office.add(sect);
  // Main sofa run + L-chaise return
  rbox(sect, 2.55, 0.36, 0.90, 0.09, velvetM, 0, 0.05, 0);
  rbox(sect, 2.55, 0.44, 0.24, 0.08, velvetDark, 0, 0.36, -0.33);
  rbox(sect, 0.92, 0.36, 1.55, 0.09, velvetM, 0.82, 0.05, 0.65);
  rbox(sect, 0.24, 0.34, 0.90, 0.07, velvetDark, -1.20, 0.32, 0);
  // Warm terracotta & oat bouclé accent pillows
  rbox(sect, 0.36, 0.26, 0.14, 0.05, M('#c76744', { roughness: 0.75 }), -0.78, 0.42, -0.14);
  rbox(sect, 0.34, 0.25, 0.14, 0.05, boucleM, 0.68, 0.42, -0.14);

  // Nested round walnut & marble coffee tables + bouclé pouf
  cyl(office, 0.48, 0.48, 0.04, walnutMid, lx - 0.65, 0.34, lz - 0.05, 24, false);
  cyl(office, 0.22, 0.26, 0.34, mullionM, lx - 0.65, 0, lz - 0.05, 16);
  cyl(office, 0.32, 0.32, 0.035, MARBLE_MAT, lx - 1.15, 0.41, lz + 0.35, 20, false);
  cyl(office, 0.14, 0.16, 0.41, brassMat, lx - 1.15, 0, lz + 0.35, 14);
  cyl(office, 0.28, 0.30, 0.34, boucleM, lx - 1.75, 0, lz - 0.55, 20);

  // Brushed-brass arc floor lamp with warm glowing opal globe
  cyl(office, 0.18, 0.20, 0.04, MARBLE_MAT, W - 0.85, 0, lz - 1.35, 18);
  cyl(office, 0.018, 0.022, 1.85, brassMat, W - 0.85, 0.04, lz - 1.35, 10);
  const arcArm = cyl(office, 0.014, 0.016, 0.95, brassMat, W - 1.22, 1.78, lz - 1.05, 10);
  arcArm.rotation.z = 0.78; arcArm.rotation.y = -0.6;
  const globe = new THREE.Mesh(PGEO(new THREE.SphereGeometry(0.14, 18, 14)), lampGlow);
  globe.position.set(W - 1.54, 1.98, lz - 0.78);
  office.add(globe);

  plantFiddle(office, W - 0.72, D - 0.75, 1.25, '#252934');
  plantMonstera(office, X1 + 0.8, D - 0.75, 1.05);

  size.spots = spots;
  size.dining = seats;

  // 8. Zone 4: Team Neighborhood Pods & Agent Workstations
  const seatAt = (a, x, z, aisle, opts = {}) => {
    const p = person(a.id, !!opts.boss);
    p.root.position.set(x, 0, z - 0.60);
    office.add(p.root);

    chair(office, x, z - 0.63, 0, {
      seat: opts.boss ? '#8c4b2b' : '#2e3340',
      back: opts.boss ? '#733b20' : '#232732',
      tall: !!opts.boss,
      brass: !!opts.boss,
    });

    const dsk = workstationDesk(office, x, z, opts.w ?? 1.70, opts.teamColor, !!opts.boss);
    if (dsk.lampMat) themeRefs.lamps.push(dsk.lampMat);

    const side = aisle < x ? -1 : 1;
    const screen = dualMonitors(office, x - side * 0.42, z - 0.02, x + side * 0.05, z - 0.60, side, !!opts.boss);

    // Space-gray wireless keyboard, mouse, ceramic mug & desk detail
    rbox(office, 0.36, 0.012, 0.12, 0.005, M('#c8ced8', { roughness: 0.3, metalness: 0.6 }), x - 0.06, 0.774, z - 0.14, { persist: true });
    rbox(office, 0.065, 0.016, 0.10, 0.008, M('#c8ced8', { roughness: 0.3, metalness: 0.6 }), x + 0.22, 0.774, z - 0.14, { persist: true });
    cyl(office, 0.042, 0.036, 0.095, M(opts.boss ? '#222630' : '#f7f4ee', { roughness: 0.3 }), x + side * 0.58, 0.772, z - 0.06, 12);

    if (opts.boss) {
      // Brushed-brass executive nameplate on desk front
      rbox(office, 0.42, 0.085, 0.045, 0.01, brassMat, x + 0.58, 0.778, z + 0.28, { persist: true });
    } else if (Math.abs(Math.round(x * 10)) % 2 === 0) {
      // Mini desk succulent
      cyl(office, 0.045, 0.038, 0.07, M('#e6dfd3', { roughness: 0.5 }), x - side * 0.64, 0.772, z + 0.14, 10);
      const suc = new THREE.Mesh(LEAF_GEO, M('#4d8c5a', { roughness: 0.5 }));
      suc.scale.set(0.32, 0.26, 0.32);
      suc.position.set(x - side * 0.64, 0.86, z + 0.14);
      office.add(suc);
    }

    const tag = document.createElement('div');
    tag.className = 'o3tag';
    tag.tabIndex = 0;
    tag.setAttribute('role', 'button');
    const st = {
      id: a.id, name: a.name, title: a.title || 'delegates', team: a.team || '',
      p, screen, statusLed: dsk.statusLed, tag,
      home: new THREE.Vector3(x, 0, z - 0.60),
      aisle,
      deskTop: new THREE.Vector3(x + side * 0.42, 0.774, z - 0.06),
      mode: 'sit', path: [], boss: !!opts.boss,
      t: Math.random() * 10, hovered: false, hasBub: false,
    };
    tag.addEventListener('click', () => go('Live'));
    tag.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') go('Live');
      else if (e.key === ' ') e.preventDefault();
    });
    tag.addEventListener('keyup', (e) => { if (e.key === ' ') go('Live'); });
    tag.addEventListener('pointerenter', () => { st.hovered = true; if (lastData) refreshTag(st, lastData); });
    tag.addEventListener('pointerleave', () => { st.hovered = false; if (lastData) refreshTag(st, lastData); });
    tagsEl.appendChild(tag);

    p.root.traverse((o) => { o.userData.agentId = a.id; });
    people.set(a.id, st);
    return st;
  };

  // Seat the Boss in the Executive Corner Suite
  seatAt({ id: 'boss', name: 'Boss', title: 'delegates' }, bx, bz, bx, { boss: true, w: 2.35 });

  // Seat all teams in Open-Plan Studio Neighborhood Pods
  let podZ = RD + 1.05;
  rows.forEach((row, ri) => {
    let podX = (openW - rowW[ri]) / 2;
    addLinearPendant(openW / 2, podZ + POD_D * 0.55, Math.min(openW - 2.4, Math.max(6, rowW[ri] * 0.82)));
    row.forEach((team) => {
      const members = data.agents.filter((a) => a.team === team);
      const cw = podW(team), pc = TEAM_COLOR[team] ?? TEAM_COLOR.Other;
      // Soft architectural woven zone rug tinted gently with TEAM_COLOR
      wovenRug(podX + cw / 2, podZ + POD_D / 2, cw + 0.25, POD_D, mix(pc, '#e8e1d5', 0.82), mix(pc, '#9e9589', 0.48), 0.9);

      // Low-profile architectural team monument badge at the front edge of the pod
      const monW = Math.min(cw - 0.2, 1.95);
      const monTex = canvasTex(512, 96, (g) => {
        g.fillStyle = '#181c26'; g.fillRect(0, 0, 512, 96);
        g.fillStyle = pc; g.fillRect(0, 0, 18, 96);
        g.fillStyle = '#f5f2eb'; g.font = '700 38px Inter, ui-sans-serif, system-ui, sans-serif';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(team.toUpperCase(), 264, 50);
      });
      const monGroup = new THREE.Group();
      monGroup.position.set(podX + cw / 2, 0.015, podZ + POD_D - 0.12);
      office.add(monGroup);
      rbox(monGroup, monW + 0.06, 0.045, 0.30, 0.012, mullionM, 0, 0, 0, { shadow: false });
      const monFace = new THREE.Mesh(BGEO(new THREE.PlaneGeometry(monW, 0.24)), texMat(monTex, { roughness: 0.35 }));
      monFace.rotation.x = -Math.PI / 2;
      monFace.position.y = 0.048;
      monGroup.add(monFace);

      members.forEach((a, i) => {
        const sx = podX + 0.325 + SEAT_W * (i + 0.5);
        seatAt(a, sx, podZ + 1.65, sx + (i % 2 ? 1 : -1) * 1.02, { teamColor: pc });
      });
      podX += cw + POD_GAP;
    });
    podZ += POD_D + 1.2;
  });

  // Front corner & studio perimeter plants
  plantFiddle(office, 0.72, D - 0.72, 1.25, '#ebe6dc');
  plantMonstera(office, openW - 0.75, RD + 0.75, 1.0);

  // 9. Strategic Interior Warm Point Lights (dramatic pools in Sunset & Midnight Crunch)
  const addWarmPool = (lx, ly, lz, dist) => {
    const pt = new THREE.PointLight('#ffbe78', 0.4, dist, 1.6);
    pt.position.set(lx, ly, lz);
    office.add(pt);
    themeRefs.pts.push(pt);
  };
  addWarmPool(BOSS_W * 0.5, 2.35, RD * 0.5, 11);
  addWarmPool(mx, 2.35, mz, 12);
  addWarmPool(openW * 0.5, 2.45, RD + (D - RD) * 0.48, 18);
  addWarmPool(X1 + LOUNGE_W * 0.5, 2.4, D * 0.38, 16);

  // Configure directional shadow frustum tightly around the HQ
  Object.assign(sun.shadow.camera, {
    left: -W * 0.72, right: W * 0.72, top: D * 1.35, bottom: -D * 1.35, near: 1, far: 95,
  });
  sun.shadow.camera.updateProjectionMatrix();

  applyTheme();
  resize();
  if (!userMoved) goToPreset(activePreset, true);
}

// ---------- widescreen camera framing & smooth damped view presets ----------
const camAnim = { active: false, pos: new THREE.Vector3(), target: new THREE.Vector3() };

function presetSpec(name) {
  if (name === 'exec') {
    return { x0: -0.3, x1: size.loungeX + 0.2, z0: -0.3, z1: size.rd + 1.0, y1: WALL_H, az: 0.22, polar: 0.90 };
  }
  if (name === 'studio') {
    return { x0: -0.2, x1: size.loungeX + 0.3, z0: size.rd - 0.3, z1: size.d + 0.2, y1: 2.2, az: 0.19, polar: 0.92 };
  }
  if (name === 'cafe') {
    return { x0: size.loungeX - 0.8, x1: size.w + 0.3, z0: -0.2, z1: size.d * 0.78, y1: WALL_H, az: -0.34, polar: 1.02 };
  }
  // 'all': Full HQ widescreen architectural framing (~82-88% horizontal fill, zero vertical clip)
  return { x0: -0.45, x1: size.w + 0.45, z0: -0.35, z1: size.d + 0.45, y1: WALL_H + 0.08, az: 0.22, polar: 0.94 };
}

function computePresetCamera(spec) {
  const savedPos = camera.position.clone();
  const savedTarget = controls.target.clone();

  const corners = [];
  for (const x of [spec.x0, spec.x1]) {
    for (const y of [-0.35, spec.y1]) {
      for (const z of [spec.z0, spec.z1]) corners.push(new THREE.Vector3(x, y, z));
    }
  }

  const dir = new THREE.Vector3(
    Math.sin(spec.polar) * Math.sin(spec.az),
    Math.cos(spec.polar),
    Math.sin(spec.polar) * Math.cos(spec.az)
  );
  const tgt = new THREE.Vector3((spec.x0 + spec.x1) / 2, spec.y1 * 0.32, (spec.z0 + spec.z1) / 2);

  const evalBounds = (dist) => {
    camera.position.copy(tgt).addScaledVector(dir, dist);
    camera.lookAt(tgt);
    camera.updateMatrixWorld();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const c of corners) {
      const p = c.clone().project(camera);
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    return { minX, maxX, minY, maxY };
  };

  // Refine target center in camera view plane so left/right & top/bottom margins balance symmetrically
  let guessDist = Math.max(spec.x1 - spec.x0, spec.z1 - spec.z0) * 1.4;
  for (let pass = 0; pass < 3; pass++) {
    const b = evalBounds(guessDist);
    const cx = (b.minX + b.maxX) * 0.5, cy = (b.minY + b.maxY) * 0.5;
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * guessDist;
    const halfW = halfH * camera.aspect;
    tgt.addScaledVector(right, cx * halfW * 0.85);
    tgt.addScaledVector(up, cy * halfH * 0.85);
  }

  let lo = 3, hi = 280;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    const b = evalBounds(mid);
    const fits = Math.max(Math.abs(b.minX), Math.abs(b.maxX)) <= 0.94 && b.maxY <= 0.90 && b.minY >= -0.90;
    if (fits) hi = mid; else lo = mid;
  }

  const goalPos = tgt.clone().addScaledVector(dir, hi);
  const goalTarget = tgt.clone();

  camera.position.copy(savedPos);
  controls.target.copy(savedTarget);
  camera.lookAt(controls.target);
  camera.updateMatrixWorld();
  return { pos: goalPos, target: goalTarget, dist: hi };
}

function setPresetPill(name) {
  el.querySelectorAll('[data-cam]').forEach((b) => b.classList.toggle('on', b.dataset.cam === name));
}

function goToPreset(name = 'all', instant = false) {
  if (!office) return;
  activePreset = name;
  setPresetPill(name);
  const { pos, target, dist } = computePresetCamera(presetSpec(name));
  if (name === 'all') {
    controls.minDistance = dist * 0.24;
    controls.maxDistance = dist * 1.45;
    userMoved = false;
  } else {
    userMoved = true;
  }
  if (instant || !canAnimate()) {
    camAnim.active = false;
    camera.position.copy(pos);
    controls.target.copy(target);
    controls.update();
  } else {
    camAnim.pos.copy(pos);
    camAnim.target.copy(target);
    camAnim.active = true;
  }
}

function zoom(factor) {
  camAnim.active = false;
  const off = camera.position.clone().sub(controls.target);
  off.setLength(THREE.MathUtils.clamp(off.length() * factor, controls.minDistance || 4, controls.maxDistance || 140));
  camera.position.copy(controls.target).add(off);
  userMoved = true;
  setPresetPill('');
}

el.querySelector('.o3ctl').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.dataset.cam) {
    goToPreset(btn.dataset.cam, false);
  } else if (btn.dataset.act === 'theme') {
    themeKey = THEME_ORDER[(THEME_ORDER.indexOf(themeKey) + 1) % THEME_ORDER.length];
    themePinned = true;
    try { localStorage.setItem('office3dTheme', themeKey); } catch {}
    applyTheme();
  } else if (btn.dataset.act === 'motion') {
    motionPaused = !motionPaused;
    try { localStorage.setItem('office3dPaused', motionPaused ? '1' : '0'); } catch {}
    syncMotionBtn();
  } else if (btn.dataset.z === 'in') {
    zoom(0.8);
  } else if (btn.dataset.z === 'out') {
    zoom(1.25);
  } else if (btn.dataset.z === 'reset') {
    goToPreset('all', false);
  }
});

// Modifier-only wheel zoom so regular vertical page scrolling never gets trapped
renderer.domElement.addEventListener('wheel', (e) => {
  if (!(e.ctrlKey || e.metaKey || e.shiftKey)) return;
  e.preventDefault();
  zoom(Math.exp(THREE.MathUtils.clamp(e.deltaY, -120, 120) * 0.0022));
}, { passive: false });

controls.addEventListener('start', () => {
  camAnim.active = false;
  userMoved = true;
  setPresetPill('');
});

function resize() {
  const w = el.clientWidth, h = el.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (!userMoved && office) goToPreset(activePreset || 'all', true);
}
new ResizeObserver(resize).observe(el);

// Offscreen & content-visibility lifecycle pausing (Modern Web Guidance)
let isOffscreen = false;
document.addEventListener('contentvisibilityautostatechange', (e) => {
  if (e.target === el || e.target?.contains?.(el)) isOffscreen = !!e.skipped;
}, { capture: true });
if ('IntersectionObserver' in window) {
  new IntersectionObserver((entries) => {
    for (const entry of entries) isOffscreen = !entry.isIntersecting;
  }, { rootMargin: '160px' }).observe(el);
}

// Click an agent avatar in 3D space to open the Live tab
const ray = new THREE.Raycaster(), down = new THREE.Vector2();
renderer.domElement.addEventListener('pointerdown', (e) => down.set(e.clientX, e.clientY));
renderer.domElement.addEventListener('click', (e) => {
  if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hit = ray.intersectObjects([...people.values()].map((p) => p.p.root), true)[0];
  if (hit) go('Live');
});

// ---------- agents walking, espresso breaks & café dining ----------
const lane = () => size.laneZ;
function walkTo(st, pts, done) {
  st.mode = 'walk';
  st.path = pts.map(([x, z]) => new THREE.Vector3(x, 0, z));
  st.done = done;
}
const later = (st, ms, fn) => { const trip = st.trip; setTimeout(() => st.trip === trip && fn(), ms); };

function leaveTable(st) {
  if (!st.seat) return [];
  const s = st.seat;
  st.seat = s.taken = null;
  if (st.plate) { office?.remove(st.plate); st.plate = null; }
  return [[s.x, s.approachZ], [size.loungeX + 0.95, s.approachZ]];
}

function headHome(st) {
  st.trip = (st.trip ?? 0) + 1;
  st.say = '';
  const pre = leaveTable(st), pos = pre.at(-1) ?? [st.p.root.position.x, st.p.root.position.z];
  const side = pos[0] > size.loungeX && pos[1] < lane() - 2.6
    ? [[size.loungeX + 0.95, pos[1]], [size.loungeX + 0.95, lane()]]
    : [[pos[0], lane()]];
  walkTo(st, [...pre, ...side, [st.aisle, lane()], [st.aisle, st.home.z], [st.home.x, st.home.z]], () => sitDown(st));
}

function eatAt(st, seat, from) {
  seat.taken = st;
  st.seat = seat;
  walkTo(st, [[size.loungeX + 0.95, from.z], [size.loungeX + 0.95, seat.approachZ], [seat.x, seat.approachZ], [seat.x, seat.z]], () => {
    st.mode = 'eat';
    st.p.root.position.set(seat.x, 0, seat.z);
    st.p.root.rotation.y = 0;
    st.say = st.foodKind === 'coffee' ? 'sip' : 'yum';
    if (st.food) {
      st.p.hand.remove(st.food);
      st.p.carry = false;
      st.plate = st.food;
      st.food = null;
      st.plate.position.copy(seat.plate);
      office.add(st.plate);
    }
    later(st, 8000 + Math.random() * 5000, () => headHome(st));
  });
}

function sitDown(st) {
  st.mode = 'sit';
  st.returning = false;
  st.trip = (st.trip ?? 0) + 1;
  st.p.root.position.copy(st.home);
  st.p.root.rotation.y = 0;
  if (st.food) {
    st.p.hand.remove(st.food);
    st.p.carry = false;
    const f = st.food;
    f.position.copy(st.deskTop);
    office.add(f);
    st.food = null;
    setTimeout(() => office?.remove(f), 20000);
  }
}

function wander() {
  if (!canAnimate() || document.hidden || isOffscreen || !el.isConnected || !office) return;
  const all = [...people.values()].filter((p) => !p.boss);
  const idle = all.filter((p) => p.state === 'idle' && p.mode === 'sit');
  if (!idle.length || all.filter((p) => p.mode !== 'sit').length >= 2 || Math.random() < 0.35) return;
  const st = idle[Math.floor(Math.random() * idle.length)];
  st.trip = (st.trip ?? 0) + 1;
  const others = all.filter((p) => p !== st);
  const out = [[st.aisle, st.home.z], [st.aisle, lane()]];

  if ((!others.length || Math.random() < 0.65) && size.spots.length) {
    const spot = size.spots[Math.floor(Math.random() * size.spots.length)];
    const via = [[size.loungeX + 0.95, lane()], [size.loungeX + 0.95, spot.z]];
    walkTo(st, [...out, ...via, [spot.x, spot.z]], () => {
      st.mode = 'stand';
      st.p.root.rotation.y = spot.kind === 'coffee' ? Math.PI / 2 : Math.PI;
      st.say = spot.kind === 'coffee' ? 'espresso!' : spot.kind + '!';
      later(st, 2800 + Math.random() * 2600, () => {
        st.say = '';
        st.foodKind = spot.kind;
        st.food = food(spot.kind);
        st.p.hand.add(st.food);
        st.p.carry = true;
        const free = size.dining.filter((d) => !d.taken);
        if (free.length && Math.random() < 0.62) eatAt(st, free[Math.floor(Math.random() * free.length)], spot);
        else headHome(st);
      });
    });
  } else if (others.length) {
    const o = others[Math.floor(Math.random() * others.length)];
    walkTo(st, [...out, [o.aisle, lane()], [o.aisle, o.home.z + 0.32]], () => {
      st.mode = 'stand';
      st.p.root.rotation.y = Math.atan2(o.home.x - o.aisle, 0);
      st.say = 'hi!';
      later(st, 3000 + Math.random() * 2800, () => headHome(st));
    });
  }
}
setInterval(wander, 3500);

// ---------- render loop & 2-pass screen-space nameplate de-crowding ----------
const timer = new THREE.Timer(), v = new THREE.Vector3();
const SCREEN_STATE = {
  on: ['#3ee08f', 1.25],
  ask: ['#ffb020', 1.15],
  idle: ['#4b6694', 0],
};
const visTags = [];

function tick() {
  requestAnimationFrame(tick);
  timer.update();
  if (!el.isConnected || document.hidden || isOffscreen || !office) return;
  const dt = Math.min(timer.getDelta(), 0.05), now = timer.getElapsed();
  const anim = canAnimate();

  if (camAnim.active) {
    const k = 1 - Math.exp(-dt * 6.8);
    camera.position.lerp(camAnim.pos, k);
    controls.target.lerp(camAnim.target, k);
    if (camera.position.distanceTo(camAnim.pos) < 0.018 && controls.target.distanceTo(camAnim.target) < 0.018) {
      camera.position.copy(camAnim.pos);
      controls.target.copy(camAnim.target);
      camAnim.active = false;
    }
  }

  controls.update();

  const idleInt = THEMES[themeKey].idleScr;
  const cw = el.clientWidth, ch = el.clientHeight;
  visTags.length = 0;

  for (const st of people.values()) {
    if (anim) st.t += dt;
    const p = st.p;
    if (st.mode === 'walk') {
      if (anim) {
        const target = st.path[0];
        if (!target) { st.mode = 'stand'; posePerson(p, 'stand', st.state, st.t); st.done?.(); continue; }
        v.subVectors(target, p.root.position).setY(0);
        const d = v.length(), step = WALK * dt;
        if (d <= step) { p.root.position.x = target.x; p.root.position.z = target.z; st.path.shift(); }
        else { v.multiplyScalar(step / d); p.root.position.add(v); p.root.rotation.y = Math.atan2(v.x, v.z); }
      }
      posePerson(p, 'walk', st.state, st.t);
    } else {
      posePerson(p, st.mode, st.state, st.t);
    }

    const [col, baseK] = SCREEN_STATE[st.state] ?? SCREEN_STATE.idle;
    const scrK = st.state === 'idle' ? idleInt : (st.state === 'on' && anim ? baseK * (0.85 + 0.15 * Math.sin(now * 8 + st.t)) : baseK);
    st.screen.emissive.set(col);
    st.screen.emissiveIntensity = scrK;
    if (st.statusLed) {
      st.statusLed.emissive.set(col);
      st.statusLed.emissiveIntensity = st.state === 'idle' ? idleInt * 0.6 : scrK * 0.9;
    }

    // Project 3D anchor above head into screen coordinates
    v.copy(p.root.position);
    v.y = st.mode === 'sit' || st.mode === 'eat' ? 1.62 : 1.78;
    v.project(camera);
    const vis = v.z < 1 && Math.abs(v.x) < 1.08 && Math.abs(v.y) < 1.08;
    st.tag.style.display = vis ? '' : 'none';
    if (vis) {
      const prio = st.hovered ? 4 : st.state === 'ask' ? 3 : st.state === 'on' ? 2 : st.hasBub ? 1 : 0;
      visTags.push({
        st,
        x: ((v.x + 1) * 0.5) * cw,
        y: ((1 - v.y) * 0.5) * ch,
        z: v.z,
        prio,
      });
    }
  }

  // 2-pass screen-space collision repulsion so adjacent nameplates never pile up
  visTags.sort((a, b) => b.y - a.y || b.prio - a.prio);
  const minX = 62, padX = 34, padTop = 36, padBot = 16;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < visTags.length; i++) {
      const a = visTags[i];
      for (let j = i + 1; j < visTags.length; j++) {
        const b = visTags[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const minY = (a.st.hasBub || b.st.hasBub) ? 34 : 22;
        if (Math.abs(dx) < minX && Math.abs(dy) < minY) {
          const pushY = (minY - Math.abs(dy)) + 1.5;
          // Push upper/further badge upward while keeping the frontmost anchor stable
          if (b.y <= a.y) b.y -= pushY * 0.85;
          else a.y -= pushY * 0.85;
          const pushX = (minX - Math.abs(dx)) * 0.18 * (dx >= 0 ? 1 : -1);
          b.x += pushX;
          a.x -= pushX;
        }
      }
    }
    for (const item of visTags) {
      item.x = THREE.MathUtils.clamp(item.x, padX, Math.max(padX, cw - padX));
      item.y = THREE.MathUtils.clamp(item.y, padTop, Math.max(padTop, ch - padBot));
    }
  }

  for (const item of visTags) {
    item.st.tag.style.transform = `translate3d(${Math.round(item.x)}px, ${Math.round(item.y)}px, 0) translate(-50%, -100%)`;
    item.st.tag.style.zIndex = item.st.hovered ? '35' : String(10 + item.prio * 3);
  }

  renderer.render(scene, camera);
}

// ---------- HUD tag formatting (eliminates idle "zzz" clutter) ----------
function refreshTag(st, data, byIdMap) {
  const byId = byIdMap ?? new Map(data.agents.map((a) => [a.id, a]));
  const a = st.boss ? { ...data.boss, name: 'Boss', title: 'delegates' } : byId.get(st.id);
  if (!a) return;
  st.state = a.state;
  st.name = a.name;
  st.title = a.title;
  if (a.state !== 'idle' && st.mode !== 'sit' && !st.returning) {
    st.returning = true;
    headHome(st);
  }

  let bubText = '';
  if (st.mode === 'sit') {
    if (a.state === 'on' || a.state === 'ask') bubText = a.say || (a.state === 'ask' ? '? needs you' : 'working…');
    else if (a.say && a.say !== 'zzz') bubText = a.say; // e.g. "2 in queue"
    else if (st.hovered) bubText = a.title || 'Ready';
  } else {
    bubText = st.say || (st.hovered ? a.title : '');
  }

  st.hasBub = !!bubText;
  const bubCls = st.mode === 'sit' ? '' : 'say';
  const curHtml = a.state === 'on' && st.mode === 'sit' ? '<i class="cur"></i>' : '';
  const html = `${bubText ? `<div class="bub ${bubCls}"><span>${esc(bubText)}${curHtml}</span></div>` : ''}` +
    `<div class="pl"><i class="sdot" aria-hidden="true"></i><span>${esc(a.name)}</span></div>`;

  if (st.html !== html) {
    st.html = html;
    st.tag.innerHTML = html;
  }
  const cls = `o3tag ${st.mode === 'sit' ? a.state : 'away'}`;
  if (st.cls !== cls) {
    st.cls = cls;
    st.tag.className = cls;
  }
  const summary = `${a.name} (${a.title})${a.say && a.say !== 'zzz' ? ' — ' + a.say : ''}`;
  st.tag.title = summary;
  st.tag.setAttribute('aria-label', `${summary}. Open Live view`);
}

function update(data) {
  lastData = data;
  if (data.stats) { dash.stats = data.stats; drawDash(data.stats); }
  const sig = JSON.stringify([data.agents.map((a) => [a.id, a.team]), Object.keys(TEAM_COLOR)]);
  if (sig !== roster) { roster = sig; build(data); }
  const byId = new Map(data.agents.map((a) => [a.id, a]));
  for (const st of people.values()) refreshTag(st, data, byId);
}

// Refresh walking/break bubbles periodically while visible
setInterval(() => {
  if (lastData && el.isConnected && !document.hidden && !isOffscreen) update(lastData);
}, 400);

function syncAppTheme(isDark) {
  if (themePinned) return;
  const next = isDark ? 'night' : 'day';
  if (themeKey !== next) { themeKey = next; applyTheme(); }
}

try {
  if (!renderer.getContext()) throw new Error('no WebGL');
  syncMotionBtn();
  window.Office3D = { el, update, syncAppTheme };
  tick();
  render();
} catch (e) {
  console.warn('3D office unavailable, using the pixel office', e);
  office3dFailed = true;
  render();
}
