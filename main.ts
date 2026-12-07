// Rubik's Cube solver — my own two-phase (Kociemba-style) solver, written from scratch.
// One program answers all 10 cubes of a set within a fixed node budget (never the clock),
// so two executions write the same bytes. Node 22, standard library only.
//
// How it works: the cube is held in cubie form (corner/edge permutation + orientation).
// Phase 1 searches (iterative deepening A*) for a move sequence that reaches the subgroup G1
// (all corners and edges oriented, E-slice edges in the E slice), guided by two pruning
// tables built by breadth-first search: (E-slice, corner twist) and (E-slice, edge flip).
// Phase 2 finishes inside G1 with the ten G1 moves, guided by two more pruning tables:
// (E-slice permutation, corner permutation) and (E-slice permutation, UD-edge permutation).
// For each phase-1 depth the search tries several phase-1 solutions and keeps the shortest
// total, which is what beats a solver that stops at its first solution.
//
// Move numbers: face*3 + power, faces U R F D L B = 0..5, power 0 = quarter turn,
// 1 = half turn, 2 = counter-quarter. The half-turn metric counts every move as one.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The six clockwise face turns as cubie permutations and orientation deltas.
// cp[i]/ep[i] is the position the piece at position i comes from; co/eo are the
// orientation added at the destination. (The cube's own move definition.)
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet indices (0-based) of each corner and edge, in Kociemba's facelet order
// (faces U R F D L B, nine facelets each, read row by row from outside the cube).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// A cube in cubie form: cp/co (8 corners), ep/eo (12 edges).
function solved() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
// Apply one clockwise face turn (face 0..5) to the cube, in place.
function turnFace(c, face) {
  const m = BASIC[face];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = m.cp[i]; cp[i] = c.cp[f]; co[i] = (c.co[f] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = m.ep[i]; ep[i] = c.ep[f]; eo[i] = (c.eo[f] + m.eo[i]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}
// Apply move number m (face*3 + power) to the cube, in place.
function applyMove(c, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFace(c, face);
}
function applyPath(c, moves) { for (const m of moves) applyMove(c, m); return c; }

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solved();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------- coordinates ----------
// Binomial coefficient, 0 outside its range.
function cnk(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) { s = (s * (n - i)) / (i + 1); }
  return Math.round(s);
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// Corner twist: base-3 digits co[0..6] (co[7] follows from the sum being 0 mod 3).
function twistOf(c) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + c.co[i]; return t; }
function twistToCo(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
// Edge flip: base-2 digits eo[0..10] (eo[11] follows from the sum being even).
function flipOf(c) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i]; return f; }
function flipToEo(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; sum += eo[i]; f = (f / 2) | 0; }
  eo[11] = sum % 2;
  return eo;
}
// E-slice: which 4 of the 12 edge positions hold the E-slice edges (ep 8..11).
function sliceOf(c) {
  // Combinatorial index of the four E-edge positions, flipped so that 0 means
  // the E edges sit in the E slice (positions 8..11), i.e. the solved/G1 state.
  // The raw index of {8,9,10,11} is 494, so slice = 494 - rawIndex.
  const p = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) p.push(i);
  return 494 - (cnk(p[3], 4) + cnk(p[2], 3) + cnk(p[1], 2) + cnk(p[0], 1));
}
function sliceToEp(s) {
  // Decode the combination: find the largest positions p3>p2>p1>p0.
  // Inverse of sliceOf, so decode 494 - s as the raw combinatorial index.
  const p = [0, 0, 0, 0];
  let rest = 494 - s;
  for (let k = 3; k >= 0; k--) {
    let n = k;
    while (cnk(n + 1, k + 1) <= rest) n++;
    p[k] = n;
    rest -= cnk(n, k + 1);
  }
  const ep = new Array(12).fill(-1);
  const restEdges = [0, 1, 2, 3, 4, 5, 6, 7];
  const eEdges = [8, 9, 10, 11];
  let ri = 0, ei = 0;
  for (let i = 0; i < 12; i++) {
    if (ei < 4 && p[ei] === i) { ep[i] = eEdges[ei++]; }
    else ep[i] = restEdges[ri++];
  }
  return ep;
}
// Permutation index (Lehmer code) of an array that is a permutation of 0..n-1.
function permIndex(a) {
  let idx = 0;
  for (let i = 0; i < a.length; i++) {
    let cnt = 0;
    for (let j = i + 1; j < a.length; j++) if (a[j] < a[i]) cnt++;
    idx = idx * (a.length - i) + cnt;
  }
  return idx;
}
function permFromIndex(idx, n) {
  const items = [];
  for (let i = 0; i < n; i++) items.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    out[i] = items.splice(q, 1)[0];
    idx -= q * f;
  }
  return out;
}
function cpOf(c) { return permIndex(c.cp); }
function epOf(c) {
  // In G1 the edges at positions 0..7 are the UD edges (0..7); index their order.
  const a = [];
  for (let i = 0; i < 8; i++) a.push(c.ep[i]);
  return permIndex(a);
}
function spOf(c) {
  const a = [];
  for (let i = 8; i < 12; i++) a.push(c.ep[i] - 8);
  return permIndex(a);
}

// ---------- move tables ----------
// The 10 moves of G1 (phase 2): U U2 U' D D2 D' R2 L2 F2 B2, and their faces.
const G1 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const G1F = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

function buildTwistMove() {
  const t = new Uint16Array(2187 * 18);
  for (let v = 0; v < 2187; v++) {
    const c = solved();
    c.co = twistToCo(v);
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      t[v * 18 + m] = twistOf(d);
    }
  }
  return t;
}
function buildFlipMove() {
  const t = new Uint16Array(2048 * 18);
  for (let v = 0; v < 2048; v++) {
    const c = solved();
    c.eo = flipToEo(v);
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      t[v * 18 + m] = flipOf(d);
    }
  }
  return t;
}
function buildSliceMove() {
  const t = new Uint16Array(495 * 18);
  for (let v = 0; v < 495; v++) {
    const c = solved();
    c.ep = sliceToEp(v);
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      t[v * 18 + m] = sliceOf(d);
    }
  }
  return t;
}
function buildCpMove() {
  const t = new Uint16Array(40320 * 10);
  for (let v = 0; v < 40320; v++) {
    const c = solved();
    c.cp = permFromIndex(v, 8);
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMove(d, G1[k]);
      t[v * 10 + k] = cpOf(d);
    }
  }
  return t;
}
function buildEpMove() {
  const t = new Uint16Array(40320 * 10);
  for (let v = 0; v < 40320; v++) {
    const c = solved();
    c.ep = permFromIndex(v, 8).concat([8, 9, 10, 11]);
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMove(d, G1[k]);
      t[v * 10 + k] = epOf(d);
    }
  }
  return t;
}
function buildSpMove() {
  const t = new Uint8Array(24 * 10);
  for (let v = 0; v < 24; v++) {
    const c = solved();
    c.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permFromIndex(v, 4).map((x) => x + 8));
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMove(d, G1[k]);
      t[v * 10 + k] = spOf(d);
    }
  }
  return t;
}

// ---------- pruning tables ----------
// Breadth-first search over a pair of coordinates: state = a*sizeB + b, and a move
// sends (a, b) to (moveA[a*nMoves+m], moveB[b*nMoves+m]). dist is the fewest moves
// to the solved pair (0, 0); 255 marks pairs no cube can be in.
function buildPruning(sizeA, sizeB, moveA, moveB, nMoves) {
  const n = sizeA * sizeB;
  const dist = new Uint8Array(n).fill(255);
  const q = new Int32Array(n);
  dist[0] = 0;
  q[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s];
    const a = (s / sizeB) | 0, b = s % sizeB;
    const baseA = a * nMoves, baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (dist[ns] === 255) { dist[ns] = d + 1; q[tail++] = ns; }
    }
  }
  return dist;
}

// ---------- search ----------
// Node budgets (counts, never the clock) so the search is deterministic.
const BUDGET1 = 30000000; // phase-1 enumeration nodes per cube, shared across depths
let BUDGET2 = 1000000; // phase-2 nodes per call (mutable: solvePhase2 sets it per call)
const MAX_SOLUTIONS = 300; // phase-1 solutions tried per depth
let nodes1 = 0, nodes2 = 0;

function h1(tw, fl, sl) {
  const a = P1A[sl * 2187 + tw];
  const b = P1B[sl * 2048 + fl];
  return a > b ? a : b;
}
function h2(cp, ep, sp) {
  const a = P2A[sp * 40320 + cp];
  const b = P2B[sp * 40320 + ep];
  return a > b ? a : b;
}

// Phase-1 depth-first search: collect up to `cap` solutions of length <= maxD.
// Returns false when the search must stop (node budget spent or cap reached).
function dfs1(tw, fl, sl, depth, maxD, prevFace, path, out, cap) {
  nodes1++;
  if (nodes1 > BUDGET1) return false;
  const h = h1(tw, fl, sl);
  if (depth + h > maxD) return true;
  if (h === 0) { out.push(path.slice()); return out.length < cap; }
  if (depth === maxD) return true;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0) {
      const opp = (prevFace + 3) % 6;
      if (f === opp && f < prevFace) continue;
    }
    path.push(m);
    const ok = dfs1(TW[tw * 18 + m], FL[fl * 18 + m], SL[sl * 18 + m], depth + 1, maxD, f, path, out, cap);
    path.pop();
    if (!ok) return false;
    if (out.length >= cap) return false;
  }
  return true;
}

// Phase-2 depth-first search: the first solution of length <= maxD, or null.
function dfs2(cp, ep, sp, depth, maxD, prevFace, path) {
  nodes2++;
  if (nodes2 > BUDGET2) return null;
  const h = h2(cp, ep, sp);
  if (depth + h > maxD) return null;
  if (h === 0) return path.slice();
  if (depth === maxD) return null;
  for (let k = 0; k < 10; k++) {
    const f = G1F[k];
    if (f === prevFace) continue;
    if (prevFace >= 0) {
      const opp = (prevFace + 3) % 6;
      if (f === opp && f < prevFace) continue;
    }
    path.push(G1[k]);
    const r = dfs2(CPM[cp * 10 + k], EPM[ep * 10 + k], SPM[sp * 10 + k], depth + 1, maxD, f, path);
    path.pop();
    if (r) return r;
    if (nodes2 > BUDGET2) return null;
  }
  return null;
}
// Phase 2, optimal: iterative deepening from the heuristic up to maxLen.
function solvePhase2(cp, ep, sp, maxLen, budget) {
  const old = BUDGET2;
  if (budget !== undefined) BUDGET2 = budget;
  nodes2 = 0;
  const h0 = h2(cp, ep, sp);
  let result = null;
  for (let d = h0; d <= maxLen; d++) {
    const r = dfs2(cp, ep, sp, 0, d, -1, []);
    if (r) { result = r; break; }
    if (nodes2 > BUDGET2) break;
  }
  BUDGET2 = old;
  return result;
}

// Merge adjacent moves on the same face (U U -> U2, U U' -> nothing, ...).
function cleanup(moves) {
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    const q = m % 3 === 0 ? 1 : m % 3 === 1 ? 2 : 3;
    const last = out.length ? out[out.length - 1] : null;
    if (last && last.f === f) {
      const tot = (last.q + q) % 4;
      out.pop();
      if (tot === 1) out.push({ f, q: 1 });
      else if (tot === 2) out.push({ f, q: 2 });
      else if (tot === 3) out.push({ f, q: 3 });
    } else {
      out.push({ f, q });
    }
  }
  return out.map((o) => o.f * 3 + (o.q === 1 ? 0 : o.q === 2 ? 1 : 2));
}

function solveCube(cube) {
  nodes1 = 0;
  const tw0 = twistOf(cube), fl0 = flipOf(cube), sl0 = sliceOf(cube);
  const h0 = h1(tw0, fl0, sl0);
  // The shallowest phase-1 depth, and its first solution.
  let d1min = -1;
  let first = null;
  for (let d = h0; d <= 13; d++) {
    const sols = [];
    dfs1(tw0, fl0, sl0, 0, d, -1, [], sols, 1);
    if (sols.length > 0) { d1min = d; first = sols[0]; break; }
    if (nodes1 > BUDGET1) break;
  }
  if (!first) return null;
  let best = null, bestLen = Infinity;
  const seen = new Set();
  function tryP1(p1) {
    const key = p1.join(',');
    if (seen.has(key)) return;
    seen.add(key);
    const c = applyPath(cloneCube(cube), p1);
    const cp = cpOf(c), ep = epOf(c), sp = spOf(c);
    // Only a phase-2 shorter than the current best total can improve it.
    // The first solution is capped at 14 phase-2 moves so a bad phase-1
    // state cannot burn the budget on a long optimal search.
    const maxP2 = bestLen === Infinity ? 14 : bestLen - p1.length - 1;
    if (maxP2 < h2(cp, ep, sp)) return;
    const p2 = solvePhase2(cp, ep, sp, maxP2, BUDGET2);
    if (p2) {
      const total = p1.length + p2.length;
      if (total < bestLen) { bestLen = total; best = p1.concat(p2); }
    }
  }
  tryP1(first);
  // Try many phase-1 solutions at the shallowest depths, smallest phase-2
  // lower bound first, and keep the shortest total. A slightly longer
  // phase 1 often leads to a much shorter phase 2, so the minimal phase-1
  // depth alone is not the best total.
  for (let d = d1min; d <= Math.min(d1min + 3, 13); d++) {
    const sols = [];
    dfs1(tw0, fl0, sl0, 0, d, -1, [], sols, MAX_SOLUTIONS);
    const scored = sols.map(p => {
      const c = applyPath(cloneCube(cube), p);
      return { p, h: h2(cpOf(c), epOf(c), spOf(c)) };
    }).sort((a, b) => a.h - b.h);
    for (const cand of scored) {
      if (cand.p.length + cand.h > bestLen) continue;
      tryP1(cand.p);
      if (nodes1 > BUDGET1) break;
    }
    if (nodes1 > BUDGET1) break;
  }
  if (!best) {
    // Last resort: a few phase-1 solutions with a much larger phase-2
    // budget, so the cube always gets an answer.
    const sols = [];
    dfs1(tw0, fl0, sl0, 0, d1min, -1, [], sols, 5);
    for (const p1 of sols.length ? sols : [first]) {
      const c = applyPath(cloneCube(cube), p1);
      const p2 = solvePhase2(cpOf(c), epOf(c), spOf(c), 18, BUDGET2 * 10);
      if (p2) { best = p1.concat(p2); break; }
    }
  }
  if (!best) return null;
  return cleanup(best);
}

// ---------- build the tables once, then answer every instance ----------
const TW = buildTwistMove();
const FL = buildFlipMove();
const SL = buildSliceMove();
const CPM = buildCpMove();
const EPM = buildEpMove();
const SPM = buildSpMove();
const P1A = buildPruning(495, 2187, SL, TW, 18);
const P1B = buildPruning(495, 2048, SL, FL, 18);
const P2A = buildPruning(24, 40320, SPM, CPM, 10);
const P2B = buildPruning(24, 40320, SPM, EPM, 10);

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(s);
  if (!cube) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  if (!moves) throw new Error(`${id}: no solution found`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
