// A live Three.js workplace with department studios, glass offices and a café.
// Uses globals from index.html: TEAM_COLOR, SPR, PALS, avatarLook, go, render, office3dFailed.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createFloorPlan, corridorRoute } from './office-layout.js';

const WALL_H = 3.2, WALK = 2.2;
const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const appStyle = getComputedStyle(document.documentElement);
const theme = Object.fromEntries(['bg', 'card', 'ink', 'mute', 'line', 'acc', 'accbg', 'warn', 'ok'].map(
  name => [name, appStyle.getPropertyValue(`--${name}`).trim()]
));

// ---------- helpers ----------
const BOX = new THREE.BoxGeometry(1, 1, 1);
const mats = new Map();
function M(color, o = {}) {
  const key = color + JSON.stringify(o);
  if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o }));
  return mats.get(key);
}
// Box with its bottom at y. `m` is a colour, a material, or an array of six materials.
function box(parent, w, h, d, m, x, y, z) {
  const mesh = new THREE.Mesh(BOX, typeof m === 'string' ? M(m) : m);
  mesh.scale.set(w, h, d); mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh); return mesh;
}
function cyl(parent, rt, rb, h, color, x, y, z, seg = 16) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), typeof color === 'string' ? M(color) : color);
  mesh.position.set(x, y + h / 2, z); mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh); return mesh;
}
function canvasTex(w, h, draw, { repeat, smooth } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (!smooth) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestMipmapLinearFilter; }
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  t.anisotropy = 4;
  return t;
}
// Pixel sprite from the 2D office (SPR/PALS) as a texture, so 3D props match the pixel art.
function spriteTex(name, pal = {}, bg) {
  const rows = SPR[name], p = { ...PALS[name], ...pal };
  return canvasTex(rows[0].length, rows.length, (g, w, h) => {
    if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
    rows.forEach((row, y) => [...row].forEach((ch, x) => { const f = p[ch]; if (f && f[0] !== '.') { g.fillStyle = f; g.fillRect(x, y, 1, 1); } }));
  });
}
const texMat = (t, o = {}) => new THREE.MeshStandardMaterial({ map: t, roughness: 0.9, ...o });
const faces = (side, front) => [side, side, side, side, front, side]; // +z is the front face
function plane(parent, w, d, m, x, z, y = 0.01) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m);
  mesh.rotation.x = -Math.PI / 2; mesh.position.set(x, y, z); mesh.receiveShadow = true;
  parent.add(mesh); return mesh;
}
function label(text, bg, fg = '#fff', w = 256) {
  return canvasTex(w, 64, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, 64);
    g.fillStyle = fg; g.font = '700 30px ui-monospace, Menlo, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text.toUpperCase(), w / 2, 34, w - 16);
  }, { smooth: true });
}
const mix = (a, b, t) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();

// ---------- props ----------
function plant(parent, x, z, s = 1) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(s); parent.add(g);
  cyl(g, 0.22, 0.17, 0.38, '#c8673a', 0, 0, 0);
  cyl(g, 0.2, 0.2, 0.03, '#4a3020', 0, 0.36, 0);
  const leaf = M('#4a8c50', { flatShading: true }), leaf2 = M('#6aa86e', { flatShading: true });
  [[0, 0.75, 0, 0.3, leaf], [0.16, 0.6, 0.08, 0.22, leaf2], [-0.15, 0.62, -0.05, 0.22, leaf2], [0.02, 0.98, 0.04, 0.2, leaf2]].forEach(([lx, ly, lz, r, m]) => {
    const b = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), m); b.position.set(lx, ly, lz); b.castShadow = true; g.add(b);
  });
  return g;
}
function chair(parent, x, z, rot, seat = '#3f3f46', back = '#55555e', tall = false) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot; parent.add(g);
  cyl(g, 0.25, 0.25, 0.04, '#2a2438', 0, 0.02, 0, 5);
  cyl(g, 0.03, 0.03, 0.36, '#3a3346', 0, 0.06, 0, 8);
  box(g, 0.52, 0.09, 0.5, seat, 0, 0.42, 0);
  box(g, 0.52, tall ? 0.85 : 0.55, 0.08, back, 0, 0.5, -0.24);
  return g;
}
function desk(parent, x, z, w, wood) {
  const g = new THREE.Group(); g.position.set(x, 0, z); parent.add(g);
  box(g, w, 0.07, 0.8, wood.top, 0, 0.7, 0);
  box(g, 0.07, 0.7, 0.74, wood.side, -w / 2 + 0.06, 0, 0);
  box(g, 0.07, 0.7, 0.74, wood.side, w / 2 - 0.06, 0, 0);
  box(g, w - 0.2, 0.45, 0.04, wood.side, 0, 0.22, 0.34); // modesty panel facing the camera
  return g;
}
function monitor(parent, x, z, faceX, faceZ) {
  const g = new THREE.Group(); g.position.set(x, 0.77, z); g.rotation.y = Math.atan2(faceX - x, faceZ - z); parent.add(g);
  box(g, 0.26, 0.025, 0.18, '#2a2438', 0, 0, 0);
  box(g, 0.05, 0.22, 0.05, '#3a3346', 0, 0.02, -0.03);
  const screen = new THREE.MeshStandardMaterial({ color: '#1c1a2a', emissive: '#000000', roughness: 0.4 });
  box(g, 0.66, 0.42, 0.05, faces(M('#2a2438'), screen), 0, 0.2, 0);
  return screen;
}
// Food: on stall counters, in hands, and on desks.
function food(kind) {
  const g = new THREE.Group();
  if (kind === 'burger') {
    cyl(g, 0.12, 0.11, 0.05, '#e8a64a', 0, 0, 0);
    cyl(g, 0.13, 0.13, 0.04, '#6e3a1e', 0, 0.05, 0);
    cyl(g, 0.135, 0.135, 0.015, '#6aa86e', 0, 0.09, 0);
    box(g, 0.2, 0.012, 0.2, '#f2c94c', 0, 0.1, 0);
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M('#e8a64a'));
    top.scale.y = 0.7; top.position.y = 0.11; top.castShadow = true; g.add(top);
  } else if (kind === 'pizza') {
    const slice = cyl(g, 0.2, 0.2, 0.03, '#f2c36b', 0, 0, 0, 3); slice.rotation.y = Math.PI / 6;
    cyl(g, 0.03, 0.03, 0.035, '#c0392b', 0.05, 0.002, 0.02, 10); cyl(g, 0.025, 0.025, 0.035, '#c0392b', -0.06, 0.002, -0.02, 10);
  } else if (kind === 'noodles') {
    cyl(g, 0.14, 0.08, 0.11, '#fffdf8', 0, 0, 0);
    cyl(g, 0.141, 0.141, 0.025, '#c0392b', 0, 0.07, 0);
    cyl(g, 0.12, 0.12, 0.02, '#f2d27a', 0, 0.095, 0);
    const a = box(g, 0.012, 0.012, 0.3, '#8a5a33', 0.03, 0.12, 0); a.rotation.x = -0.5;
    const b = box(g, 0.012, 0.012, 0.3, '#8a5a33', 0.06, 0.12, 0); b.rotation.x = -0.5;
  } else {
    cyl(g, 0.05, 0.05, 0.15, '#d0473c', 0, 0, 0, 12);
    cyl(g, 0.051, 0.051, 0.04, '#fffdf8', 0, 0.06, 0, 12);
  }
  return g;
}

// Architectural details use actual geometry so they remain legible while orbiting.
function wallSign(parent, text, x, y, z, width, color = theme.ink) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 5), texMat(label(text, color, theme.card, 512)));
  mesh.position.set(x, y, z); parent.add(mesh);
}
function pendant(parent, x, z, width = 2.5) {
  for (const dx of [-width * .36, width * .36]) cyl(parent, .012, .012, .65, '#59665f', x + dx, 2.55, z, 6);
  box(parent, width, .09, .18, theme.ink, x, 2.5, z);
  box(parent, width - .08, .025, .13, M('#fff7da', { emissive: '#ffe5ac', emissiveIntensity: 1.3 }), x, 2.48, z);
}
function sofaSet(parent, x, z, color, rotation = 0) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotation; parent.add(g);
  box(g, 2.7, .2, .95, theme.ink, 0, .12, 0);
  box(g, 2.7, .48, .22, color, 0, .38, -.38);
  for (const dx of [-.89, 0, .89]) box(g, .85, .22, .74, color, dx, .32, .07);
  for (const dx of [-1.35, 1.35]) box(g, .18, .38, .95, color, dx, .3, 0);
  box(g, .4, .38, .15, '#e8d5b9', -.84, .49, -.19).rotation.z = .18;
  box(g, .4, .38, .15, '#bc795c', .84, .49, -.19).rotation.z = -.18;
}
function bookshelf(parent, x, z, width = 2.2) {
  box(parent, width, 1.9, .34, '#815c47', x, 0, z);
  for (let row = 0; row < 3; row++) {
    box(parent, width - .12, .48, .06, theme.ink, x, .13 + row * .57, z + .19);
    for (let i = 0; i < 7; i++) box(parent, .11, .24 + (i % 3) * .07, .18, ['#d2b286', '#8da49b', '#b77359', '#e8e1d2'][i % 4], x - width * .4 + i * width * .12, .15 + row * .57, z + .23);
  }
}

// ---------- people ----------
function faceTex(look) {
  return canvasTex(8, 8, (g) => {
    const px = (c, x, y, w = 1, h = 1) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
    px(look.skin, 0, 0, 8, 8);
    px(look.style === 2 ? new THREE.Color(look.shirt).multiplyScalar(0.85).getStyle() : look.hair, 0, 0, 8, look.style === 2 ? 2 : 1);
    if (look.style !== 2) { px(look.hair, 0, 1, 2, 1); px(look.hair, 6, 1, 2, 1); }
    px('#1c1420', 2, 3, 1, 2); px('#1c1420', 5, 3, 1, 2);
    if (look.glasses) { g.strokeStyle = '#3b6ea5'; g.lineWidth = 1; g.strokeRect(1.5, 2.5, 2, 3); g.strokeRect(4.5, 2.5, 2, 3); }
    px(mix('#e0705a', '#ffffff', 0.35), 1, 5); px(mix('#e0705a', '#ffffff', 0.35), 6, 5);
    px('#9c4436', 3, 6, 2, 1);
  });
}
function person(id) {
  const look = avatarLook(id);
  const root = new THREE.Group();
  const skin = M(look.skin), shirt = M(look.shirt), pants = M('#2f3046'), hair = M(look.style === 2 ? mix(look.shirt, '#000', 0.15) : look.hair);
  const leg = (sx) => {
    const p = new THREE.Group(); p.position.set(sx, 0.62, 0); root.add(p);
    box(p, 0.17, 0.56, 0.2, pants, 0, -0.56, 0);
    box(p, 0.18, 0.08, 0.26, '#1c1420', 0, -0.62, 0.03);
    return p;
  };
  const arm = (sx) => {
    const p = new THREE.Group(); p.position.set(sx, 1.08, 0); root.add(p);
    box(p, 0.13, 0.4, 0.15, shirt, 0, -0.4, 0);
    box(p, 0.12, 0.1, 0.13, skin, 0, -0.5, 0);
    return p;
  };
  const legL = leg(-0.11), legR = leg(0.11), armL = arm(-0.31), armR = arm(0.31);
  box(root, 0.46, 0.5, 0.28, shirt, 0, 0.6, 0);
  box(root, 0.47, 0.06, 0.29, '#1c1420', 0, 0.6, 0); // belt
  box(root, 0.16, 0.06, 0.02, '#fffdf8', 0, 1.04, 0.14); // collar
  const head = new THREE.Group(); head.position.y = 1.1; root.add(head);
  box(head, 0.44, 0.42, 0.4, faces(skin, texMat(faceTex(look))), 0, 0, 0);
  box(head, 0.48, 0.12, 0.44, hair, 0, 0.38, -0.01);
  box(head, 0.48, look.style === 1 ? 0.55 : 0.3, 0.08, hair, 0, look.style === 1 ? -0.15 : 0.1, -0.22);
  box(head, 0.06, look.style === 1 ? 0.45 : 0.18, 0.4, hair, -0.24, look.style === 1 ? -0.05 : 0.22, -0.01);
  box(head, 0.06, look.style === 1 ? 0.45 : 0.18, 0.4, hair, 0.24, look.style === 1 ? -0.05 : 0.22, -0.01);
  if (look.style === 2) box(head, 0.46, 0.04, 0.18, hair, 0, 0.38, 0.28); // cap brim
  const hand = new THREE.Group(); hand.position.set(0, -0.55, 0.12); armR.add(hand);
  return { root, legL, legR, armL, armR, head, hand };
}
function pose(p, sitting, t, typing) {
  if (sitting) {
    p.root.position.y = -0.17;
    p.legL.rotation.x = p.legR.rotation.x = -Math.PI / 2;
    const k = typing && !reduced ? Math.sin(t * 18) * 0.12 : 0;
    p.armL.rotation.x = -1.0 + k; p.armR.rotation.x = -1.0 - k;
  } else {
    p.root.position.y = 0;
    const s = Math.sin(t * 9) * 0.6;
    p.legL.rotation.x = s; p.legR.rotation.x = -s;
    p.armL.rotation.x = -s * 0.8; p.armR.rotation.x = p.carry ? -0.9 : s * 0.8;
    p.root.position.y = Math.abs(Math.cos(t * 9)) * 0.04;
  }
}
function standStill(p) {
  p.root.position.y = 0;
  p.legL.rotation.x = p.legR.rotation.x = 0;
  p.armL.rotation.x = 0; p.armR.rotation.x = p.carry ? -0.9 : 0;
}

// ---------- wall dashboard ----------
const dash = { tex: null, g: null, key: '', stats: null };
function drawDash(st) {
  const key = JSON.stringify(st);
  if (!dash.g || key === dash.key) return;
  dash.key = key;
  const g = dash.g;
  g.fillStyle = theme.ink; g.fillRect(0, 0, 512, 256);
  g.fillStyle = theme.acc; g.font = '600 18px ui-monospace, Menlo, monospace'; g.textAlign = 'left';
  g.fillText('Today at the office', 22, 34);
  g.fillStyle = theme.ok; g.beginPath(); g.arc(480, 28, 6, 0, 7); g.fill();
  const cells = [['Tasks done', st.done], ['Running now', st.running], ['Waiting on you', st.questions], ['Spend today', st.cost]];
  cells.forEach(([lab, val], i) => {
    const x = 22 + (i % 2) * 246, y = 54 + Math.floor(i / 2) * 100;
    g.fillStyle = '#352a39'; g.beginPath(); g.roundRect(x, y, 232, 88, 10); g.fill();
    g.fillStyle = theme.line; g.font = '500 15px ui-sans-serif, system-ui, sans-serif'; g.fillText(lab, x + 14, y + 26);
    g.fillStyle = theme.card; g.font = '700 38px ui-sans-serif, system-ui, sans-serif'; g.fillText(String(val), x + 14, y + 68);
  });
  if (dash.tex) dash.tex.needsUpdate = true;
}

// ---------- scene ----------
const webgl = (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } })();
if (!webgl) { office3dFailed = true; render(); throw new Error('3D office needs WebGL2; using the pixel office'); }
const el = document.createElement('div'); el.className = 'o3view';
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
el.appendChild(renderer.domElement);
const tagsEl = document.createElement('div'); tagsEl.className = 'o3tags'; el.appendChild(tagsEl);
el.insertAdjacentHTML('beforeend', `<div class="o3top"><div class="o3identity"><span class="o3eyebrow">SINGLE-FLOOR HEADQUARTERS</span><strong>The headquarters<span class="o3live">LIVE</span></strong></div><div class="o3tools"><label class="o3select"><span class="sr-only">Explore the office</span><select aria-label="Explore the office"><option value="">Entire office</option></select></label><button data-action="expand" aria-label="Expand office" title="Expand office">⛶</button></div></div><div class="o3bottom"><span class="o3hint">Drag to explore <span>·</span> Select a teammate to see their work</span><div class="o3ctl"><button data-z="plan" aria-label="Show perspective view" title="Show perspective view">3D</button><button data-z="in" aria-label="Zoom in" title="Zoom in">+</button><button data-z="out" aria-label="Zoom out" title="Zoom out">−</button><button data-z="reset" aria-label="Reset view" title="Reset view">↺</button></div></div>`);
const departmentViews = new Map();
function updateDepartmentMenu(teams) {
  const select = el.querySelector('select');
  const previous = select.value;
  select.innerHTML = '<option value="">Entire office</option>' + teams.map(team => `<option value="${esc(team)}">${esc(departmentViews.get(team)?.name ?? (team === 'Other' ? 'Operations' : team))}</option>`).join('');
  select.value = departmentViews.has(previous) ? previous : '';
}
el.querySelector('select').addEventListener('change', e => {
  const area = departmentViews.get(e.target.value);
  if (!area) { resetView(); return; }
  const direction = camera.position.clone().sub(controls.target).normalize();
  frameArea(area, direction);
  userMoved = true;
});
el.querySelector('[data-action="expand"]').addEventListener('click', e => {
  const expanded = el.classList.toggle('o3expanded');
  e.currentTarget.setAttribute('aria-label', expanded ? 'Exit expanded office' : 'Expand office');
  e.currentTarget.setAttribute('aria-pressed', String(expanded));
  resize();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && el.classList.contains('o3expanded')) el.querySelector('[data-action="expand"]').click();
});

const scene = new THREE.Scene();
scene.background = new THREE.Color(theme.bg);
const camera = new THREE.PerspectiveCamera(22, 2, 0.1, 400);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.enableZoom = false;
controls.minPolarAngle = 0.04; controls.maxPolarAngle = 1.25;
controls.minAzimuthAngle = -0.3; controls.maxAzimuthAngle = 1.5;
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

scene.add(new THREE.HemisphereLight('#fffaf3', '#907260', 2.0));
const sun = new THREE.DirectionalLight('#fff1d6', 3.2);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);

let office = null, size = { w: 30, d: 12 }, people = new Map(), roster = '', userMoved = false, lastData = null;

function build(data) {
  if (office) {
    scene.remove(office);
    const shared = new Set(mats.values()), disposed = new Set();
    office.traverse(o => {
      if (o.geometry && o.geometry !== BOX) o.geometry.dispose();
      for (const material of (Array.isArray(o.material) ? o.material : [o.material])) {
        if (!material || shared.has(material) || disposed.has(material)) continue;
        for (const texture of [material.map, material.emissiveMap]) {
          if (texture && !disposed.has(texture)) { texture.dispose(); disposed.add(texture); }
        }
        material.dispose(); disposed.add(material);
      }
    });
  }
  for (const p of people.values()) { p.trip = (p.trip ?? 0) + 1; p.tag.remove(); }
  departmentViews.clear();
  people = new Map();
  office = new THREE.Group(); scene.add(office);

  const plan = createFloorPlan(data.agents);
  const { width: W, depth: D, rooms, teams, amenities } = plan;
  size = { w: W, d: D, plan };
  const trim = theme.ink, plaster = '#e8d9c6', oak = '#c39665';
  const stone = '#ebddca', plum = '#5b455d', clay = '#b77453';
  const glass = M('#e4d9e1', { transparent: true, opacity: .28, roughness: .18, depthWrite: false });
  const glassEdge = M('#b8a9b7', { transparent: true, opacity: .62, roughness: .18, depthWrite: false });
  const flooring = canvasTex(256, 256, g => {
    for (let row = 0; row < 16; row++) {
      g.fillStyle = ['#cdaa80', '#c6a27a', '#d2af85', '#cbaa81'][row % 4];
      g.fillRect(0, row * 16, 256, 16);
      g.fillStyle = '#b69571'; g.fillRect(0, row * 16, 256, 1);
      for (let x = (row % 3) * 41; x < 256; x += 128) g.fillRect(x, row * 16, 1, 16);
    }
  }, { repeat: [W / 6, D / 6], smooth: true });
  box(office, W + .5, .4, D + .5, trim, W / 2, -.42, D / 2);
  plane(office, W, D, texMat(flooring), W / 2, D / 2, 0);
  plane(office, 220, 220, new THREE.ShadowMaterial({ color: theme.ink, opacity: .16 }), W / 2, D / 2, -.44);
  // A stone circulation loop is the organizing structure of this floor.
  plane(office, 12, D - 6, M(stone), 15, (D + 6) / 2, .018);
  plane(office, 30, 1.7, M(stone), 15, 7, .02);
  plane(office, 4, D, M(stone), 32, D / 2, .02);
  plane(office, W, 5, M(theme.line), W / 2, D - 2.5, .02);
  const strip = M('#fff3d3', { emissive: '#ffdf9a', emissiveIntensity: .5 });
  for (const x of [9.25, 20.75]) plane(office, .055, D - 8, strip, x, (D + 6) / 2, .025);

  function wall(x, z, length, alongX, height = 2.5) {
    box(office, alongX ? length : .16, height, alongX ? .16 : length, plaster, x, 0, z);
    box(office, alongX ? length : .18, .07, alongX ? .18 : length, theme.line, x, height, z);
    box(office, alongX ? length : .19, .10, alongX ? .19 : length, trim, x, 0, z);
  }
  function glazing(x, z, length, alongX, height = 2.5) {
    // Give the exposed edges a stronger tint so the frameless panes still read in plan view.
    const pane = alongX
      ? [glassEdge, glassEdge, glassEdge, glassEdge, glass, glass]
      : [glass, glass, glassEdge, glassEdge, glassEdge, glassEdge];
    const mesh = box(office, alongX ? length : .04, height, alongX ? .04 : length, pane, x, .06, z);
    mesh.castShadow = false;
  }
  function roomFloor(x, z, w, d, color) {
    plane(office, w - .14, d - .14, M(color), x + w / 2, z + d / 2, .028);
  }
  function floorTitle(text, x, z, width, color = theme.ink) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 6), texMat(label(text, color, theme.card, 512)));
    mesh.rotation.x = -Math.PI / 2; mesh.position.set(x, .045, z); office.add(mesh);
  }
  function roundTable(x, z, radius = .8) {
    cyl(office, radius, radius, .08, '#e6d5b8', x, .74, z, 32);
    cyl(office, .16, .35, .74, trim, x, 0, z);
  }
  function deskSeat(agent, x, z, exit, boss = false) {
    const p = person(agent.id); p.root.position.set(x, 0, z - .62); office.add(p.root);
    chair(office, x, z - .73, 0, plum, '#705972', boss);
    desk(office, x, z, boss ? 2.5 : 1.85, { top: '#d3b695', side: trim });
    const screen = monitor(office, x - .32, z - .03, x, z - .62);
    box(office, .47, .025, .16, trim, x + .12, .77, z + .03);
    box(office, .23, .025, .32, theme.card, x + .65, .77, z + .04);
    cyl(office, .06, .05, .13, '#e5ba72', x + .63, .79, z - .19);
    const tag = document.createElement('button'); tag.type = 'button'; tag.className = 'o3tag';
    tag.addEventListener('click', () => go('Live')); tagsEl.appendChild(tag);
    const home = new THREE.Vector3(x, 0, z - .62);
    const st = { id: agent.id, name: agent.name, title: agent.title || 'Director', p, screen, tag, home, exit,
      deskTop: new THREE.Vector3(x + .5, .8, z), mode: 'sit', path: [], trail: [[home.x, home.z]], boss, t: Math.random() * 10 };
    p.root.traverse(o => { o.userData.agentId = agent.id; }); people.set(agent.id, st);
  }

  // North wing: three differently proportioned rooms, each entered from the cross-corridor.
  wall(W / 2, -.12, W + .3, true, WALL_H);
  for (let x = 1; x < W; x += 2.2) {
    box(office, 1.95, 2.25, .045, M('#efe2d3', { emissive: theme.accbg, emissiveIntensity: .25 }), x, .45, .01);
  }
  for (const x of [8.5, 20.5]) wall(x, 3, 6, false, 2.7);
  glazing(3.4, 6, 6.8, true); glazing(14.5, 6, 8.5, true);
  glazing(25.75, 6, 5.5, true);
  roomFloor(0, 0, 8.5, 6, '#d6bba4');
  roomFloor(8.5, 0, 12, 6, '#cbb7c5');
  roomFloor(20.5, 0, 9.5, 6, stone);
  floorTitle('01 / DIRECTOR', 3.3, 5.45, 3.4);
  floorTitle('02 / BOARDROOM', 14.5, 5.45, 4.5);
  floorTitle('03 / MEETING HUB', 25.4, 5.45, 3.6);
  deskSeat({ id: 'boss', name: 'Boss' }, 4.1, 2.7, [[7.6, 2.08], [7.6, 7]], true);
  bookshelf(office, 1.8, .35, 2.7);
  sofaSet(office, 1, 3.9, '#a27f66', Math.PI / 2);
  plant(office, 7.5, .75, 1.3);
  chair(office, 3.6, 4.1, Math.PI); chair(office, 4.8, 4.1, Math.PI);
  const board = cyl(office, 1, 1, .10, '#ba9670', 14.6, .73, 2.9, 40); board.scale.set(3.4, 1, 1.15);
  for (const x of [12.2, 14.6, 17]) {
    chair(office, x, 1.35, 0, plum, plum); chair(office, x, 4.4, Math.PI, plum, plum);
    box(office, .44, .035, .3, trim, x, .83, 2.55);
  }
  for (const x of [12.7, 16.5]) cyl(office, .2, .4, .73, trim, x, 0, 2.9);
  pendant(office, 14.6, 2.9, 5);
  dash.tex = canvasTex(512, 256, () => {}, { smooth: true }); dash.g = dash.tex.image.getContext('2d'); dash.key = '';
  box(office, 3.7, 1.7, .08, faces(M(trim), new THREE.MeshStandardMaterial({ color: '#ffffff', map: dash.tex, emissiveMap: dash.tex, emissive: '#fff', emissiveIntensity: .6 })), 14.5, 1, .13);
  if (dash.stats) drawDash(dash.stats);
  const spots = [];
  for (const x of [23.2, 27.4]) {
    roundTable(x, 3, 1);
    chair(office, x, 1.7, 0, clay, clay);
    chair(office, x, 4.3, Math.PI, clay, clay);
    box(office, 1.8, 1.05, .06, trim, x, 1, .12);
  }
  glazing(25.3, 2.5, 5, false);
  plant(office, 29.2, .7, 1.3);

  // East and west wings are real department rooms with an open doorway onto the loop.
  rooms.forEach((room, index) => {
    const { x, z, width, depth, team, door, side } = room;
    const teamColor = TEAM_COLOR[team] ?? TEAM_COLOR.Other;
    const accent = mix(teamColor, theme.ink, .25);
    roomFloor(x, z, width, depth, mix(teamColor, stone, .78));
    wall(x + width / 2, z, width, true, 1.5);
    glazing(x + width / 2, z + depth, width, true, 1.25);
    // Outer facade is cut down on the camera-facing side for an architectural dollhouse view.
    glazing(side === 0 ? 0 : 30, z + depth / 2, depth, false, side === 0 ? 2.8 : 1.25);
    const before = door.z - .8 - z;
    glazing(door.x, z + before / 2, before, false, 2.25);
    const title = team === 'Other' ? 'OPERATIONS' : team.toUpperCase();
    floorTitle(`${String(index + 4).padStart(2, '0')} / ${title}`, x + width / 2, z + depth - .42, 5.1, accent);
    wallSign(office, title, x + width / 2, 1.1, z + .11, 3.6, accent);
    departmentViews.set(team, { x: x + width / 2, z: z + depth / 2, width, depth });
    room.seats.forEach(seat => deskSeat(seat.agent, seat.x, seat.z, seat.exit));
    plant(office, x + .5, z + depth - .7, .85);
    // Equipment is specific to the work done here, not just a different room colour.
    if (team === 'Engineering' || team === 'Release') {
      for (const dx of [.5, 1.25]) {
        box(office, .58, 1.42, .45, trim, x + dx, 0, z + .35);
        for (let n = 0; n < 5; n++) {
          box(office, .45, .16, .02, plum, x + dx, .16 + n * .23, z + .59);
          box(office, .035, .035, .025, M('#74e0bc', { emissive: '#41ba9b', emissiveIntensity: .7 }), x + dx + .14, .20 + n * .23, z + .61);
        }
      }
    } else if (team === 'Legal' || team === 'Other') {
      bookshelf(office, x + 1.5, z + .3, 2.1);
    } else {
      box(office, 2.2, .85, .04, '#f0f1e6', x + 1.7, .55, z + .15);
      for (let n = 0; n < 6; n++) box(office, .22, .18, .01, ['#e8be79', '#a7c6c9', '#dba896'][n % 3], x + 1 + (n % 3) * .45, .7 + Math.floor(n / 3) * .3, z + .18);
    }
    // Extra seating occupies the unused workstation bays, leaving the door approach clear.
    if (room.seats.length === 1) {
      if (team === 'Marketing') {
        sofaSet(office, x + 5.8, z + 1.7, '#b88879');
        roundTable(x + 5.8, z + 2.8, .55);
        // Studio material samples on a display easel.
        box(office, .05, 1.4, .05, trim, x + 7.8, 0, z + 1.3);
        box(office, .85, 1.1, .05, '#ddd0bc', x + 7.8, .7, z + 1.3);
        for (let i = 0; i < 3; i++) box(office, .21, .6, .02, ['#bb715f', '#d9b36a', '#718c94'][i], x + 7.55 + i * .25, .9, z + 1.34);
      } else if (team === 'QA' || team === 'Release') {
        desk(office, x + 5.8, z + 1.9, 3.5, { top: '#e4dfd2', side: trim });
        for (let i = 0; i < 3; i++) {
          box(office, .45, .08, .32, '#344750', x + 4.8 + i, .77, z + 1.9);
          box(office, .27, .4, .025, '#92c2c9', x + 4.8 + i, .85, z + 1.85);
        }
        chair(office, x + 5.8, z + 2.8, Math.PI);
      } else if (team === 'Engineering') {
        desk(office, x + 5.8, z + 1.9, 3.5, { top: '#d0b28e', side: trim });
        for (const dx of [-.7, .7]) monitor(office, x + 5.8 + dx, z + 1.9, x + 5.8, z + 3);
        chair(office, x + 5.8, z + 2.8, Math.PI);
      } else {
        roundTable(x + 5.8, z + 2.1, team === 'Legal' ? 1 : .75);
        chair(office, x + 5, z + 2.1, -Math.PI / 2, '#958f7e', '#958f7e');
        chair(office, x + 6.6, z + 2.1, Math.PI / 2, '#958f7e', '#958f7e');
        box(office, .4, .025, .3, '#8eaeae', x + 5.8, .83, z + 2.1);
      }
    }
  });

  // The heart of the office: an indoor garden surrounded by a curved social bench.
  const gardenZ = 15.5;
  cyl(office, 3.1, 3.1, .18, theme.line, 15, .025, gardenZ, 64);
  cyl(office, 2.75, 2.75, .28, clay, 15, .2, gardenZ, 64);
  cyl(office, 2.5, 2.5, .06, '#554332', 15, .48, gardenZ, 64);
  const tree = plant(office, 15, gardenZ, 2.6);
  tree.position.y = .35;
  for (const [dx, dz, scale] of [[-1.4, -.7, .9], [1.5, -.4, 1.1], [0, 1.55, .8]]) {
    const shrub = plant(office, 15 + dx, gardenZ + dz, scale); shrub.position.y = .5;
  }
  const bench = new THREE.Mesh(new THREE.TorusGeometry(3, .22, 8, 64, Math.PI * 1.35), M(oak));
  bench.rotation.x = Math.PI / 2; bench.position.set(15, .55, gardenZ); office.add(bench);
  floorTitle('THE GARDEN', 15, gardenZ + 3.9, 3.8);
  // Collaboration island north of the garden.
  box(office, 4.1, .08, 1.2, '#ddc8aa', 15, .75, 9.7);
  for (const x of [13.5, 16.5]) box(office, .12, .75, 1, trim, x, 0, 9.7);
  const seats = [];
  for (const x of [13.5, 15, 16.5]) {
    chair(office, x, 8.8, 0, '#a87557', '#a87557'); chair(office, x, 10.6, Math.PI, '#a87557', '#a87557');

  }
  // Informal lounge south of the garden, bounded by both circulation lanes.
  plane(office, 6, 5.3, M('#d6bdcb'), 15, 23, .04);
  sofaSet(office, 15, 21.3, plum);
  sofaSet(office, 17.2, 23.3, clay, -Math.PI / 2);
  roundTable(14.8, 23.4, .85);
  plant(office, 12.7, 25, 1.2);
  floorTitle('SOCIAL LOUNGE', 15, 25.9, 4.4);
  spots.push({ x: 12.3, z: 23, entry: [10.5, 23], via: [], say: 'taking a breather' });
  // A full amenities wing shares the same slab and finished floor elevation.
  const amenityFloors = { cafeteria: '#e8ccaa', games: '#ccb5c8', library: stone, wellness: '#dfc3b5' };
  amenities.forEach(room => {
    roomFloor(room.x, room.z, room.width, room.depth, amenityFloors[room.id] ?? stone);
    wall(room.x + room.width / 2, room.z, room.width, true, 1.6);
    glazing(room.x + room.width / 2, room.z + room.depth, room.width, true, 1.15);
    const eastLength = room.id === 'library' ? room.depth - 2.4 : room.depth;
    glazing(room.x + room.width, room.z + eastLength / 2, eastLength, false, 1.2);
    const wallLength = room.depth - 2.4;
    glazing(room.x, room.z + wallLength / 2, wallLength, false, 2.3);
    floorTitle(room.name.toUpperCase(), room.x + room.width / 2, room.z + room.depth - .55, Math.min(8, room.width - 1));
    departmentViews.set(room.id, { name: room.name, x: room.x + room.width / 2, z: room.z + room.depth / 2, width: room.width, depth: room.depth });
  });

  // Cafeteria: serving kitchen, espresso bar, dining tables and window banquettes.
  box(office, 13, .95, .9, trim, 43, 0, .9);
  box(office, 13.2, .08, 1, '#eee6d7', 43, .95, .9);
  for (let x = 36.6; x < 49.5; x += .3) box(office, .09, .76, .03, oak, x, .1, 1.37);
  box(office, 1, .6, .6, trim, 48, 1.03, .9);
  box(office, .8, .18, .05, theme.line, 48, 1.25, 1.23);
  box(office, 1.2, 2.2, .85, '#b7a6ae', 50.6, 0, .8);
  wallSign(office, 'THE COMMONS / EAT WELL', 43, 2.5, .15, 9, theme.warn);
  const cafeEntry = [32, 9.4], cafeVia = [[35.2, 9.4], [35.2, 2.2]];
  spots.push({ x: 48, z: 2.2, entry: cafeEntry, via: cafeVia, say: 'coffee break' });
  for (const [index, kind] of ['burger', 'pizza', 'noodles'].entries()) {
    const x = 38 + index * 2.4;
    cyl(office, .42, .42, .03, '#fff3de', x, 1.03, .9);
    const dish = food(kind); dish.position.set(x, 1.07, .9); dish.scale.setScalar(1.5); office.add(dish);
    spots.push({ kind, x, z: 2.2, entry: cafeEntry, via: cafeVia });
  }
  for (const z of [4.8, 8.2]) for (const x of [39, 46]) {
    box(office, 3.7, .08, 1.25, '#c4a37c', x, .76, z);
    for (const dx of [-1.35, 1.35]) box(office, .12, .76, 1, trim, x + dx, 0, z);
    for (const dx of [-1.1, 0, 1.1]) {
      chair(office, x + dx, z - .9, 0, clay, clay);
      chair(office, x + dx, z + .9, Math.PI, clay, clay);
      // Approach the near-side chairs via the open space ahead of each dining row.
      const aisleZ = z === 4.8 ? 3 : 6.5;
      seats.push({ x: x + dx, z: z - .72, aisleZ, plate: new THREE.Vector3(x + dx, .85, z - .2), taken: null });
    }
    plant(office, x, z, .3);
  }
  for (const z of [4.5, 8]) sofaSet(office, 50.8, z, clay, -Math.PI / 2);
  plant(office, 51, 10, 1.25);

  // Game room: pool, table tennis, arcade machines and a console lounge.
  box(office, 2.4, .65, 4.1, '#70583f', 39.4, .15, 15.6);
  box(office, 2.1, .055, 3.8, '#376b67', 39.4, .8, 15.6);
  for (const x of [38.4, 40.4]) for (const z of [13.8, 15.6, 17.4]) cyl(office, .11, .11, .035, '#1b2d2c', x, .85, z, 12);
  for (let i = 0; i < 6; i++) {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(.075, 10, 8), M(['#f7f1df', '#e4b64e', '#ba645b', '#476d9c', '#292c32', '#e1a24e'][i]));
    ball.position.set(39 + (i % 3) * .23, .92, 15.5 + Math.floor(i / 3) * .26); office.add(ball);
  }
  box(office, .035, .035, 3.2, '#d5bd94', 40.7, .91, 15.6);
  box(office, 4.5, .08, 2.5, plum, 46.2, .78, 15.8);
  for (const dx of [-1.8, 1.8]) for (const dz of [-.9, .9]) box(office, .08, .78, .08, trim, 46.2 + dx, 0, 15.8 + dz);
  box(office, .035, .24, 2.55, '#e4eceb', 46.2, .86, 15.8);
  for (const dz of [-1.2, 1.2]) box(office, 4.45, .012, .035, '#e4eceb', 46.2, .86, 15.8 + dz);
  for (const [index, color] of [theme.acc, '#9b719a', clay].entries()) {
    const x = 44.2 + index * 2;
    box(office, 1.1, 1.7, .8, trim, x, 0, 12.7);
    box(office, .88, .65, .025, M(color, { emissive: color, emissiveIntensity: .35 }), x, .9, 13.12);
    box(office, 1.1, .14, .5, color, x, .75, 13.25);
    cyl(office, .045, .045, .16, '#e3d9c7', x - .25, .9, 13.3);
  }
  sofaSet(office, 46, 20.8, plum);
  box(office, 3.1, 1.5, .08, trim, 46, .4, 18.8);
  box(office, 2.9, 1.28, .025, M('#6a92a1', { emissive: '#476d80', emissiveIntensity: .25 }), 46, .52, 18.85);
  roundTable(40, 20.5, .8);
  chair(office, 38.9, 20.5, -Math.PI / 2, '#9b8068', '#9b8068');
  chair(office, 41.1, 20.5, Math.PI / 2, '#9b8068', '#9b8068');
  wallSign(office, 'PLAY / RESET / REPEAT', 39.5, 1.1, 12.12, 7, plum);
  plant(office, 51, 21.6, 1.35);
  spots.push({ x: 37.5, z: 15.6, entry: [32, 21.4], via: [[35.2, 21.4], [35.2, 15.6]], say: 'game break' });

  // Quiet library with reading desks and three private call booths.
  bookshelf(office, 36, 24.3, 3); bookshelf(office, 40, 24.3, 3);
  for (const x of [36.5, 40.5]) {
    desk(office, x, 27.3, 2.4, { top: '#d6c29d', side: trim });
    chair(office, x, 26.5, 0, plum, plum);
    box(office, .4, .04, .32, '#8a9f94', x, .77, 27.3);
  }
  for (const x of [36, 38.7, 41.4]) {
    box(office, 2, 2.15, .12, theme.line, x, 0, 29.5);
    box(office, .12, 2.15, 1.7, theme.line, x - 1, 0, 30.3);
    box(office, .12, 2.15, 1.7, theme.line, x + 1, 0, 30.3);
    box(office, 1.8, .06, .55, '#dcc6a5', x, .76, 29.9);
    chair(office, x, 30.6, Math.PI, plum, plum);
  }
  spots.push({ x: 35.4, z: 32.4, entry: [32, 32.4], via: [], say: 'quiet moment' });
  // Wellness studio: stretch mats, a resting couch, storage and greenery.
  for (const x of [46.3, 48.1, 49.9]) {
    plane(office, 1.15, 2.6, M(clay), x, 27.1, .06);
    cyl(office, .22, .22, .12, '#d2c2a2', x, .07, 26.3, 20);
  }
  sofaSet(office, 48.4, 30.6, '#bc9b88');
  bookshelf(office, 48.5, 24.3, 3);
  plant(office, 51, 29.3, 1.6);
  // Connect the library's wide rear aisle to the wellness doorway on the same floor.
  spots.push({ x: 46.1, z: 32.4, entry: [32, 32.4], via: [[35.2, 32.4], [44.5, 32.4]], say: 'stretch break' });

  // Town hall extends the central shared area, with a presentation wall and loose seating.
  plane(office, 6.5, 6.4, M('#d7bba6'), 15, 30.8, .035);
  box(office, 4.3, 1.8, .12, trim, 15, .3, 27.9);
  wallSign(office, 'TOWN HALL', 15, 1.25, 28, 3.8);
  for (const z of [30, 32]) for (const x of [13.2, 15, 16.8]) chair(office, x, z, Math.PI, '#a98c71', '#a98c71');
  floorTitle('TOWN HALL', 15, 34.2, 4.5);
  departmentViews.set('townhall', { name: 'Town hall', x: 15, z: 31, width: 7, depth: 7 });
  // Long planted promenade and lockers complete the expanded arrival frontage.
  for (const z of [3, 11.5, 23.5, 34]) plant(office, 31, z, 1.1);
  for (let x = 35; x < 43; x += 1) {
    box(office, .85, 1.6, .55, '#a38a9d', x, 0, D - .5);
    box(office, .04, .18, .03, '#e3dece', x + .22, .8, D - .2);
  }
  sofaSet(office, 47, D - 2, clay);
  roundTable(47, D - .8, .5);
  floorTitle('AMENITIES WALK', 32, D - 2, 3.8);
  size.spots = spots; size.dining = seats;

  // Arrival sequence: open entrance, reception desk and visitor seating.
  const lobbyZ = D - 2.1;
  box(office, 5.8, 1.05, 1.15, trim, 7, 0, lobbyZ);
  box(office, 6, .08, 1.28, '#f0e9dc', 7, 1.05, lobbyZ);
  for (let x = 4.2; x < 9.8; x += .22) box(office, .07, .8, .03, oak, x, .13, lobbyZ + .59);
  wallSign(office, 'AGENTIC / RECEPTION', 7, .58, lobbyZ + .62, 4.8, theme.warn);
  sofaSet(office, 24, lobbyZ, '#a48873');
  roundTable(24, lobbyZ + 1.2, .55);
  floorTitle('WELCOME IN', 15, D - 1.2, 4.8, theme.warn);
  for (const x of [10.5, 19.5]) plant(office, x, D - .6, 1.2);
  glazing(5.6, D, 11.2, true, .65); glazing(24.4, D, 11.2, true, .65);
  updateDepartmentMenu([...teams, ...amenities.map(room => room.id), 'townhall']);
  sun.position.set(W * .3, 28, D + 10); sun.target.position.set(W / 2, 0, D / 2);
  Object.assign(sun.shadow.camera, { left: -W, right: W, top: D, bottom: -D, near: 1, far: Math.max(100, D * 3) });
  sun.shadow.camera.updateProjectionMatrix();
  resize();
  if (!userMoved) resetView();
}

// ---------- camera ----------
const POLAR = 0.65, AZ = 0.48;
let planView = true;
function frameArea({ x, z, width, depth }, direction) {
  controls.target.set(x, .6, z);
  camera.position.copy(controls.target).add(direction);
  camera.lookAt(controls.target);
  const inverseRotation = camera.quaternion.clone().invert();
  const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const halfWidth = halfHeight * camera.aspect;
  let distance = 2, furthest = 0;
  for (const dx of [-width / 2, width / 2]) for (const dy of [-.6, WALL_H - .6]) for (const dz of [-depth / 2, depth / 2]) {
    const corner = new THREE.Vector3(dx, dy, dz).applyQuaternion(inverseRotation);
    distance = Math.max(distance, corner.z + Math.abs(corner.x) / (halfWidth * .90), corner.z + Math.abs(corner.y) / (halfHeight * .78));
    furthest = Math.max(furthest, -corner.z);
  }
  controls.minDistance = distance * .3;
  controls.maxDistance = distance * 1.3;
  camera.far = Math.max(camera.far, controls.maxDistance + furthest + 10);
  camera.updateProjectionMatrix();
  camera.position.copy(controls.target).addScaledVector(direction, distance);
  controls.update();
}
function resetView() {
  el.querySelector('select').value = '';
  const polar = planView ? .04 : POLAR, azimuth = planView ? 0 : AZ;
  const direction = new THREE.Vector3().setFromSphericalCoords(1, polar, azimuth);
  frameArea({ x: size.w / 2, z: size.d / 2, width: size.w + .5, depth: size.d + .5 }, direction);
  userMoved = false;
}
function zoom(f) {
  const off = camera.position.clone().sub(controls.target);
  off.setLength(THREE.MathUtils.clamp(off.length() * f, controls.minDistance, controls.maxDistance));
  camera.position.copy(controls.target).add(off); userMoved = true;
}
el.querySelector('.o3ctl').addEventListener('click', (e) => {
  const z = e.target.closest('button')?.dataset.z;
  if (z === 'plan') {
    planView = !planView;
    const button = e.target.closest('button');
    button.textContent = planView ? '3D' : 'Plan';
    button.setAttribute('aria-label', planView ? 'Show perspective view' : 'Show floor plan');
    button.title = button.getAttribute('aria-label');
    resetView();
  } else if (z === 'in') zoom(0.8); else if (z === 'out') zoom(1.25); else if (z === 'reset') resetView();
});
controls.addEventListener('start', () => { userMoved = true; });
function resize() {
  const w = el.clientWidth, h = el.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  if (!userMoved && office) resetView();
}
new ResizeObserver(resize).observe(el);

// Click an agent in the scene to open the Live tab.
const ray = new THREE.Raycaster(), down = new THREE.Vector2();
renderer.domElement.addEventListener('pointerdown', (e) => down.set(e.clientX, e.clientY));
renderer.domElement.addEventListener('click', (e) => {
  if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hit = ray.intersectObjects([...people.values()].map((p) => p.p.root), true)[0];
  if (hit) go('Live');
});

// ---------- agents walking ----------
function walkTo(st, points, done) {
  st.mode = 'walk'; st.path = points.map(([x, z]) => new THREE.Vector3(x, 0, z)); st.done = done;
}
// Every trip gets a number; timers from a previous trip cannot move a working hire.
const later = (st, ms, fn) => { const trip = st.trip; setTimeout(() => st.trip === trip && fn(), ms); };
function headHome(st) {
  st.trip = (st.trip ?? 0) + 1; st.say = ''; st.returning = true;
  if (st.seat) { st.seat.taken = null; st.seat = null; }
  if (st.plate) { office?.remove(st.plate); st.plate = null; }
  // Retrace the visited doorways, including when work interrupts a trip mid-corridor.
  walkTo(st, [...st.trail].reverse(), () => sitDown(st));
}
function eatAt(st, seat, spot) {
  seat.taken = st; st.seat = seat;
  const counterAisle = spot.via.at(-1);
  walkTo(st, [counterAisle, [counterAisle[0], seat.aisleZ], [seat.x, seat.aisleZ], [seat.x, seat.z]], () => {
    st.mode = 'eat'; st.p.root.position.set(seat.x, 0, seat.z); st.p.root.rotation.y = 0; st.say = 'lunch break';
    st.p.hand.remove(st.food); st.p.carry = false;
    st.plate = st.food; st.food = null; st.plate.position.copy(seat.plate); office.add(st.plate);
    later(st, 8000 + Math.random() * 5000, () => headHome(st));
  });
}
function sitDown(st) {
  st.mode = 'sit'; st.returning = false; st.trip = (st.trip ?? 0) + 1;
  st.p.root.position.copy(st.home); st.p.root.rotation.y = 0;
  st.trail = [[st.home.x, st.home.z]];
  if (st.food) {
    st.p.hand.remove(st.food); st.p.carry = false;
    const dish = st.food; dish.position.copy(st.deskTop); office.add(dish); st.food = null;
    setTimeout(() => office?.remove(dish), 20000);
  }
}
function wander() {
  if (reduced || document.hidden || !el.isConnected || !office) return;
  const all = [...people.values()].filter(p => !p.boss);
  const idle = all.filter(p => p.state === 'idle' && p.mode === 'sit');
  if (!idle.length || all.filter(p => p.mode !== 'sit').length >= 2 || Math.random() < .35) return;
  const st = idle[Math.floor(Math.random() * idle.length)];
  st.trip = (st.trip ?? 0) + 1;
  const entry = st.exit.at(-1);
  const others = all.filter(p => p !== st && p.mode === 'sit');
  if (!others.length || Math.random() < .7) {
    const spot = size.spots[Math.floor(Math.random() * size.spots.length)];
    walkTo(st, [...st.exit, ...corridorRoute(size.plan, entry, spot.entry), ...spot.via, [spot.x, spot.z]], () => {
      st.mode = 'stand'; st.p.root.rotation.y = Math.PI; st.say = spot.say || 'grabbing lunch';
      later(st, 3000 + Math.random() * 3000, () => {
        st.say = '';
        if (!spot.kind) return headHome(st);
        st.food = food(spot.kind); st.p.hand.add(st.food); st.p.carry = true;
        const free = size.dining.filter(seat => !seat.taken);
        if (free.length) eatAt(st, free[Math.floor(Math.random() * free.length)], spot);
        else headHome(st);
      });
    });
  } else {
    const colleague = others[Math.floor(Math.random() * others.length)];
    const destination = colleague.exit.at(-1);
    walkTo(st, [...st.exit, ...corridorRoute(size.plan, entry, destination), colleague.exit.at(-2)], () => {
      st.mode = 'stand'; st.p.root.rotation.y = Math.atan2(colleague.home.x - st.p.root.position.x, 0); st.say = 'checking in';
      later(st, 3500, () => headHome(st));
    });
  }
}
setInterval(wander, 3500);

// ---------- loop ----------
const timer = new THREE.Timer(), v = new THREE.Vector3();
const SCREEN = { on: ['#4fe08a', 1.4], ask: ['#f2b34c', 1.2], idle: ['#000000', 0] };
function tick() {
  requestAnimationFrame(tick);
  timer.update();
  if (!el.isConnected || document.hidden || !office) return;
  const dt = Math.min(timer.getDelta(), 0.05), now = timer.getElapsed();
  controls.update();
  for (const st of people.values()) {
    st.t += dt;
    const p = st.p;
    if (st.mode === 'walk') {
      const target = st.path[0];
      if (!target) { st.mode = 'stand'; standStill(p); st.done?.(); continue; }
      v.subVectors(target, p.root.position).setY(0);
      const d = v.length(), step = WALK * dt;
      if (d <= step) {
        p.root.position.x = target.x; p.root.position.z = target.z; st.path.shift();
        if (!st.returning) st.trail.push([target.x, target.z]);
      }
      else { v.multiplyScalar(step / d); p.root.position.add(v); p.root.rotation.y = Math.atan2(v.x, v.z); }
      pose(p, false, st.t, false);
    } else if (st.mode === 'sit') pose(p, true, st.t, st.state === 'on');
    else if (st.mode === 'eat') { pose(p, true, st.t, false); if (!reduced) p.armR.rotation.x = -1.3 - Math.max(0, Math.sin(st.t * 2.5)) * 0.6; }
    else standStill(p);
    const [col, k] = SCREEN[st.state] ?? SCREEN.idle;
    st.screen.emissive.set(col); st.screen.emissiveIntensity = st.state === 'on' && !reduced ? k * (0.8 + 0.2 * Math.sin(now * 12 + st.t)) : k;
    // tag above the head
    v.copy(p.root.position); v.y = 1.85; v.project(camera);
    const vis = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
    st.tag.style.display = vis ? '' : 'none';
    if (vis) st.tag.style.transform = `translate(${((v.x + 1) / 2) * el.clientWidth}px, ${((1 - v.y) / 2) * el.clientHeight}px) translate(-50%, -100%)`;
  }
  renderer.render(scene, camera);
}

function update(data) {
  lastData = data;
  if (data.stats) { dash.stats = data.stats; drawDash(data.stats); }
  const sig = JSON.stringify([data.agents.map((a) => [a.id, a.team]), Object.keys(TEAM_COLOR)]);
  if (sig !== roster) { roster = sig; build(data); }
  const byId = new Map(data.agents.map((a) => [a.id, a]));
  for (const st of people.values()) {
    const a = st.boss ? { ...data.boss, name: 'Boss', title: 'delegates' } : byId.get(st.id);
    if (!a) continue;
    st.state = a.state; st.name = a.name; st.title = a.title;
    if (a.state !== 'idle' && st.mode !== 'sit' && !st.returning) { st.returning = true; headHome(st); }
    const say = st.mode === 'sit' ? (a.say === 'zzz' ? '' : a.say) : st.say;
    const html = `${say ? `<span class="bub ${st.mode === 'sit' ? '' : 'say'}"><span>${esc(say)}${a.state === 'on' && st.mode === 'sit' ? '<i class="cur"></i>' : ''}</span></span>` : ''}<span class="pl"><span class="o3dot"></span>${esc(a.name)}</span>`;
    if (st.html !== html) { st.html = html; st.tag.innerHTML = html; }
    st.tag.className = `o3tag ${st.mode === 'sit' ? a.state : 'away'}`;
    st.tag.setAttribute('aria-label', `${a.name}, ${a.title}, ${a.state === 'on' ? 'working' : a.state === 'ask' ? 'needs you' : 'available'}. Open live work`);
    st.tag.title = `${a.name} · ${a.title}${a.say ? ' — ' + a.say : ''}`;
  }
}
// Walking changes the bubble text, so refresh tags a few times a second.
setInterval(() => lastData && el.isConnected && update(lastData), 400);

try {
  if (!renderer.getContext()) throw new Error('no WebGL');
  window.Office3D = { el, update };
  tick();
  render();
} catch (e) {
  console.warn('3D office unavailable, using the pixel office', e);
  office3dFailed = true; render();
}
