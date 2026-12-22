// seat-solver.js — emboîtement GÉNÉRIQUE de deux pièces d'après leurs formes réelles (aucun cas par pièce).
//
// Pourquoi : certaines liaisons ne passent par aucune primitive nommée (tenon, axe, trou rond…). Une vitre se coince dans la rainure d'un cadre
// (largeur de la fente = épaisseur de la vitre), un volet s'emboîte par ses pattes dans des poches rectangulaires, une porte se loge dans une
// ouverture. La seule information fiable est la géométrie : on cherche donc la pose de l'enfant dans le repère du parent où
//   · les surfaces se TOUCHENT (contact),
//   · rien ne se PÉNÈTRE,
//   · et l'enfant est RETENU sur au moins deux axes (parois qui l'enserrent des deux côtés). Une pièce simplement posée dessus n'est pas un emboîtement.
//
// Les poses trouvées deviennent des connecteurs virtuels `seat` (deux repères confondus, voir registerSeat) : tout le reste de
// l'application (aperçu, choix de la pose, collisions, liens multiples) fonctionne sans changement.
//
// API (navigateur : window.SeatSolver ; Node : module.exports, THREE injecté par setTHREE) :
//   extractMesh(root)                         → Float32Array de triangles (x9 par triangle) dans le repère de `root`
//   solve(parentTris, childTris, options)     → [{matrix:[16], rotation, contact, penetration, captured, score}]  (matrix = enfant dans le repère du parent, colonnes-majeures THREE)
//   registerSeat(parentAnalysis, childAnalysis, seat, key) → ajoute les deux connecteurs `seat` (même clé)
//   autoSeat(parentRoot, parentAnalysis, childRoot, childAnalysis, key, options) → résout puis enregistre ; renvoie les poses
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SeatSolver = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  let T = (typeof THREE !== 'undefined') ? THREE : null;
  const setTHREE = lib => { T = lib; };

  // ---------- paramètres (tout est en LDU) ----------
  const SMALL_TRIANGLE = 10, DETAIL_WEIGHT = 4;   // < 10 LDU² : détail ; son contact compte 4 fois plus
  const DEFAULTS = {
    cell: 1,               // taille des cases de la grille spatiale
    touch: 0.35,           // distance maximale pour compter un contact
    sink: 0.25,            // enfoncement derrière une face au-delà duquel c'est une pénétration
    coarseStep: 2,         // pas de la recherche grossière
    coarseTouch: 0.9,      // tolérance de contact pendant la recherche grossière
    keepCoarse: 10,        // nombre de départs conservés par orientation pour l'affinage
    maxSamples: 700,       // points d'échantillonnage de l'enfant (affinage)
    coarseSamples: 160,    // idem pour la recherche grossière
    margin: 1.5,           // l'enfant peut dépasser du volume du parent de cette marge (ergots, picots)
    minContact: 0.05,      // part minimale des points de l'enfant en contact
    maxPenetration: 0.012, // part maximale des points de l'enfant qui pénètrent
    minCapturedAxes: 2,    // axes sur lesquels l'enfant doit être retenu des deux côtés
    minCaptureHits: 3,     // contacts requis de chaque côté pour compter un axe
    maxSeats: 6
  };

  // ---------- maillage ----------
  function extractMesh(rootObject) {
    rootObject.updateWorldMatrix(true, true);
    const inv = rootObject.matrixWorld.clone().invert(), out = [], v = new T.Vector3(), m = new T.Matrix4();
    rootObject.traverse(o => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
      m.multiplyMatrices(inv, o.matrixWorld);
      const pos = o.geometry.attributes.position, idx = o.geometry.index;
      const get = i => { v.fromBufferAttribute(pos, i).applyMatrix4(m); out.push(v.x, v.y, v.z); };
      if (idx) for (let i = 0; i < idx.count; i++) get(idx.getX(i));
      else for (let i = 0; i < pos.count; i++) get(i);
    });
    return Float32Array.from(out);
  }

  // ---------- surface avec grille spatiale ----------
  function buildSurface(tris, cell, pad) {
    const n = tris.length / 9, nx = new Float32Array(n * 3), d = new Float32Array(n), min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
    const grid = new Map(), key = (i, j, k) => (i + 4096) * 16777216 + (j + 4096) * 4096 + (k + 4096);
    let keep = 0;
    const valid = new Uint8Array(n);
    for (let t = 0; t < n; t++) {
      const o = t * 9, ax = tris[o], ay = tris[o + 1], az = tris[o + 2];
      const e1 = [tris[o + 3] - ax, tris[o + 4] - ay, tris[o + 5] - az], e2 = [tris[o + 6] - ax, tris[o + 7] - ay, tris[o + 8] - az];
      let c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const l = Math.hypot(c[0], c[1], c[2]);
      if (l < 1e-9) continue;
      c = [c[0] / l, c[1] / l, c[2] / l];
      nx[t * 3] = c[0]; nx[t * 3 + 1] = c[1]; nx[t * 3 + 2] = c[2];
      d[t] = c[0] * ax + c[1] * ay + c[2] * az;
      valid[t] = 1; keep++;
      const lo = [0, 1, 2].map(k => Math.min(tris[o + k], tris[o + 3 + k], tris[o + 6 + k]) - pad);
      const hi = [0, 1, 2].map(k => Math.max(tris[o + k], tris[o + 3 + k], tris[o + 6 + k]) + pad);
      for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], lo[k] + pad); max[k] = Math.max(max[k], hi[k] - pad); }
      const i0 = Math.floor(lo[0] / cell), i1 = Math.floor(hi[0] / cell), j0 = Math.floor(lo[1] / cell), j1 = Math.floor(hi[1] / cell), k0 = Math.floor(lo[2] / cell), k1 = Math.floor(hi[2] / cell);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) * (k1 - k0 + 1) > 4000) continue;   // face énorme : ignorée (grandes dalles de remplissage), les arêtes restent couvertes par les voisines
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) {
        const kk = key(i, j, k); let a = grid.get(kk); if (!a) grid.set(kk, a = []); a.push(t);
      }
    }
    return { tris, nx, d, grid, cell, key, min, max, count: n, keep };
  }

  function dist2PointTri(px, py, pz, t, o) {
    const ax = t[o], ay = t[o + 1], az = t[o + 2], bx = t[o + 3], by = t[o + 4], bz = t[o + 5], cx = t[o + 6], cy = t[o + 7], cz = t[o + 8];
    const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az, apx = px - ax, apy = py - ay, apz = pz - az;
    const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
    let qx, qy, qz;
    if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; }
    else {
      const bpx = px - bx, bpy = py - by, bpz = pz - bz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
      if (d3 >= 0 && d4 <= d3) { qx = bx; qy = by; qz = bz; }
      else {
        const vc = d1 * d4 - d3 * d2;
        if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); qx = ax + v * abx; qy = ay + v * aby; qz = az + v * abz; }
        else {
          const cpx = px - cx, cpy = py - cy, cpz = pz - cz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
          if (d6 >= 0 && d5 <= d6) { qx = cx; qy = cy; qz = cz; }
          else {
            const vb = d5 * d2 - d1 * d6;
            if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); qx = ax + w * acx; qy = ay + w * acy; qz = az + w * acz; }
            else {
              const va = d3 * d6 - d5 * d4;
              if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); qx = bx + w * (cx - bx); qy = by + w * (cy - by); qz = bz + w * (cz - bz); }
              else { const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w; }
            }
          }
        }
      }
    }
    const dx = px - qx, dy = py - qy, dz = pz - qz; return dx * dx + dy * dy + dz * dz;
  }

  // Un point : 0 = libre, 1 = contact (face à moins de `touch`), 2 = pénétration (derrière une face proche). `n` reçoit la normale de la face touchée.
  function probe(S, px, py, pz, touch, sink, n) {
    const c = S.cell, list = S.grid.get(S.key(Math.floor(px / c), Math.floor(py / c), Math.floor(pz / c)));
    if (!list) return 0;
    let res = 0, best = 1e9;
    const touch2 = touch * touch;
    for (let q = 0; q < list.length; q++) {
      const t = list[q], o = t * 9, k = t * 3;
      const sd = S.nx[k] * px + S.nx[k + 1] * py + S.nx[k + 2] * pz - S.d[t];
      if (sd > touch || sd < -touch) continue;
      const d2 = dist2PointTri(px, py, pz, S.tris, o);
      if (d2 > touch2) continue;
      if (sd < -sink && d2 < 0.2) { if (n) { n[0] = S.nx[k]; n[1] = S.nx[k + 1]; n[2] = S.nx[k + 2]; } return 2; }
      if (d2 < best) { best = d2; res = 1; if (n) { n[0] = S.nx[k]; n[1] = S.nx[k + 1]; n[2] = S.nx[k + 2]; } }
    }
    return res;
  }

  // ---------- échantillons de l'enfant ----------
  function sampleChild(tris, cap) {
    const seen = new Set(), pts = [], wts = [];
    let weight = 1;
    const add = (x, y, z) => {
      const k = Math.round(x * 4) + ',' + Math.round(y * 4) + ',' + Math.round(z * 4);
      if (!seen.has(k)) { seen.add(k); pts.push(x, y, z); wts.push(weight); }
    };
    for (let o = 0; o < tris.length; o += 9) {
      // aire du triangle : un petit triangle appartient à un détail (picot, patte, nervure) qui sert à retenir la pièce ; une grande face ne fait que glisser
      const ux = tris[o + 3] - tris[o], uy = tris[o + 4] - tris[o + 1], uz = tris[o + 5] - tris[o + 2], vx = tris[o + 6] - tris[o], vy = tris[o + 7] - tris[o + 1], vz = tris[o + 8] - tris[o + 2];
      const area = .5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      weight = area < SMALL_TRIANGLE ? DETAIL_WEIGHT : 1;
      add(tris[o], tris[o + 1], tris[o + 2]); add(tris[o + 3], tris[o + 4], tris[o + 5]); add(tris[o + 6], tris[o + 7], tris[o + 8]);
      add((tris[o] + tris[o + 3] + tris[o + 6]) / 3, (tris[o + 1] + tris[o + 4] + tris[o + 7]) / 3, (tris[o + 2] + tris[o + 5] + tris[o + 8]) / 3);
      add((tris[o] + tris[o + 3]) / 2, (tris[o + 1] + tris[o + 4]) / 2, (tris[o + 2] + tris[o + 5]) / 2);
      add((tris[o + 3] + tris[o + 6]) / 2, (tris[o + 4] + tris[o + 7]) / 2, (tris[o + 5] + tris[o + 8]) / 2);
      add((tris[o] + tris[o + 6]) / 2, (tris[o + 1] + tris[o + 7]) / 2, (tris[o + 2] + tris[o + 8]) / 2);
    }
    const n = pts.length / 3, stride = Math.max(1, Math.ceil(n / cap)), out = [], w = [];
    for (let i = 0; i < n; i += stride) { out.push(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]); w.push(wts[i]); }
    const res = Float32Array.from(out); res.weights = Float32Array.from(w); return res;
  }

  // ---------- les 24 rotations du cube ----------
  function cubeRotations() {
    const out = [], seen = new Set();
    const rot = (ax, ay, az) => new T.Matrix4().makeRotationFromEuler(new T.Euler(ax * Math.PI / 2, ay * Math.PI / 2, az * Math.PI / 2, 'XYZ'));
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) for (let c = 0; c < 4; c++) {
      const m = rot(a, b, c), k = m.elements.map(v => Math.round(v)).join(',');
      if (seen.has(k)) continue; seen.add(k);
      out.push({ euler: [a * 90, b * 90, c * 90], m3: [0, 4, 8, 1, 5, 9, 2, 6, 10].map(i => Math.round(m.elements[i])), matrix: m });
    }
    return out;   // m3 : lignes de la matrice 3×3 entière (r00 r01 r02 r10 …)
  }

  // ---------- évaluation d'une pose ----------
  function evaluate(S, pts, R, tx, ty, tz, touch, sink, maxPen, wantNormals) {
    const n = pts.length / 3, wt = pts.weights; let contact = 0, pen = 0, wcontact = 0;
    const normals = wantNormals ? [] : null, nrm = [0, 0, 0];
    const penLimit = maxPen;
    for (let i = 0; i < n; i++) {
      const x = pts[i * 3], y = pts[i * 3 + 1], z = pts[i * 3 + 2];
      const px = R[0] * x + R[1] * y + R[2] * z + tx, py = R[3] * x + R[4] * y + R[5] * z + ty, pz = R[6] * x + R[7] * y + R[8] * z + tz;
      const r = probe(S, px, py, pz, touch, sink, wantNormals ? nrm : null);
      if (r === 2) { pen++; if (pen > penLimit) return { contact, wcontact, pen, n, aborted: true }; }
      else if (r === 1) { contact++; wcontact += wt ? wt[i] : 1; if (normals) normals.push(nrm[0], nrm[1], nrm[2]); }
    }
    return { contact, wcontact, pen, n, normals };
  }

  // Combien d'axes retiennent l'enfant : contacts de normales opposées (> 0,6 selon l'axe) des deux côtés.
  function capturedAxes(normals, hits) {
    const pos = [0, 0, 0], neg = [0, 0, 0];
    for (let i = 0; i < normals.length; i += 3) for (let a = 0; a < 3; a++) { const v = normals[i + a]; if (v > .6) pos[a]++; else if (v < -.6) neg[a]++; }
    const axes = []; for (let a = 0; a < 3; a++) if (pos[a] >= hits && neg[a] >= hits) axes.push('xyz'[a]);
    return axes;
  }

  // ---------- recherche ----------
  function solve(parentTris, childTris, options) {
    if (!T) throw new Error('SeatSolver : THREE absent (appeler setTHREE).');
    const o = Object.assign({}, DEFAULTS, options || {});
    const S = buildSurface(parentTris, o.cell, o.touch + .3);
    if (!S.keep) return [];
    const childFine = sampleChild(childTris, o.maxSamples), childCoarse = sampleChild(childTris, o.coarseSamples);
    // boîte englobante de l'enfant (par rotation)
    const cmin = [1e9, 1e9, 1e9], cmax = [-1e9, -1e9, -1e9];
    for (let i = 0; i < childTris.length; i += 3) for (let k = 0; k < 3; k++) { cmin[k] = Math.min(cmin[k], childTris[i + k]); cmax[k] = Math.max(cmax[k], childTris[i + k]); }
    const rots = cubeRotations(), results = [];
    const rotBox = m3 => {
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (let cx = 0; cx < 2; cx++) for (let cy = 0; cy < 2; cy++) for (let cz = 0; cz < 2; cz++) {
        const p = [cx ? cmax[0] : cmin[0], cy ? cmax[1] : cmin[1], cz ? cmax[2] : cmin[2]];
        for (let r = 0; r < 3; r++) { const v = m3[r * 3] * p[0] + m3[r * 3 + 1] * p[1] + m3[r * 3 + 2] * p[2]; lo[r] = Math.min(lo[r], v); hi[r] = Math.max(hi[r], v); }
      }
      return { lo, hi };
    };
    const deadline = o.timeBudgetMs ? Date.now() + o.timeBudgetMs : Infinity;
    for (const rot of rots) {
      if (Date.now() > deadline) break;
      const box = rotBox(rot.m3), R = rot.m3;
      // l'enfant doit tenir dans le volume du parent (à la marge près)
      const range = [0, 1, 2].map(k => [S.min[k] - box.lo[k] - o.margin, S.max[k] - box.hi[k] + o.margin]);
      if (range.some(r => r[1] < r[0] - 1e-6)) continue;
      // 1. grossier
      const coarse = [];
      const steps = range.map(r => { const a = []; for (let v = r[0]; v <= r[1] + 1e-6; v += o.coarseStep) a.push(v); if (!a.length) a.push((r[0] + r[1]) / 2); return a; });
      const budget = Math.max(2, Math.floor(childCoarse.length / 3 * o.maxPenetration * 4));
      for (const tx of steps[0]) for (const ty of steps[1]) for (const tz of steps[2]) {
        const e = evaluate(S, childCoarse, R, tx, ty, tz, o.coarseTouch, o.sink, budget, false);
        if (e.aborted) continue;
        coarse.push({ tx, ty, tz, score: e.wcontact - 8 * e.pen });
      }
      if (!coarse.length) continue;
      coarse.sort((a, b) => b.score - a.score);
      // 2. affinage autour des meilleurs départs
      const refined = [];
      for (const c of coarse.slice(0, o.keepCoarse)) {
        let best = null, finals = [];
        for (const step of [1, .5, .25]) {
          const cx = best ? best.tx : c.tx, cy = best ? best.ty : c.ty, cz = best ? best.tz : c.tz, span = step === 1 ? o.coarseStep : step * 2;
          for (let ix = -span; ix <= span + 1e-6; ix += step) for (let iy = -span; iy <= span + 1e-6; iy += step) for (let iz = -span; iz <= span + 1e-6; iz += step) {
            const tx = cx + ix, ty = cy + iy, tz = cz + iz;
            const e = evaluate(S, childFine, R, tx, ty, tz, o.touch, o.sink, Math.ceil(childFine.length / 3 * o.maxPenetration * 2), false);
            if (e.aborted) continue;
            const s = e.wcontact - 8 * e.pen;
            if (!best || s > best.score) best = { tx, ty, tz, score: s, contact: e.contact, pen: e.pen };
            if (step === .25) finals.push({ tx, ty, tz, score: s });
          }
        }
        if (best) refined.push(best);
        // plusieurs poses voisines du sommet : celle qui retient sur le plus d'axes n'est pas toujours la plus « collée »
        finals.sort((a, b) => b.score - a.score);
        finals.slice(1, 5).forEach(f => { if (Math.hypot(f.tx - best.tx, f.ty - best.ty, f.tz - best.tz) >= .25) refined.push(f); });
      }
      for (const b of refined) {
        const e = evaluate(S, childFine, R, b.tx, b.ty, b.tz, o.touch, o.sink, 1e9, true), n = e.n;
        const axes = capturedAxes(e.normals, o.minCaptureHits);
        results.push({
          rotation: rot.euler, m3: R, tx: b.tx, ty: b.ty, tz: b.tz, contact: e.contact / n, penetration: e.pen / n, captured: axes, samples: n,
          score: e.wcontact - 8 * e.pen
        });
      }
    }
    // filtrage : contact suffisant, pénétration faible, retenue sur assez d'axes
    let good = results.filter(r => r.contact >= o.minContact && r.penetration <= o.maxPenetration && r.captured.length >= o.minCapturedAxes);
    good.sort((a, b) => (b.captured.length - a.captured.length) || (b.score - a.score));
    // doublons : même pose, ou même nuage de points (pièce symétrique)
    const unique = [], sig = r => {
      const pts = childCoarse, set = new Set();
      for (let i = 0; i < pts.length; i += 3) {
        const x = pts[i], y = pts[i + 1], z = pts[i + 2];
        set.add(Math.round((r.m3[0] * x + r.m3[1] * y + r.m3[2] * z + r.tx) * 2) + ',' + Math.round((r.m3[3] * x + r.m3[4] * y + r.m3[5] * z + r.ty) * 2) + ',' + Math.round((r.m3[6] * x + r.m3[7] * y + r.m3[8] * z + r.tz) * 2));
      }
      return set;
    };
    for (const r of good) {
      const s = sig(r);
      if (unique.some(u => { let same = 0; s.forEach(k => { if (u.sig.has(k)) same++; }); return same / s.size > .93; })) continue;
      r.sig = s; unique.push(Object.assign(r, { sig: s }));
      if (unique.length >= o.maxSeats) break;
    }
    return unique.map(r => {
      const m = new T.Matrix4().set(r.m3[0], r.m3[1], r.m3[2], r.tx, r.m3[3], r.m3[4], r.m3[5], r.ty, r.m3[6], r.m3[7], r.m3[8], r.tz, 0, 0, 0, 1);
      return { matrix: m.elements.slice(), rotation: r.rotation, translation: [r.tx, r.ty, r.tz].map(v => Math.round(v * 100) / 100), contact: r.contact, penetration: r.penetration, captured: r.captured, score: r.score };
    });
  }

  // ---------- connecteurs virtuels ----------
  // Deux repères confondus : l'enfant à son origine ; le parent au point image, orienté pour que connect() (parent × RotY(π) × inverse(enfant)) redonne exactement la pose trouvée.
  function registerSeat(parentAnalysis, childAnalysis, seat, key) {
    const M = new T.Matrix4().fromArray(seat.matrix), flip = new T.Matrix4().makeRotationY(Math.PI), F = M.clone().multiply(flip);
    const p = new T.Vector3().setFromMatrixPosition(F), x = new T.Vector3(), y = new T.Vector3(), z = new T.Vector3();
    F.extractBasis(x, y, z);
    const r3 = v => v.map(q => Math.round(q * 1e4) / 1e4 + 0), common = { type: 'seat', face: 'seat', seatKey: key, radius: 1, diameter: 2, depth: 0, confidence: 3, rod: false, hole: false, blind: false, virtual: true, fromSource: true, source: 'seat-solver' };
    const parent = Object.assign({ name: 'seat-' + key, role: 'input', position: r3(p.toArray()), axis: r3(z.toArray()), up: r3(y.toArray()), seatScore: seat.score, seatContact: seat.contact }, common);
    const child = Object.assign({ name: 'seat-' + key, role: 'output', position: [0, 0, 0], axis: [0, 0, 1], up: [0, 1, 0] }, common);
    (parentAnalysis.connectors || (parentAnalysis.connectors = [])).push(parent);
    (childAnalysis.connectors || (childAnalysis.connectors = [])).push(child);
    return { parent, child };
  }

  function autoSeat(parentRoot, parentAnalysis, childRoot, childAnalysis, key, options) {
    const seats = solve(extractMesh(parentRoot), extractMesh(childRoot), options);
    seats.forEach((s, i) => registerSeat(parentAnalysis, childAnalysis, s, key + ':' + i));
    return seats;
  }

  // Évalue UNE pose donnée (matrice 3×3 entière à plat + translation) : utile pour vérifier une pose connue ou régler les seuils.
  function scorePose(parentTris, childTris, m3, t, options) {
    const o = Object.assign({}, DEFAULTS, options || {}), S = buildSurface(parentTris, o.cell, o.touch + .3), pts = sampleChild(childTris, o.maxSamples);
    const e = evaluate(S, pts, m3, t[0], t[1], t[2], o.touch, o.sink, 1e9, true);
    return { contact: e.contact / e.n, penetration: e.pen / e.n, captured: capturedAxes(e.normals, o.minCaptureHits), samples: e.n, score: e.wcontact - 8 * e.pen };
  }

  return { setTHREE, extractMesh, solve, scorePose, registerSeat, autoSeat, DEFAULTS };
}));
