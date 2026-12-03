import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { STLExporter } from './vendor/STLExporter.js';
import { optimize, packRects, makeStuds, studLength } from './calc.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'text') el.textContent = v;
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const SIZES = [610, 762, 1000, 1220, 1250, 1500, 1525];
const LS = 'podium-planner-v1';

const [materials, defaultPrices] = await Promise.all([
  fetch('data/materials.json').then(r => r.json()),
  fetch('data/prices.json').then(r => r.json())
]);

const defaults = {
  version: 1,
  inputs: { L: 1525, W: 1525, drummer: 90, maxDrummer: 110, kit: 22, stool: 8, preset: 'alesis' },
  options: { split: false, cld: true, cldThk: 2.5, cldCover: 60, felt: true, feltThk: 10, targetFn: 20 },
  prices: structuredClone(defaultPrices),
  selectedKey: null,
  progress: { steps: {}, buy: {} }
};

let state = structuredClone(defaults);
let current = { top: [], all: [] };
let cleanupMain = null, cleanupCut = null, cleanupSplit = null;
state.uiExplode = state.uiExplode || false;

function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(LS) || 'null');
    if (!s || s.version !== 1) return;
    state = { ...structuredClone(defaults), ...s };
    state.inputs = { ...defaults.inputs, ...(s.inputs || {}) };
    state.options = { ...defaults.options, ...(s.options || {}) };
    state.prices = { ...structuredClone(defaultPrices), ...(s.prices || {}) };
    state.progress = { steps: {}, buy: {}, ...(s.progress || {}) };
  } catch (e) { console.warn(e); }
}
function save() { try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) { console.warn(e); } }

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}

function fillSizes() {
  for (const id of ['#inL', '#inW']) {
    const sel = $(id); sel.replaceChildren(...SIZES.map(v => h('option', { value: v }, String(v))));
  }
}

function applyStateToUi() {
  $('#inL').value = state.inputs.L; $('#inW').value = state.inputs.W;
  $('#inDrummer').value = state.inputs.drummer; $('#inMaxDrummer').value = state.inputs.maxDrummer;
  $('#inKit').value = state.inputs.kit; $('#inStool').value = state.inputs.stool;
  $('#inPreset').value = state.inputs.preset;
  $('#optSplit').checked = !!state.options.split;
  $('#optCld').checked = !!state.options.cld;
  $('#optCldThk').value = state.options.cldThk;
  $('#optCldCover').value = state.options.cldCover;
  $('#optFelt').checked = !!state.options.felt;
  $('#optFeltThk').value = state.options.feltThk;
  $('#optFn').value = state.options.targetFn || 20;
  updateSplitHint();
}

function collectInputs() {
  return {
    L: +$('#inL').value, W: +$('#inW').value,
    drummer: +$('#inDrummer').value, maxDrummer: +$('#inMaxDrummer').value,
    kit: +$('#inKit').value, stool: +$('#inStool').value,
    preset: $('#inPreset').value
  };
}
function collectOptions() {
  return {
    split: $('#optSplit').checked, cld: $('#optCld').checked,
    cldThk: +$('#optCldThk').value, cldCover: +$('#optCldCover').value,
    felt: $('#optFelt').checked, feltThk: +$('#optFeltThk').value, targetFn: +$('#optFn').value
  };
}

function keyOf(c) {
  return [c.brand, c.gradeId, c.topThk, c.bottomThk, c.foamT, c.nx, c.ny, c.e, c.front, c.rear].join('|');
}
function selected() { return current.top.find(c => keyOf(c) === state.selectedKey) || current.top[0] || null; }

async function runOptimize() {
  state.inputs = collectInputs();
  state.options = collectOptions();
  toast('Считаю варианты…');
  $('#results').replaceChildren(h('div', { class: 'muted' }, 'Идёт перебор материалов и раскладок…'));
  await new Promise(r => setTimeout(r, 30));
  const res = optimize(state.inputs, materials, state.options, state.prices);
  current = res;
  if (!res.top.length) {
    state.selectedKey = null;
    $('#results').replaceChildren(h('div', { class: 'card' }, h('b', {}, 'Нет допустимых вариантов.'), h('p', { class: 'muted' }, 'Увеличьте размеры/высоту, уменьшите вес.')));
    save(); return;
  }
  if (!res.top.some(c => keyOf(c) === state.selectedKey)) state.selectedKey = keyOf(res.top[0]);
  renderResults(); renderOutput(); save();
}

function renderResults() {
  const box = $('#results');
  if (!current.top.length) return;
  const metric = (label, value, title = '') => h('div', { class: 'metric' },
    h('span', { title }, label), h('b', {}, value));
  const cards = current.top.map(c => {
    const card = h('div', {
      class: 'result' + (keyOf(c) === state.selectedKey ? ' selected' : ''),
      dataset: { key: keyOf(c) }
    },
      h('div', { class: 'badge' }, c.kind),
      h('h3', {}, `${c.brand} ${c.gradeName}`),
      h('div', { class: 'muted small' }, `${c.padCount} опор · ${c.front}/${c.rear} мм · H ${c.height} мм`),
      metric('fn', `${c.fn.toFixed(2)} Гц`, 'Собственная частота: ниже — лучше изоляция, но обычно больше площадь'),
      metric('Площадь пены', `${c.materialArea.toFixed(3)} м²`),
      metric('util стат/дин', `${c.util.toFixed(2)} / ${c.dynUtil.toFixed(2)}`),
      metric('Просадка', `${c.defl.toFixed(2)} мм`),
      metric('Пена (оценка)', `~${Math.round(c.foamPrice).toLocaleString('ru-RU')} ₽`, 'По площади; в закупке — целые листы')
    );
    card.addEventListener('click', () => {
      state.selectedKey = card.dataset.key; save(); renderResults(); renderOutput();
    });
    return card;
  });
  box.replaceChildren(...cards);
  const c = selected();
  const details = $('#resultDetails');
  if (!c) { details.replaceChildren(); return; }
  const rows = [
    ['Фанера', `${c.topThk} + ${c.bottomThk} мм`],
    ['Пена', `${c.foamT} мм (${c.layers}×${c.layerThk})`],
    ['Сетка', `${c.nx}×${c.ny}, шаг ${c.span.toFixed(0)} мм, свес ${c.e} мм`],
    ['Масса изолируемая', `${c.isolatedMass.toFixed(1)} кг`],
    ['σ_max', `${c.smax.toFixed(4)} Н/мм²`],
    ['Кромка 40/80 кг', `${c.edge40.toFixed(2)} / ${c.edge80.toFixed(2)}`]
  ];
  details.replaceChildren(h('table', {}, h('tbody', {},
    ...rows.map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', {}, b))))));
}

function updateSplitHint() {
  const L = +$('#inL').value, W = +$('#inW').value;
  const ok = L >= 1000 && W >= 900;
  $('#splitHint').textContent = ok ? 'Разборный доступен: блоки ≥400 мм, линия реза — в ближайшем зазоре.' :
    'Разборный недоступен: нужно L ≥ 1000 и W ≥ 900 мм.';
  if (!ok) $('#optSplit').checked = false;
  $('#optSplit').disabled = !ok;
}

/* ================= 3D ================= */
function baseScene(host) {
  host.replaceChildren();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.appendChild(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x141b28, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(120, 220, 100); scene.add(key);
  const fill = new THREE.DirectionalLight(0xffd9a0, 0.9); fill.position.set(-140, 120, -100); scene.add(fill);
  function resize() {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(host); resize();
  return { scene, camera, renderer, controls, resize };
}

function mount(host, setup) {
  const ctx = baseScene(host);
  const stop = setup(ctx) || (() => {});
  (function loop() {
    if (!ctx.renderer.domElement.isConnected) return;
    requestAnimationFrame(loop); ctx.controls.update(); ctx.renderer.render(ctx.scene, ctx.camera);
  })();
  return () => { stop(); ctx.renderer.dispose(); host.replaceChildren(); };
}

const matWood = new THREE.MeshStandardMaterial({ color: 0xc99a62, roughness: 0.8 });
const matWood2 = new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.85 });
const matFoam = new THREE.MeshStandardMaterial({ color: 0xffb020, roughness: 0.85 });
const matFoam2 = new THREE.MeshStandardMaterial({ color: 0xffd166, roughness: 0.85 });
const matMetal = new THREE.MeshStandardMaterial({ color: 0xc7d0e0, metalness: 0.9, roughness: 0.3 });
const matCld = new THREE.MeshStandardMaterial({ color: 0x30384a, roughness: 0.7, metalness: 0.2 });
const matFelt = new THREE.MeshStandardMaterial({ color: 0xb9b2a5, roughness: 1 });
const matCarpet = new THREE.MeshStandardMaterial({ color: 0x2b3448, roughness: 1 });

function addBox(scene, w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); scene.add(m); return m;
}

let mainLayerGroups = {};
const mainLayerState = {};

function labelSprite(text, color = '#d0ecff', scale = 2.6) {
  const font = 64, pad = 16;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = `600 ${font}px system-ui, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  c.width = w; c.height = font + pad * 2;
  const g = c.getContext('2d');
  g.font = `600 ${font}px system-ui, sans-serif`;
  g.fillStyle = color; g.textBaseline = 'middle';
  g.fillText(text, pad, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  spr.scale.set((w / (font + pad * 2)) * scale, scale, 1);
  return spr;
}

function buildMain3D(c, host) {
  if (cleanupMain) cleanupMain();
  cleanupMain = mount(host, ({ scene, camera, controls, renderer }) => {
    const L = c.L / 10, W = c.W / 10;
    const lift = state.uiExplode ? 8 : 0;
    const topY = c.bottomThk / 10 + c.foamT / 10 + lift;
    const groups = {};
    for (const k of ['bottom', 'pads', 'studs', 'cld', 'felt', 'top', 'carpet', 'padgrid', 'studgrid']) {
      const g = new THREE.Group(); g.name = k; scene.add(g); groups[k] = g;
    }
    const pick = [];
    const add = (g, w, h, d, mat, x, y, z, info) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); if (info) { m.userData = info; pick.push(m); }
      g.add(m); return m;
    };
    add(groups.bottom, L, c.bottomThk / 10, W, matWood2, 0, c.bottomThk / 20, 0,
      { name: 'Нижний лист', desc: 'Берёза, распределяет нагрузку и защищает пену.' });
    c.pads.forEach(p => {
      const a = p.a / 10;
      add(groups.pads, a, c.foamT / 10, a, p.a >= c.rear ? matFoam : matFoam2,
        (p.x - c.L / 2) / 10, c.bottomThk / 10 + c.foamT / 20, (p.y - c.W / 2) / 10,
        { name: `Опора ${p.a}×${p.a}`, desc: `Пена ${c.brand} ${c.gradeName}, ${c.layerThk} мм × ${c.layers}. Задаёт fn и просадку.` });
    });
    const studs = makeStuds(c, state.inputs);
    const hs = c.height / 10 + 1.6;
    studs.forEach(p => {
      const x = (p.x - c.L / 2) / 10, z = (p.y - c.W / 2) / 10;
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, hs, 12), matMetal);
      m.position.set(x, hs / 2, z); m.userData = { name: 'Шпилька M10', desc: 'Временный прижим. После полимеризации вынимается — иначе жёсткий байпас.' }; pick.push(m); groups.studs.add(m);
      const sl = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, c.foamT / 10, 14), matMetal);
      sl.position.set(x, c.bottomThk / 10 + c.foamT / 20, z); groups.studs.add(sl);
    });
    if (c.optionsRef?.cld) {
      add(groups.cld, L * 0.92, 0.2, W * 0.92, matCld, 0, topY - 0.1, 0,
        { name: 'CLD-демпфер', desc: 'Гасит резонанс верхнего листа; не в силовом пути.' });
    }
    if (c.optionsRef?.felt) {
      add(groups.felt, L * 0.92, 0.9, W * 0.92, matFelt, 0, c.bottomThk / 10 + 0.5, 0,
        { name: 'Войлок', desc: 'Поглотитель в полости; не сжимать и не герметизировать.' });
    }
    add(groups.top, L, c.topThk / 10, W, matWood, 0, topY + c.topThk / 20, 0,
      { name: 'Верхний лист', desc: 'Рабочая поверхность; принимает вес установки и барабанщика.' });
    add(groups.carpet, L, 0.3, W, matCarpet, 0, topY + c.topThk / 10 + 0.15, 0,
      { name: 'Ковёр', desc: 'Съёмный, на Velcro; не должен касаться пола.' });

    // Сетка расклейки: линии через центры опор + подписи по осям
    const xs = [...new Set(c.pads.map(p => p.x))];
    const ys = [...new Set(c.pads.map(p => p.y))];
    const seg = [];
    xs.forEach(x => seg.push((x - c.L / 2) / 10, c.bottomThk / 10 + 0.06, -W / 2, (x - c.L / 2) / 10, c.bottomThk / 10 + 0.06, W / 2));
    ys.forEach(y => seg.push(-L / 2, c.bottomThk / 10 + 0.06, (y - c.W / 2) / 10, L / 2, c.bottomThk / 10 + 0.06, (y - c.W / 2) / 10));
    const g1 = new THREE.BufferGeometry();
    g1.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
    groups.padgrid.add(new THREE.LineSegments(g1, new THREE.LineBasicMaterial({ color: 0x5ab0ff, transparent: true, opacity: .55 })));
    xs.forEach(x => { const l = labelSprite(String(Math.round(x)), '#7dd3fc', 2.2); l.position.set((x - c.L / 2) / 10, c.bottomThk / 10 + 0.5, W / 2 + 2.2); groups.padgrid.add(l); });
    ys.forEach(y => { const l = labelSprite(String(Math.round(y)), '#7dd3fc', 2.2); l.position.set(L / 2 + 2.2, c.bottomThk / 10 + 0.5, (y - c.W / 2) / 10); groups.padgrid.add(l); });

    // Сетка сверления: крестики в точках шпилек
    const cross = [];
    studs.forEach(p => {
      const x = (p.x - c.L / 2) / 10, z = (p.y - c.W / 2) / 10, y = c.bottomThk / 10 + 0.12;
      cross.push(x - 1.2, y, z, x + 1.2, y, z, x, y, z - 1.2, x, y, z + 1.2);
    });
    const g2 = new THREE.BufferGeometry();
    g2.setAttribute('position', new THREE.Float32BufferAttribute(cross, 3));
    groups.studgrid.add(new THREE.LineSegments(g2, new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: .9 })));

    Object.keys(groups).forEach(k => { groups[k].visible = mainLayerState[k] !== false; });
    mainLayerGroups = groups;

    const tip = document.getElementById('tooltip3d');
    const ray = new THREE.Raycaster();
    const pt = new THREE.Vector2();
    function move(e) {
      const r = renderer.domElement.getBoundingClientRect();
      pt.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      pt.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      ray.setFromCamera(pt, camera);
      const hit = ray.intersectObjects(pick, false).find(h => h.object.visible);
      if (!hit) { tip.style.display = 'none'; return; }
      const d = hit.object.userData;
      tip.replaceChildren(h('b', {}, d.name), document.createTextNode(d.desc));
      tip.style.display = 'block'; tip.style.left = `${e.clientX + 14}px`; tip.style.top = `${e.clientY + 14}px`;
    }
    function leave() { tip.style.display = 'none'; }
    renderer.domElement.addEventListener('pointermove', move);
    renderer.domElement.addEventListener('pointerleave', leave);

    const r = Math.max(L, W, 120);
    camera.position.set(r, r * 0.9, r * 1.2);
    controls.target.set(0, c.height / 30, 0);
    mainView = { camera, controls, base: camera.position.distanceTo(controls.target) };
    const z = document.getElementById('mainZoom'); if (z) z.value = '1';
    const sync = () => syncZoom(mainView, 'mainZoom');
    controls.addEventListener('change', sync);
    return () => { controls.removeEventListener('change', sync); renderer.domElement.removeEventListener('pointermove', move); renderer.domElement.removeEventListener('pointerleave', leave); if (tip) tip.style.display = 'none'; };
  });
  $('#modelCaption').textContent = `${c.brand} ${c.gradeName} · ${c.padCount} опор · H ${c.height} мм · fn ${c.fn.toFixed(2)} Гц`;
}

let mainView = null, cutView = null, splitView = null;
function zoomView(ref, factor) {
  if (!ref) return;
  const dir = new THREE.Vector3().subVectors(ref.camera.position, ref.controls.target).normalize();
  ref.camera.position.copy(ref.controls.target).addScaledVector(dir, ref.base / factor);
  ref.controls.update();
}
function syncZoom(ref, id) {
  if (!ref) return;
  const el = document.getElementById(id);
  if (!el) return;
  const d = ref.camera.position.distanceTo(ref.controls.target);
  const f = Math.min(2.2, Math.max(0.5, ref.base / d));
  el.value = f.toFixed(2);
}
function dimensionLine(scene, x1, z1, x2, z2, text, color = '#ffd166', y = 0.55) {
  const g = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(x1, y, z1), new THREE.Vector3(x2, y, z2)
  ]);
  scene.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: .9 })));
  const l = labelSprite(text, color, 3.4);
  l.position.set((x1 + x2) / 2, y + 3, (z1 + z2) / 2); scene.add(l);
}
function plateWithHole(w, d, h, hole) {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, -d / 2); shape.lineTo(w / 2, -d / 2);
  shape.lineTo(w / 2, d / 2); shape.lineTo(-w / 2, d / 2); shape.closePath();
  const p = new THREE.Path(); p.absarc(0, 0, hole / 2, 0, Math.PI * 2, true);
  shape.holes.push(p);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, steps: 1 });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function buildCut3D(c, host) {
  if (cleanupCut) cleanupCut();
  const nest = getNesting(c);
  cleanupCut = mount(host, ({ scene, camera, controls }) => {
    const sheet = nest?.sheet || c.grade.sheets[0];
    const L = sheet.w / 10, W = sheet.l / 10;
    addBox(scene, L, 0.25, W, new THREE.MeshStandardMaterial({ color: 0x5b6f8f, roughness: .9 }), 0, 0.12, 0);
    (nest?.sheets?.[0]?.pieces || []).forEach((p, i) => {
      const mat = c.pads[i]?.a >= c.rear ? matFoam : matFoam2;
      addBox(scene, p.w / 10 - 0.1, c.layerThk / 10, p.h / 10 - 0.1, mat,
        (p.x + p.w / 2 - sheet.w / 2) / 10, c.layerThk / 20 + 0.25, (p.y + p.h / 2 - sheet.l / 2) / 10);
    });
    // размерная сетка 50 мм + габариты листа
    const gs = [];
    for (let x = -L / 2; x <= L / 2 + 0.01; x += 5) gs.push(x, 0.03, -W / 2, x, 0.03, W / 2);
    for (let z = -W / 2; z <= W / 2 + 0.01; z += 5) gs.push(-L / 2, 0.03, z, L / 2, 0.03, z);
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(gs, 3));
    scene.add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x5ab0ff, transparent: true, opacity: .35 })));
    dimensionLine(scene, -L / 2, -W / 2 - 3, L / 2, -W / 2 - 3, `${sheet.w}`);
    dimensionLine(scene, L / 2 + 3, -W / 2, L / 2 + 3, W / 2, `${sheet.l}`);
    const r = Math.max(L, W);
    camera.position.set(r * 0.8, r * 0.8, r * 1.1);
    controls.target.set(0, 0, 0);
    cutView = { camera, controls, base: camera.position.distanceTo(controls.target) };
    const z = document.getElementById('cutZoom'); if (z) z.value = '1';
    controls.addEventListener('change', () => syncZoom(cutView, 'cutZoom'));
  });
  const sheet = nest?.sheet || c.grade.sheets[0];
  $('#cutCaption').textContent = `Лист ${sheet.w}×${sheet.l}×${c.layerThk} мм · деталей: ${c.pads.length * c.layers} · листов: ${nest?.sheets?.length || 1}. Жёлтые — опоры; светлая плоскость — сам лист.`;
}

function buildSplit3D(c, host) {
  if (cleanupSplit) cleanupSplit();
  const block = document.getElementById('splitBlock');
  if (!state.options.split) {
    if (block) block.style.display = 'none';
    host.style.display = 'none';
    host.replaceChildren(h('div', { class: 'muted', style: 'padding:20px' }, 'Разборный вариант выключен.'));
    return;
  }
  if (block) block.style.display = 'block';
  host.style.display = 'block';
  const L = c.L / 10, W = c.W / 10;
  const cut = W * 0.45;
  cleanupSplit = mount(host, ({ scene, camera, controls }) => {
    const off = 8;
    addBox(scene, L, c.topThk / 10, cut, matWood, 0, c.topThk / 20, -W / 2 + cut / 2 - off);
    addBox(scene, L, c.topThk / 10, W - cut, matWood, 0, c.topThk / 20, cut / 2 - off);
    addBox(scene, L, 0.6, 16, matMetal, 0, c.topThk / 10 + 0.4, -off);
    const l1 = labelSprite('ЗАДНИЙ БЛОК', '#ffd166', 4.2); l1.position.set(0, c.topThk / 10 + 7, -W / 3); scene.add(l1);
    const l2 = labelSprite('ПЕРЕДНИЙ БЛОК', '#ffd166', 4.2); l2.position.set(0, c.topThk / 10 + 7, W / 4); scene.add(l2);
    dimensionLine(scene, -L / 2, -W / 2 - 4, L / 2, -W / 2 - 4, `${Math.round(c.L)}`);
    dimensionLine(scene, L / 2 + 4, -W / 2, L / 2 + 4, -W / 2 + cut, `${Math.round(cut * 10)}`);
    dimensionLine(scene, L / 2 + 4, -W / 2 + cut, L / 2 + 4, W / 2, `${Math.round((W - cut) * 10)}`);
    dimensionLine(scene, -L / 2, W / 2 + 4, -L / 2 + 16, W / 2 + 4, '160', '#c7d0e0');
    const r = Math.max(L, W);
    camera.position.set(r * 0.8, r * 0.9, r * 1.2);
    controls.target.set(0, 0, 0);
    splitView = { camera, controls, base: camera.position.distanceTo(controls.target) };
    const z = document.getElementById('splitZoom'); if (z) z.value = '1';
    controls.addEventListener('change', () => syncZoom(splitView, 'splitZoom'));
  });
  $('#splitCaption').textContent = `Два блока: ${Math.round(c.L)} мм длина, рез в зазоре. Сверху — стальная накладка 6×160×${Math.round(c.L)} мм, болты M6 и штифты. Только для разборного варианта.`;
}

/* ================= Раскрой ================= */
function getNesting(c) {
  const rects = [];
  for (let l = 0; l < c.layers; l++) {
    c.pads.forEach((p, i) => rects.push({ w: p.a, h: p.a, id: i }));
  }
  let best = null;
  for (const sheet of c.grade.sheets) {
    const packed = packRects(rects, sheet.w, sheet.l, 1.5);
    if (!packed) continue;
    const score = packed.length * 1e9 + packed.reduce((s, x) => s + x.w * x.l, 0);
    if (!best || score < best.score) best = { sheet, sheets: packed, score };
  }
  return best;
}

/* ================= STL ================= */
function tubeGeo(od, id, h) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, od / 2, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, id / 2, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, steps: 1 });
  geo.rotateX(-Math.PI / 2);
  return geo;
}
function flangedBushingGeo(id) {
  const body = tubeGeo(30, id, 30);
  const flange = tubeGeo(36, id, 4);
  flange.translate(0, 30, 0);
  return mergeGeoms([body, flange]);
}
function mergeGeoms(list) {
  const geos = list.map(g => g.toNonIndexed());
  let count = 0;
  geos.forEach(g => { count += g.attributes.position.count; });
  const pos = new Float32Array(count * 3), norm = new Float32Array(count * 3);
  let o = 0;
  geos.forEach(g => {
    pos.set(g.attributes.position.array, o * 3);
    norm.set(g.attributes.normal.array, o * 3);
    o += g.attributes.position.count;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  return geo;
}
function cornerStandGeo() {
  const w = 130, d = 130, baseH = 12, wall = 12, guideH = 200, shelfZ = 110, shelfT = 12, ledge = 45;
  const boxes = [];
  const box = (bw, bh, bd, x, y, z) => {
    const g = new THREE.BoxGeometry(bw, bh, bd); g.translate(x, y, z); boxes.push(g);
  };
  box(w, baseH, d, w / 2, baseH / 2, d / 2);                    // основание на полу
  box(w, guideH, wall, w / 2, guideH / 2, wall / 2);             // стенка вдоль X
  box(wall, guideH, d, wall / 2, guideH / 2, d / 2);             // стенка вдоль Z
  box(w, shelfT, ledge, w / 2, shelfZ + shelfT / 2, ledge / 2);  // полка под фанеру
  box(ledge, shelfT, d, ledge / 2, shelfZ + shelfT / 2, d / 2);  // полка под фанеру
  return mergeGeoms(boxes);
}
function downloadSTL(geo, name) {
  const mesh = new THREE.Mesh(geo);
  geo.computeVertexNormals();
  const data = new STLExporter().parse(mesh, { binary: true });
  const blob = new Blob([data], { type: 'model/stl' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
let modelCleanups = [];
function renderModelGrid(c) {
  modelCleanups.forEach(fn => fn()); modelCleanups = [];
  const grid = $('#modelGrid'); if (!grid) return;
  const hNom = Math.max(20, c.foamT - 0.8);
  grid.replaceChildren();
  const addCard = (title, desc, geo, file, mat, topView = false) => {
    const canvas = h('div', { class: 'model-canvas' });
    const btn = h('button', { class: 'btn ghost' }, 'Скачать STL');
    btn.addEventListener('click', () => downloadSTL(geo, file));
    const card = h('div', { class: 'model-card' }, h('h4', {}, title), h('p', {}, desc), canvas, btn);
    grid.append(card);
    modelCleanups.push(mount(canvas, ({ scene, camera, controls }) => {
      const mesh = new THREE.Mesh(geo, mat || matMetal);
      scene.add(mesh);
      const box = new THREE.Box3().setFromObject(mesh), size = box.getSize(new THREE.Vector3());
      const max = Math.max(size.x, size.y, size.z, 1);
      const k = 20 / max; mesh.scale.setScalar(k);
      const center = box.getCenter(new THREE.Vector3()).multiplyScalar(k);
      mesh.position.copy(center.multiplyScalar(-1));
      camera.position.set(topView ? 0 : 28, topView ? 46 : 22, topView ? 0.01 : 34);
      controls.target.set(0, 0, 0);
    }));
  };
  addCard('Корпус кондуктора', '50×50×30 мм с отверстием Ø30 под сменную втулку. Фланец втулки Ø36 опирается на корпус; корпус прижимается к листу и держит сверло вертикально.', plateWithHole(50, 50, 30, 30), 'drill-guide-body.stl', matMetal, true);
  addCard(`Втулка h=${hNom.toFixed(1)} мм`, 'Задаёт зазор между листами при прижиме. Временная оснастка: после сборки снимается. STL — номинал, проверьте по фактической толщине опор.', tubeGeo(22, 11, hNom), `sleeve-h${hNom.toFixed(1)}.stl`, matMetal);
  addCard('Угловой упор-подставка', '4 шт. База 130×130 стоит на полу, полка поднимает нижний лист на 110 мм, стенки 200 мм направляют верхний. После сборки убираются.', cornerStandGeo(), 'corner-stand.stl', matMetal);
  if (state.options.split) addCard('Верхняя накладка', 'Стальная пластина 6×160×L стягивает два блока. Только для разборного варианта; отверстия сверлятся по месту.', new THREE.BoxGeometry(c.L, 6, 160), 'top-plate.stl', matMetal, true);
  [10.2, 11.2, 12.2].forEach(d => addCard(`Втулка кондуктора Ø${d}`, `Сменная втулка с фланцем Ø36 под сверло ${d === 10.2 ? '10' : d === 11.2 ? '11' : '12'} мм. Вставляется в корпус кондуктора.`, flangedBushingGeo(d), `drill-guide-${d}.stl`, matMetal));
}

/* ================= План и закупка ================= */
function planSteps(c) {
  const h = Math.max(20, c.foamT - 0.8).toFixed(1);
  return [
    { title: 'Подготовка', time: '~1 ч', items: [
      'Проверить пол 2-м уровнем; уклон >0.3 % — вывести.',
      `Разметить ${c.padCount} центров опор: сетка ${c.nx}×${c.ny}, x от ${c.e} до ${c.L - c.e}, y от ${c.e} до ${c.W - c.e}.`,
      `Нарезать шпильки M10: ${makeStuds(c, state.inputs).length} шт × ${studLength(c.height)} мм из метровых заготовок.`
    ]},
    { title: 'Раскрой пены', time: '~2–3 ч', items: [
      `Нарезать ${c.padCount} шт. ${c.front}×${c.front} (перед) и ${c.padCount} шт. ${c.rear}×${c.rear} (зад) на слой; слоёв ${c.layers}.`,
      `Площадь: ${c.materialArea.toFixed(3)} м². Допуск +1/−0 мм.`,
      `Замерить толщины, собрать пары; h номинал ${h} мм, уточнить по 24 замерам.`
    ]},
    { title: 'CLD и войлок', time: '~1 ч', items: [
      state.options.cld ? `Наклеить CLD ${state.options.cldThk} мм на низ верхнего листа, покрытие ${state.options.cldCover} %.` : 'CLD выключен.',
      state.options.felt ? `Уложить войлок ${state.options.feltThk} мм на нижний лист между пятаками, не сжимать.` : 'Войлок выключен.',
      'Не заводить клей/демпфер под пятаки.'
    ]},
    { title: 'Склейка и прижим', time: '24–48 ч', items: [
      'Нанести 1K PU на пятаки и нижний лист; поставить стопки по разметке.',
      'Накрыть верхним листом, вставить шпильки с втулками h, шайбами и гайками.',
      'Затянуть крест-накрест до упора в втулку; сильнее нельзя.'
    ]},
    { title: 'Сухая сборка', time: '~1 ч', items: [
      'Снять верхний лист; протокол 24 строк: № — высота — h — шим — зазор.',
      'Проверить плоскость низа ≤1 мм/1.5 м; шимы — жёсткие.'
    ]},
    { title: 'Этап 2 — верх', time: '24–48 ч', items: [
      'Нанести 1K PU на верхние торцы; опустить лист по шпилькам.',
      'Затянуть в те же втулки h; 24–48 ч.'
    ]},
    { title: 'Финал', time: '~1 ч + 7 сут', items: [
      'Снять гайки, вынуть шпильки/втулки; заглушить отверстия.',
      'Опустить подиум на пол; полная нагрузка — 7 сут.',
      'Ковёр на Velcro; кромки только на верхний лист; полость не герметизировать.'
    ]},
    ...(state.options.split ? [{ title: 'Разборный стык', time: '~2 ч', items: [
      'Рез по линии в зазоре; торцы промазать PU/лаком.',
      'Стальная накладка 6×160×L на поверхность; болты M6; штифты Ø8.',
      'Шимы ≤0.3 мм; ковёр двумя кусками на Velcro.'
    ]}] : [])
  ];
}

function renderPlan(c) {
  const steps = planSteps(c);
  const nodes = steps.map((s, i) => h('div', { class: 'plan-step' },
    h('h4', {}, `${i + 1}. ${s.title} `, h('span', { class: 'time' }, s.time)),
    h('ul', {}, ...s.items.map((x, j) => h('li', {},
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', dataset: { plan: `${i}-${j}` }, checked: !!state.progress.steps[`${i}-${j}`] }),
        h('span', {}, x)))))
  ));
  $('#plan').replaceChildren(...nodes);
}

function pickPlySheet(L, W) {
  const sheets = materials.plywood.sheets;
  let best = null;
  for (const s of sheets) {
    const fits = (s.w >= L && s.l >= W) || (s.w >= W && s.l >= L);
    if (!fits) continue;
    const area = s.w * s.l;
    if (!best || area < best.area) best = { ...s, area };
  }
  return best;
}

function hardware(c) {
  const studs = makeStuds(c, state.inputs);
  const n = studs.length;
  return {
    studs: { n, len: studLength(c.height) },
    nuts: n * 2, washers: n * 2, bushings: n,
    cauls: c.nx > 1 ? 3 : 1,
    glue: 2,
    carpet: c.L * c.W / 1e6,
    velcro: 10
  };
}

function buildPurchase(c) {
  const p = state.prices, hw = hardware(c), nest = getNesting(c);
  const items = [];
  const add = (group, name, qty, unit, price, note = '') => items.push({ group, name, qty, unit, price, total: qty * price, note });
  if (nest) {
    const sheet = nest.sheet;
    const sheetArea = sheet.w * sheet.l / 1e6;
    const unit = sheetArea * (c.layerThk < 25 ? p.foamPerM2[c.brand][c.gradeId] / 2 : p.foamPerM2[c.brand][c.gradeId]);
    add('Пена', `${c.brand} ${c.gradeName} ${c.layerThk} мм`, nest.sheets.length, 'лист', unit,
      `${sheet.w}×${sheet.l} мм · ${nest.sheets.length} лист(ов)`);
  } else {
    add('Пена', `${c.brand} ${c.gradeName}`, c.materialArea, 'м²', p.foamPerM2[c.brand][c.gradeId], 'раскрой не сошёлся — рез');
  }
  const topSheet = pickPlySheet(c.L, c.W);
  const botSheet = pickPlySheet(c.L, c.W);
  if (topSheet) add('Фанера', `Берёза ${c.topThk} мм`, 1, 'лист', topSheet.area / 1e6 * p.plywoodPerM2[c.topThk], `${topSheet.w}×${topSheet.l}`);
  if (botSheet) add('Фанера', `Берёза ${c.bottomThk} мм`, 1, 'лист', botSheet.area / 1e6 * p.plywoodPerM2[c.bottomThk], `${botSheet.w}×${botSheet.l}`);
  if (state.options.cld) add('Демпфер', `CLD ${state.options.cldThk} мм`, c.L * c.W / 1e6 * state.options.cldCover / 100, 'м²', p.cldPerM2[state.options.cldThk]);
  if (state.options.felt) add('Войлок', `Войлок ${state.options.feltThk} мм`, c.L * c.W / 1e6 * 0.8, 'м²', p.feltPerM2[state.options.feltThk]);
  add('Крепёж', `Шпилька M10 ~${hw.studs.len} мм`, hw.studs.n, 'шт', hw.studs.len / 1000 * p.hardware.studM10PerM, 'нарезать из 1 м');
  add('Крепёж', 'Гайка M10 nyloc', hw.nuts, 'шт', p.hardware.nutM10);
  add('Крепёж', 'Шайба M10', hw.washers, 'шт', p.hardware.washerM10);
  add('Крепёж', 'Втулка-ограничитель (печать)', hw.bushings, 'шт', p.hardware.sleevePrint);
  add('Крепёж', 'Каул 40×5', hw.cauls * c.L / 1000, 'м', p.hardware.caulPerM);
  add('Клей', '1K PU, туба 300 мл', hw.glue, 'шт', p.hardware.glueTube);
  add('Покрытия', 'Ковролин', hw.carpet, 'м²', p.hardware.carpetPerM2);
  add('Покрытия', 'Velcro 50 мм', hw.velcro, 'м', p.hardware.velcroPerM);
  if (state.options.split) {
    add('Стык', 'Сталь 6×160×L', c.L / 1000, 'м', p.hardware.steelPlate6x160PerM);
    const bolts = c.L >= 1200 ? 10 : 6;
    add('Стык', 'Болт M6×16', bolts, 'шт', p.hardware.boltM6);
    add('Стык', 'Втулка M6×10', bolts, 'шт', p.hardware.insertM6);
    add('Стык', 'Штифт Ø8×40', 3, 'шт', p.hardware.dowel8);
    add('Стык', 'Шпонка 6×30', c.L / 1000, 'м', p.hardware.splinePerM);
  }
  return items;
}

function renderBuy(c) {
  const items = buildPurchase(c);
  const groups = [...new Set(items.map(i => i.group))];
  const nodes = [];
  for (const g of groups) {
    nodes.push(h('h3', {}, g));
    const rows = items.filter(i => i.group === g).map(i => {
      const key = `${g}|${i.name}`;
      return h('tr', {},
      h('td', {}, h('input', { type: 'checkbox', dataset: { buy: key }, checked: !!state.progress.buy[key] })),
      h('td', {}, i.name, i.note ? h('div', { class: 'muted small' }, i.note) : null),
      h('td', {}, `${i.qty.toFixed(2)} ${i.unit}`),
      h('td', {}, `${Math.round(i.price).toLocaleString('ru-RU')} ₽`),
      h('td', {}, `${Math.round(i.total).toLocaleString('ru-RU')} ₽`)
    ); });
    nodes.push(h('table', {},
      h('thead', {}, h('tr', {}, ...['✓', 'Позиция', 'Кол-во', 'Цена', 'Сумма'].map(x => h('th', {}, x)))),
      h('tbody', {}, ...rows)
    ));
  }
  const total = items.reduce((s, i) => s + i.total, 0);
  nodes.push(h('p', { class: 'muted' }, 'Итого ориентировочно: ',
    h('b', {}, `${Math.round(total).toLocaleString('ru-RU')} ₽`),
    '. Цены примерные, редактируются.'));
  $('#buy').replaceChildren(...nodes);
}

/* ================= Экспорт ================= */
function exportState() {
  return {
    version: 1, createdAt: new Date().toISOString(),
    inputs: state.inputs, options: state.options, prices: state.prices,
    selectedKey: state.selectedKey, progress: state.progress,
    topKeys: current.top.map(keyOf)
  };
}
function download(name, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function exportJson() { download('podium-project.json', JSON.stringify(exportState(), null, 2)); }
function importJson(obj) {
  if (!obj || obj.version !== 1 || !obj.inputs) throw new Error('Неверный формат JSON');
  state.inputs = { ...defaults.inputs, ...obj.inputs };
  state.options = { ...defaults.options, ...(obj.options || {}) };
  state.prices = { ...structuredClone(defaultPrices), ...(obj.prices || {}) };
  state.progress = { steps: {}, buy: {}, ...(obj.progress || {}) };
  state.selectedKey = obj.selectedKey || null;
  applyStateToUi(); save(); runOptimize();
}
function csv() {
  const c = selected(); if (!c) return;
  const rows = [['Группа', 'Позиция', 'Кол-во', 'Ед.', 'Цена', 'Сумма']];
  buildPurchase(c).forEach(i => rows.push([i.group, i.name, i.qty, i.unit, i.price, i.total]));
  download('podium-purchase.csv', rows.map(r => r.map(x => `"${String(x).replace(/"/g, '""')}"`).join(';')).join('\n'), 'text/csv');
}

function cutSvg(c) {
  const nest = getNesting(c); if (!nest) return;
  const { sheet, sheets } = nest;
  const s = 0.25, w = sheet.w * s, l = sheet.l * s;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${w + 40}" height="${l + 40}" viewBox="-20 -20 ${w + 40} ${l + 40}">`;
  out += `<rect x="0" y="0" width="${w}" height="${l}" fill="#111a28" stroke="#8fa1bd"/>`;
  let i = 0;
  for (const sh of sheets) {
    for (const p of sh.pieces) {
      out += `<rect x="${p.x * s}" y="${p.y * s}" width="${p.w * s}" height="${p.h * s}" fill="${i % 2 ? '#ffd166' : '#ffb020'}" fill-opacity=".55" stroke="#0b1018"/>`;
      out += `<text x="${(p.x + p.w / 2) * s}" y="${(p.y + p.h / 2) * s}" font-size="9" text-anchor="middle" fill="#0b1018">${p.w}×${p.h}</text>`;
      i++;
    }
  }
  out += `<text x="${w / 2}" y="${-6}" font-size="11" text-anchor="middle" fill="#e9effb">${sheet.w}×${sheet.l} мм · ${sheets.length} лист(ов)</text>`;
  out += `<text x="${w / 2}" y="${l + 14}" font-size="10" text-anchor="middle" fill="#8fa1bd">${c.brand} ${c.gradeName}, ${c.layerThk} мм · ${c.materialArea.toFixed(3)} м²</text></svg>`;
  download('podium-cut.svg', out, 'image/svg+xml');
}
function cutDxf(c) {
  const nest = getNesting(c); if (!nest) return;
  const { sheet, sheets } = nest;
  let out = '0\nSECTION\n2\nENTITIES\n';
  const rect = (x, y, w, l) => `0\nLWPOLYLINE\n8\nCUT\n90\n4\n70\n1\n` +
    `10\n${x}\n20\n${y}\n10\n${x + w}\n20\n${y}\n10\n${x + w}\n20\n${y + l}\n10\n${x}\n20\n${y + l}\n`;
  out += rect(0, 0, sheet.w, sheet.l);
  for (const sh of sheets) for (const p of sh.pieces) out += rect(p.x, p.y, p.w, p.h);
  out += '0\nENDSEC\n0\nEOF\n';
  download('podium-cut.dxf', out, 'application/dxf');
}

/* ================= Рендер выходов ================= */
function renderOutput() {
  const c = selected();
  if (!c) return;
  c.optionsRef = state.options;
  buildMain3D(c, $('#main3d'));
  buildCut3D(c, $('#cut3d'));
  buildSplit3D(c, $('#split3d'));
  renderModelGrid(c);
  renderPlan(c);
  renderBuy(c);
  $('#jsonBox').value = JSON.stringify(exportState(), null, 2);
  $('#pricesBox').value = JSON.stringify(state.prices, null, 2);
}

/* ================= UI ================= */
function go(step) {
  $$('.panel').forEach(p => p.classList.toggle('active', p.id === `panel-${step}`));
  $$('#stepsNav button').forEach(b => b.classList.toggle('active', b.dataset.step === step));
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (step === 'results') runOptimize();
  if (step === 'output') renderOutput();
}

function bind() {
  $('#stepsNav').addEventListener('click', e => { const b = e.target.closest('button'); if (b) go(b.dataset.step); });
  $$('[data-next]').forEach(b => b.addEventListener('click', () => go(b.dataset.next)));
  $$('[data-prev]').forEach(b => b.addEventListener('click', () => go(b.dataset.prev)));
  $('#btnCalc').addEventListener('click', () => go('results'));
  $('#btnRecalc').addEventListener('click', runOptimize);
  $('#btnApplyOptions').addEventListener('click', async () => {
    updateSplitHint();
    await runOptimize();
    go('output');
  });
  $('#optSplit').addEventListener('change', updateSplitHint);
  $('#inL').addEventListener('change', updateSplitHint);
  $('#inW').addEventListener('change', updateSplitHint);
  $('#inPreset').addEventListener('change', () => {
    const v = $('#inPreset').value;
    if (v === 'alesis') $('#inKit').value = 22;
    if (v === 'roland') $('#inKit').value = 25;
    if (v === 'nux') $('#inKit').value = 24;
  });
  $('#outTabs').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    $$('#outTabs button').forEach(x => x.classList.toggle('active', x === b));
    $$('.out').forEach(x => x.classList.toggle('active', x.id === `out-${b.dataset.out}`));
  });
  $('#btnExport').addEventListener('click', exportJson);
  $('#fileImport').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try { importJson(JSON.parse(await f.text())); toast('Импортировано'); } catch (err) { toast('Ошибка импорта: ' + err.message); }
  });
  $('#btnReset').addEventListener('click', () => {
    if (!confirm('Сбросить проект?')) return;
    localStorage.removeItem(LS); state = structuredClone(defaults); applyStateToUi(); go('intro'); toast('Сброшено');
  });
  for (const [id, getRef] of [['mainZoom', () => mainView], ['cutZoom', () => cutView], ['splitZoom', () => splitView]]) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.addEventListener('input', e => zoomView(getRef(), +e.target.value));
    el.addEventListener('wheel', e => {
      e.preventDefault();
      const v = Math.min(2.2, Math.max(0.5, +el.value + (e.deltaY > 0 ? -0.08 : 0.08)));
      el.value = v.toFixed(2);
      zoomView(getRef(), v);
    }, { passive: false });
  }
  $('#mainLayers').addEventListener('click', e => {
    const b = e.target.closest('button[data-layer3d]'); if (!b) return;
    const k = b.dataset.layer3d;
    mainLayerState[k] = mainLayerState[k] === false;
    b.classList.toggle('on', mainLayerState[k] !== false);
    if (mainLayerGroups[k]) mainLayerGroups[k].visible = mainLayerState[k] !== false;
  });
  $('#btnMainExplode').addEventListener('click', () => { state.uiExplode = !state.uiExplode; save(); renderOutput(); });
  $('#btnPrint').addEventListener('click', () => window.print());
  $('#btnCutSvg').addEventListener('click', () => { const c = selected(); if (c) cutSvg(c); });
  $('#btnCutDxf').addEventListener('click', () => { const c = selected(); if (c) cutDxf(c); });
  $('#btnCutPrint').addEventListener('click', () => window.print());
  $('#btnPricesApply').addEventListener('click', () => {
    try { state.prices = JSON.parse($('#pricesBox').value); save(); renderResults(); renderOutput(); toast('Цены обновлены'); }
    catch (err) { toast('Ошибка цен: ' + err.message); }
  });
  $('#plan').addEventListener('change', e => {
    const k = e.target?.dataset?.plan; if (!k) return;
    state.progress.steps[k] = e.target.checked; save();
  });
  $('#buy').addEventListener('change', e => {
    const k = e.target?.dataset?.buy; if (!k) return;
    state.progress.buy[k] = e.target.checked; save();
  });
  $('#btnCsv').addEventListener('click', csv);
  $('#btnPrices').addEventListener('click', () => {
    const box = $('#pricesBox'); box.hidden = !box.hidden;
    if (!box.hidden) box.value = JSON.stringify(state.prices, null, 2);
  });
  $('#btnJsonApply').addEventListener('click', () => {
    try { importJson(JSON.parse($('#jsonBox').value)); toast('Применено'); } catch (err) { toast('Ошибка: ' + err.message); }
  });
}

/* ================= INIT ================= */
loadState();
fillSizes();
applyStateToUi();
bind();
if (state.selectedKey) {
  // восстановить результаты без ожидания клика
  current = optimize(state.inputs, materials, state.options, state.prices);
  if (!current.top.some(c => keyOf(c) === state.selectedKey)) state.selectedKey = current.top[0] ? keyOf(current.top[0]) : null;
  renderResults(); renderOutput();
}
