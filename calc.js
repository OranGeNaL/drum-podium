/* Расчётная модель подиума. Чистые функции, без DOM. */

export const G = 9.80665;
export const E_PLY = 6500;      // Н/мм²
export const NU = 0.3;
export const PLY_DENSITY = 650; // кг/м³
export const TOP_CARPET = 2.5;  // кг/м²
export const K_DESIGN = 2.0;
export const UTIL_STATIC = 0.85;
export const UTIL_DYN = 0.90;
export const DEFL_LIMIT = 4.5;
export const MAX_SPAN = 600;
export const MAX_EDGE = 150;
export const MIN_PADS = 12;
export const MAX_PADS = 40;
export const MIN_H = 60;
export const MAX_H = 120;

const Q_TAB = [0.3, 0.8, 1.0, 1.5, 2.0, 3.0, 4.0, 6.0];
const SIGREL = [0.727, 0.909, 0.909, 0.955, 0.955, 1.0, 1.027, 1.073];

export function interp(x, xs, ys) {
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  for (let i = 0; i < xs.length - 1; i++) {
    if (xs[i] <= x && x <= xs[i + 1]) {
      const f = (x - xs[i]) / (xs[i + 1] - xs[i]);
      return ys[i] + f * (ys[i + 1] - ys[i]);
    }
  }
  return ys[ys.length - 1];
}

export function qShape(side, thick) { return side / (4 * thick); }
export function allowStatic(grade, q) { return grade.sigStat * interp(q, Q_TAB, SIGREL); }
export function allowDynamic(grade, q) { return grade.sigDyn * interp(q, Q_TAB, SIGREL); }

export function padLayout(L, W, nx, ny, e, front, rear) {
  const pads = [];
  for (let j = 0; j < ny; j++) {
    const y = e + j * (W - 2 * e) / (ny - 1);
    const a = j < ny / 2 ? front : rear;
    for (let i = 0; i < nx; i++) {
      const x = e + i * (L - 2 * e) / (nx - 1);
      pads.push({ x, y, a, ix: i, iy: j });
    }
  }
  return pads;
}

export function tributary(pads, L, W, nx, ny) {
  const xs = [], ys = [];
  for (let i = 0; i < nx; i++) xs.push(pads[i].x);
  for (let j = 0; j < ny; j++) ys.push(pads[j * nx].y);
  const xb = [0], yb = [0];
  for (let i = 0; i < nx - 1; i++) xb.push((xs[i] + xs[i + 1]) / 2);
  xb.push(L);
  for (let j = 0; j < ny - 1; j++) yb.push((ys[j] + ys[j + 1]) / 2);
  yb.push(W);
  return pads.map(p => (xb[p.ix + 1] - xb[p.ix]) * (yb[p.iy + 1] - yb[p.iy]));
}

function nearest4(pads, px, py, m, loads) {
  const d = pads.map(p => Math.hypot(p.x - px, p.y - py));
  const idx = d.map((v, i) => i).sort((a, b) => d[a] - d[b]).slice(0, 4);
  const w = idx.map(i => 1 / (d[i] * d[i] + 1e-6));
  const sum = w.reduce((a, b) => a + b, 0);
  idx.forEach((i, k) => { loads[i] += m * w[k] / sum; });
}

export function pointMasses(inputs) {
  const { L, W, drummer, kit, stool } = inputs;
  const seat = 0.85, ped = 0.15;
  const base = Math.min(600, W * 0.45);
  const cx = L / 2, cy = W * 0.72;
  const kitScale = kit / 22;
  return [
    { x: cx, y: cy + base / 2, m: (stool + seat * drummer) / 3 },
    { x: cx - base * Math.cos(Math.PI / 6) / 2, y: cy - base / 4, m: (stool + seat * drummer) / 3 },
    { x: cx + base * Math.cos(Math.PI / 6) / 2, y: cy - base / 4, m: (stool + seat * drummer) / 3 },
    { x: 0.58 * L, y: 0.715 * W, m: 0.55 * ped * drummer },
    { x: 0.42 * L, y: 0.715 * W, m: 0.45 * ped * drummer },
    { x: 0.26 * L, y: 0.23 * W, m: 2.5 * kitScale },
    { x: 0.74 * L, y: 0.23 * W, m: 2.5 * kitScale },
    { x: 0.26 * L, y: 0.53 * W, m: 2.5 * kitScale },
    { x: 0.74 * L, y: 0.53 * W, m: 2.5 * kitScale },
    { x: 0.20 * L, y: 0.69 * W, m: 4.0 * kitScale },
    { x: 0.50 * L, y: 0.52 * W, m: 8.0 * kitScale }
  ];
}

export function computeCandidate(inputs, grade, cfg, options, prices) {
  const { L, W, topThk, bottomThk, foamT, nx, ny, e, front, rear } = cfg;
  const pads = padLayout(L, W, nx, ny, e, front, rear);
  if (pads.length < MIN_PADS || pads.length > MAX_PADS) return null;
  const sx = (L - 2 * e) / (nx - 1);
  const sy = (W - 2 * e) / (ny - 1);
  const span = Math.max(sx, sy), aspect = span / Math.min(sx, sy);
  if (span > MAX_SPAN || e > MAX_EDGE) return null;
  if (Math.min(sx, sy) < Math.max(front, rear) + 10) return null;

  const trib = tributary(pads, L, W, nx, ny);
  const topMass = L * W * topThk / 1e9 * PLY_DENSITY;
  const carpet = TOP_CARPET * L * W / 1e6;
  let cldMass = 0;
  if (options.cld) {
    const dens = options.cldThk <= 2 ? 3.2 : options.cldThk <= 2.5 ? 4.0 : 4.8;
    cldMass = dens * (options.cldCover / 100) * L * W / 1e6;
  }
  const baseMass = topMass + carpet + cldMass;
  const base = pads.map((p, i) => baseMass * trib[i] / (L * W));
  const loads = base.slice();
  for (const p of pointMasses(inputs)) nearest4(pads, p.x, p.y, p.m, loads);

  const sig = pads.map((p, i) => loads[i] * G / (p.a * p.a));
  const smax = Math.max(...sig);
  let util = 0, dynUtil = 0;
  pads.forEach((p, i) => {
    const q = qShape(p.a, foamT);
    const u = sig[i] / allowStatic(grade, q);
    const du = sig[i] * K_DESIGN / allowDynamic(grade, q);
    if (u > util) util = u;
    if (du > dynUtil) dynUtil = du;
  });

  const K = pads.reduce((s, p) => s + grade.eDyn * p.a * p.a / foamT, 0);
  const isolatedMass = baseMass + inputs.drummer + inputs.kit + inputs.stool;
  const fn = Math.sqrt(K * 1000 / isolatedMass) / (2 * Math.PI);
  const D = E_PLY * Math.pow(topThk, 3) / (12 * (1 - NU * NU));
  const plateDefl = 0.0116 * Math.sqrt(aspect) * (100 * G) * span * span / D;
  const sink = foamT * 0.10 * (smax / grade.hard10);
  const defl = sink + plateDefl;

  // Edge check
  let edge40 = 0, edge80 = 0;
  for (const load of [40, 80]) {
    const l = new Array(pads.length).fill(0);
    const pts = [[L / 2, 20], [L / 2, W - 20], [20, W / 2], [L - 20, W / 2]];
    for (const [px, py] of pts) nearest4(pads, px, py, load, l);
    let worst = 0;
    for (let i = 0; i < pads.length; i++) {
      const q = qShape(pads[i].a, foamT);
      const u = l[i] * G / (pads[i].a * pads[i].a) / allowStatic(grade, q);
      if (u > worst) worst = u;
    }
    if (load === 40) edge40 = worst; else edge80 = worst;
  }

  const layers = Number.isInteger(foamT / 25) ? foamT / 25 : foamT / 12.5;
  const layerThk = Number.isInteger(foamT / 25) ? 25 : 12.5;
  const padArea = pads.reduce((s, p) => s + p.a * p.a, 0) / 1e6;
  const materialArea = padArea * layers;
  const foamPrice = priceFoam(prices, grade, layerThk) * materialArea;
  const height = topThk + bottomThk + foamT;
  const reasons = [];
  if (height < MIN_H) reasons.push("высота < 60 мм");
  if (height > MAX_H) reasons.push("высота > 120 мм");
  if (util > UTIL_STATIC) reasons.push("перегруз статики");
  if (dynUtil > UTIL_DYN) reasons.push("перегруз динамики");
  if (defl > DEFL_LIMIT) reasons.push("прогиб > 4.5 мм");
  if (span > MAX_SPAN) reasons.push("шаг > 600 мм");
  const feasible = reasons.length === 0;

  return {
    L, W, brand: grade.brand, gradeId: grade.id, gradeName: grade.name,
    color: grade.color, grade, topThk, bottomThk, foamT, layers, layerThk,
    height, nx, ny, e, front, rear, pads, padCount: pads.length,
    padArea, materialArea, span, fn, smax, util, dynUtil, edge40, edge80,
    sink, plateDefl, defl, isolatedMass, cldMass, foamPrice,
    price: foamPrice, feasible, reasons
  };
}

function priceFoam(prices, grade, layerThk) {
  const per = prices.foamPerM2?.[grade.brand]?.[grade.id] ?? 15000;
  return layerThk < 25 ? per / 2 : per;
}

/* Простой, но устойчивый раскрой полками. Прямоугольники можно вращать. */
export function packRects(rects, sheetW, sheetL, kerf = 1.5) {
  const items = rects.map((r, i) => ({
    w: r.w, h: r.h, id: r.id ?? i
  })).sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h));
  const sheets = [];
  for (const it of items) {
    let placed = false;
    for (const sh of sheets) {
      if (tryPlace(sh, it, kerf)) { placed = true; break; }
    }
    if (!placed) {
      const sh = { w: sheetW, l: sheetL, pieces: [], rows: [], used: 0 };
      if (!tryPlace(sh, it, kerf)) return null;
      sheets.push(sh);
    }
  }
  return sheets;
}

function tryPlace(sheet, item, kerf) {
  const orients = [
    { w: item.w, h: item.h, rotate: false },
    { w: item.h, h: item.w, rotate: true }
  ];
  for (const o of orients) {
    if (o.w > sheet.w || o.h > sheet.l) continue;
    for (const row of sheet.rows) {
      if (o.h <= row.h && row.x + o.w <= sheet.w) {
        const piece = { x: row.x, y: row.y, w: o.w, h: o.h, id: item.id, rotate: o.rotate };
        sheet.pieces.push(piece); row.x += o.w + kerf; sheet.used += o.w * o.h;
        return true;
      }
    }
    const last = sheet.rows.length ? sheet.rows[sheet.rows.length - 1] : null;
    const y = last ? last.y + last.h + kerf : 0;
    if (y + o.h <= sheet.l && o.w <= sheet.w) {
      const row = { x: o.w + kerf, y, h: o.h };
      sheet.rows.push(row);
      sheet.pieces.push({ x: 0, y, w: o.w, h: o.h, id: item.id, rotate: o.rotate });
      sheet.used += o.w * o.h;
      return true;
    }
  }
  return false;
}

export function optimize(inputs, materials, options, prices) {
  const { L, W } = inputs;
  const topOpts = [18, 21];
  const bottomOpts = [9, 12, 15];
  const foamOpts = [25, 50, 75, 100];
  const es = [110, 140];
  const policies = [];
  for (const s of [80, 90, 100, 110, 120, 130, 140]) policies.push([s, s]);
  const pairs = [[80, 120], [90, 130], [100, 140], [100, 150], [120, 160]];
  for (const [f, r] of pairs) policies.push([f, r]);

  const all = [];
  const feasibleAll = [];
  const targetFn = options.targetFn ?? 20;
  const seen = new Set();
  const grades = materials.brands.flatMap(b => b.grades.map(g => ({ ...g, brand: b.name })));
  for (const grade of grades) {
    for (const foamT of foamOpts) {
      for (const topThk of topOpts) {
        for (const bottomThk of bottomOpts) {
          const height = topThk + bottomThk + foamT;
          if (height < MIN_H || height > MAX_H) continue;
          for (const nx of [4, 5, 6]) {
            for (const ny of [4, 5, 6]) {
              const n = nx * ny;
              if (n < MIN_PADS || n > MAX_PADS) continue;
              if ((L - 200) / (nx - 1) > MAX_SPAN) continue;
              for (const e of es) {
                for (const [front, rear] of policies) {
                  if (!grade.sheets.some(s => Math.max(front, rear) <= Math.min(s.w, s.l))) continue;
                  const key = [grade.brand, grade.id, foamT, topThk, bottomThk, nx, ny, e, front, rear].join("|");
                  if (seen.has(key)) continue;
                  seen.add(key);
                  const c = computeCandidate(inputs, grade, {
                    L, W, topThk, bottomThk, foamT, nx, ny, e, front, rear
                  }, options, prices);
                  if (c && c.feasible) {
                    feasibleAll.push(c);
                    if (c.fn <= targetFn) all.push(c);
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  if (!all.length && !feasibleAll.length) return { all: [], top: [] };
  if (!all.length) { all.push(...feasibleAll); all.forEach(c => c.fnWarning = true); }
  const byArea = [...all].sort((a, b) => a.materialArea - b.materialArea || a.fn - b.fn);
  const byFn = [...all].sort((a, b) => a.fn - b.fn || a.materialArea - b.materialArea);
  const chosen = [];
  const add = (c, kind) => {
    if (!c) return;
    const k = [c.brand, c.gradeId, c.topThk, c.bottomThk, c.foamT, c.nx, c.ny, c.e, c.front, c.rear].join("|");
    if (chosen.some(x => x._key === k)) return;
    chosen.push({ ...c, _key: k, kind });
  };
  add(byArea[0], "мин. расход");
  add(byFn[0], "лучшая изоляция");
  const minA = byArea[0].materialArea, minF = byFn[0].fn;
  const bal = all.map(c => ({ ...c, score: (c.materialArea / minA) * (c.fn / minF) }))
    .sort((a, b) => a.score - b.score || a.materialArea - b.materialArea)[0];
  add(bal, "баланс");
  for (const c of byArea) {
    if (chosen.length >= 3) break;
    if (chosen.some(x => x.brand === c.brand && x.gradeId === c.gradeId)) continue;
    add(c, "альтернатива");
  }
  return { all, top: chosen };
}

export function makeStuds(candidate) {
  const { L, W, nx, ny, e } = candidate;
  const xs = [], ys = [];
  for (let i = 0; i < nx - 1; i++) xs.push(e + (i + 0.5) * (L - 2 * e) / (nx - 1));
  for (let j = 0; j < ny - 1; j++) ys.push(e + (j + 0.5) * (W - 2 * e) / (ny - 1));
  const points = [];
  for (const y of ys) for (const x of xs) points.push({ x, y });
  const step = Math.max(1, Math.ceil(points.length / 20));
  return points.filter((_, i) => i % step === 0);
}

export function studLength(height) {
  const std = [120, 150, 200, 250, 300];
  return std.find(v => v >= height + 32) ?? Math.ceil((height + 32) / 10) * 10;
}
