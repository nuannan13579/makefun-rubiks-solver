// A two-phase 3x3x3 Rubik's Cube solver, written from scratch for make.fun's
// "Build the best Rubik's Cube solver" bounty (rubiks-cube-solver-01).
//
// The program reads every <id>/cube.txt under MAKEFUN_INPUT_DIR (a 54-letter facelet string in
// Kociemba's order: faces U, R, F, D, L, B, nine facelets each) and writes <id>/solution.txt under
// MAKEFUN_OUTPUT_DIR: a space-separated move string in the half-turn metric that solves the cube.
//
// Method (the classic two-phase decomposition, implemented here from the cubie model up):
//   phase 1 searches the (corner twist, edge flip, slice position) coordinates with IDA* and two
//     BFS pruning tables, and stops when orientations are solved and the four middle-layer edges
//     sit in the middle layer, i.e. the cube lies in the subgroup <U, D, R2, F2, L2, B2>;
//   phase 2 searches inside that subgroup over (corner permutation, UD-edge permutation, slice
//     permutation) with IDA* and two more pruning tables.
// The driver enumerates phase-1 solutions by increasing length and keeps the shortest complete
// solution found within a fixed node budget, so a run is deterministic: same input, same output.
// When a cube's best stays at 20 moves or more, the driver also solves the inverse cube (the
// two-phase split falls differently there) and keeps the shorter of the two solutions.
// A wall-clock guard far above the expected runtime only protects the set's time budget; in
// normal operation the node budget binds long before it can trigger.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cubie model
// Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edges:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR.
// A cube is { cp, co, ep, eo }: permutations and orientations of the cubies. The six clockwise
// quarter turns below are the definition of the cube itself, on the net the task states.

const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const solvedCube = () => ({
  cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
});

// out = s followed by m: the cubie that sits at position i afterwards is the one m brings there.
function applyMove(s, m, out) {
  for (let i = 0; i < 8; i++) {
    const j = m.cp[i];
    out.cp[i] = s.cp[j];
    out.co[i] = (s.co[j] + m.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const j = m.ep[i];
    out.ep[i] = s.ep[j];
    out.eo[i] = (s.eo[j] + m.eo[i]) % 2;
  }
  return out;
}

// The 18 moves: index face * 3 + power, power 0 = clockwise quarter, 1 = half, 2 = counter-clockwise.
const MOVES = [];
for (let f = 0; f < 6; f++) {
  let cur = BASIC[f];
  MOVES.push(cur);
  for (let p = 1; p < 3; p++) {
    cur = applyMove(cur, BASIC[f], solvedCube());
    MOVES.push(cur);
  }
}
const FACE_NAME = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U, R, F, D, L, B
const moveName = (m) => FACE_NAME[(m / 3) | 0] + (m % 3 === 0 ? '' : m % 3 === 1 ? '2' : "'");

// ------------------------------------------------------------------ facelets -> cubies
// Facelet slots of each corner and edge position on the net (face * 9 + slot, slots row by row),
// the U/D facelet of a corner first, the primary facelet of an edge first.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLORS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLORS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const byColors = (table) => {
  const map = new Map();
  table.forEach((name, i) => map.set([...name].sort().join(''), i));
  return map;
};
const CORNER_BY_COLORS = byColors(CORNER_COLORS);
const EDGE_BY_COLORS = byColors(EDGE_COLORS);

function fromFacelets(str) {
  const cube = solvedCube();
  for (let i = 0; i < 8; i++) {
    const slots = CORNER_FACELET[i];
    const colors = slots.map((s) => str[s]);
    let ori = 0;
    while (ori < 3 && colors[ori] !== 'U' && colors[ori] !== 'D') ori++;
    cube.cp[i] = CORNER_BY_COLORS.get([...colors].sort().join(''));
    cube.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const slots = EDGE_FACELET[i];
    const colors = slots.map((s) => str[s]);
    const cubie = EDGE_BY_COLORS.get([...colors].sort().join(''));
    cube.ep[i] = cubie;
    // Orientation 0 when the primary slot shows the cubie's primary colour: its U/D colour for a
    // UD edge, its F/B colour for a middle-layer edge.
    const home = EDGE_COLORS[cubie];
    const primary = cubie < 8 ? (home.includes('U') ? 'U' : 'D') : (home.includes('F') ? 'F' : 'B');
    cube.eo[i] = colors[0] === primary ? 0 : 1;
  }
  return cube;
}

const isSolved = (c) =>
  c.cp.every((v, i) => v === i) && c.co.every((v) => v === 0) &&
  c.ep.every((v, i) => v === i) && c.eo.every((v) => v === 0);

// ------------------------------------------------------------------ coordinates
// Phase 1: twist (0..2186), flip (0..2047), slice (0..494, the set of positions the four
// middle-layer edges occupy, ranked in colex order; the goal value has them at 8, 9, 10, 11).
// Phase 2: cornerPerm (0..40319), udEdgePerm (0..40319), slicePerm (0..23), all Lehmer ranks.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const COMB = Array.from({ length: 13 }, () => new Array(6).fill(0));
for (let n = 0; n < 13; n++) {
  COMB[n][0] = 1;
  for (let k = 1; k < 6 && k <= n; k++) COMB[n][k] = COMB[n - 1][k - 1] + COMB[n - 1][k];
}

function rankTwist(co) { let r = 0; for (let i = 0; i < 7; i++) r = r * 3 + co[i]; return r; }
function unrankTwist(r) {
  const co = new Array(8).fill(0); let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = r % 3; s += co[i]; r = (r / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function rankFlip(eo) { let r = 0; for (let i = 0; i < 11; i++) r = r * 2 + eo[i]; return r; }
function unrankFlip(r) {
  const eo = new Array(12).fill(0); let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = r % 2; s += eo[i]; r = (r / 2) | 0; }
  eo[11] = s % 2;
  return eo;
}
function rankSlice(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return COMB[p[0]][1] + COMB[p[1]][2] + COMB[p[2]][3] + COMB[p[3]][4];
}
function unrankSlice(r) {
  const pos = new Array(4);
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (COMB[p + 1][k] <= r) p++;
    r -= COMB[p][k];
    pos[k - 1] = p;
  }
  return pos;
}
const SLICE_GOAL = rankSlice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

function rankPerm(p) {
  let r = 0;
  for (let i = 0; i < p.length; i++) {
    let c = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++;
    r += c * FACT[p.length - 1 - i];
  }
  return r;
}
function unrankPerm(n, r) {
  const avail = Array.from({ length: n }, (_, i) => i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const idx = (r / FACT[n - 1 - i]) | 0;
    r -= idx * FACT[n - 1 - i];
    p[i] = avail.splice(idx, 1)[0];
  }
  return p;
}

// ------------------------------------------------------------------ move tables
// For every coordinate, the coordinate of the cube after each of the 18 moves, built by applying
// the move to a representative cubie cube of that coordinate and ranking the result.
function buildTables() {
  const T = {};
  const rep = (fill) => { const c = solvedCube(); fill(c); return c; };

  T.twist = new Uint16Array(2187 * 18);
  T.flip = new Uint16Array(2048 * 18);
  T.slice = new Uint16Array(495 * 18);
  for (let t = 0; t < 2187; t++) {
    const c = rep((x) => { x.co = unrankTwist(t); });
    for (let m = 0; m < 18; m++) T.twist[t * 18 + m] = rankTwist(applyMove(c, MOVES[m], solvedCube()).co);
  }
  for (let f = 0; f < 2048; f++) {
    const c = rep((x) => { x.eo = unrankFlip(f); });
    for (let m = 0; m < 18; m++) T.flip[f * 18 + m] = rankFlip(applyMove(c, MOVES[m], solvedCube()).eo);
  }
  for (let s = 0; s < 495; s++) {
    const c = rep((x) => {
      const pos = unrankSlice(s);
      const ep = new Array(12);
      let sliceEdge = 8, other = 0;
      for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? sliceEdge++ : other++;
      x.ep = ep;
    });
    for (let m = 0; m < 18; m++) T.slice[s * 18 + m] = rankSlice(applyMove(c, MOVES[m], solvedCube()).ep);
  }

  T.corner = new Uint16Array(40320 * 18);
  T.udEdge = new Uint16Array(40320 * 18);
  T.slicePerm = new Uint16Array(24 * 18);
  for (let p = 0; p < 40320; p++) {
    const perm = unrankPerm(8, p);
    const cc = rep((x) => { x.cp = perm.slice(); });
    const ec = rep((x) => { x.ep = perm.concat([8, 9, 10, 11]); });
    for (let m = 0; m < 18; m++) {
      T.corner[p * 18 + m] = rankPerm(applyMove(cc, MOVES[m], solvedCube()).cp);
      const nep = applyMove(ec, MOVES[m], solvedCube()).ep;
      // Only the phase-2 moves keep the UD edges inside their own eight positions; other entries
      // are never read and stay 0.
      T.udEdge[p * 18 + m] = nep.slice(0, 8).every((v) => v < 8) ? rankPerm(nep.slice(0, 8)) : 0;
    }
  }
  for (let s = 0; s < 24; s++) {
    const perm = unrankPerm(4, s);
    const c = rep((x) => { x.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(perm.map((v) => v + 8)); });
    for (let m = 0; m < 18; m++) {
      const nep = applyMove(c, MOVES[m], solvedCube()).ep;
      T.slicePerm[s * 18 + m] = nep.slice(8).every((v) => v >= 8) ? rankPerm(nep.slice(8).map((v) => v - 8)) : 0;
    }
  }
  return T;
}

// ------------------------------------------------------------------ pruning tables
// Breadth-first distances from the goal of each coordinate pair. The phase-1 tables pair the
// slice with twist and with flip; the phase-2 tables pair the slice permutation with each of the
// two permutations. Distances are exact for the pair, hence an admissible heuristic for the whole.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U, U2, U', D, D2, D', R2, F2, L2, B2

function bfsPairs(sizeA, sizeB, startA, startB, moves, tableA, tableB) {
  const dist = new Uint8Array(sizeA * sizeB).fill(255);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  const start = startA * sizeB + startB;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0, b = cur % sizeB;
    const d = dist[cur] + 1;
    for (const m of moves) {
      const nxt = tableA[a * 18 + m] * sizeB + tableB[b * 18 + m];
      if (dist[nxt] === 255) { dist[nxt] = d; queue[tail++] = nxt; }
    }
  }
  return dist;
}

function buildPruning(T) {
  const ALL = Array.from({ length: 18 }, (_, i) => i);
  return {
    twistSlice: bfsPairs(2187, 495, 0, SLICE_GOAL, ALL, T.twist, T.slice),
    flipSlice: bfsPairs(2048, 495, 0, SLICE_GOAL, ALL, T.flip, T.slice),
    cornerSlice: bfsPairs(40320, 24, 0, 0, P2_MOVES, T.corner, T.slicePerm),
    edgeSlice: bfsPairs(40320, 24, 0, 0, P2_MOVES, T.udEdge, T.slicePerm),
  };
}

// ------------------------------------------------------------------ search
// IDA* over the coordinates. Both phases share one node counter and one budget; when the budget
// is spent an abort flag unwinds every recursion at once. Move ordering rules prune the symmetric
// duplicates: never turn the same face twice in a row, and of two opposite faces take them in a
// fixed order (the other order reaches the same cubes).

let T = null;   // move tables
let P = null;   // pruning tables
let nodes = 0;
let nodeBudget = 0;
let aborted = false;

const path1 = new Int32Array(32);
const path2 = new Int32Array(32);

function dfs2(cp, ep, sp, depth, lastFace, len) {
  if (depth === 0) return cp === 0 && ep === 0 && sp === 0;
  const h = Math.max(P.cornerSlice[cp * 24 + sp], P.edgeSlice[ep * 24 + sp]);
  if (h > depth) return false;
  if ((++nodes & 1023) === 0 && nodes > nodeBudget) { aborted = true; return false; }
  if (aborted) return false;
  for (const m of P2_MOVES) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && f === OPP[lastFace] && f < lastFace) continue;
    path2[len] = m;
    if (dfs2(T.corner[cp * 18 + m], T.udEdge[ep * 18 + m], T.slicePerm[sp * 18 + m], depth - 1, f, len + 1)) return true;
  }
  return false;
}

// One phase-1 solution of length len1 is on path1: complete it in phase 2 and keep the best.
function makeSolver(cube, capLen) {
  const state = { best: null, bestLen: capLen }; // accept at most capLen - 1, then only improvements
  const scratchA = solvedCube(), scratchB = solvedCube();
  const finishPhase1 = (len1) => {
    // Apply the phase-1 moves to scratch cubes (ping-ponged, never in place) to get the cube
    // whose phase-2 coordinates the completion search starts from.
    let c = cube, dst = scratchA;
    for (let i = 0; i < len1; i++) {
      applyMove(c, MOVES[path1[i]], dst);
      c = dst;
      dst = dst === scratchA ? scratchB : scratchA;
    }
    const cp = rankPerm(c.cp);
    const ep = rankPerm(c.ep.slice(0, 8));
    const sp = rankPerm(c.ep.slice(8).map((v) => v - 8));
    const h2 = Math.max(P.cornerSlice[cp * 24 + sp], P.edgeSlice[ep * 24 + sp]);
    const limit = state.bestLen - len1 - 1;
    if (h2 > limit) return false;
    for (let d2 = h2; d2 <= limit; d2++) {
      if (dfs2(cp, ep, sp, d2, len1 > 0 ? (path1[len1 - 1] / 3) | 0 : -1, 0)) {
        const moves = Array.from(path1.slice(0, len1)).concat(Array.from(path2.slice(0, d2)));
        state.best = mergeMoves(moves);
        state.bestLen = state.best.length;
        return state.bestLen <= 16; // at 16 or under, stop: the remaining gain is not worth the nodes
      }
      if (aborted) return true;
    }
    return false;
  };
  return { state, finishPhase1 };
}

function dfs1(cube, twist, flip, slice, depth, lastFace, len, finishPhase1) {
  if (depth === 0) {
    if (twist === 0 && flip === 0 && slice === SLICE_GOAL) return finishPhase1(len);
    return false;
  }
  const h = Math.max(P.twistSlice[twist * 495 + slice], P.flipSlice[flip * 495 + slice]);
  if (h > depth) return false;
  if ((++nodes & 1023) === 0 && nodes > nodeBudget) { aborted = true; return true; }
  if (aborted) return true;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && f === OPP[lastFace] && f < lastFace) continue;
    path1[len] = m;
    if (dfs1(cube, T.twist[twist * 18 + m], T.flip[flip * 18 + m], T.slice[slice * 18 + m], depth - 1, f, len + 1, finishPhase1)) return true;
  }
  return false;
}

// Merge neighbouring turns of one face (they meet at the phase boundary) into a single turn.
function mergeMoves(moves) {
  const stack = [];
  for (const m of moves) {
    const f = (m / 3) | 0, q = (m % 3) + 1; // quarter turns, 1..3
    const top = stack[stack.length - 1];
    if (top && ((top / 3) | 0) === f) {
      const sum = ((top % 3) + 1 + q) % 4;
      stack.pop();
      if (sum !== 0) stack.push(f * 3 + (sum - 1));
    } else stack.push(m);
  }
  return stack;
}

// The inverse cube: solving it and inverting the solution solves the original, and the
// two-phase split often falls shorter on one side than on the other.
function inverseCube(c) {
  const r = solvedCube();
  for (let i = 0; i < 8; i++) r.cp[c.cp[i]] = i;
  for (let i = 0; i < 8; i++) r.co[c.cp[i]] = (3 - c.co[i]) % 3;
  for (let i = 0; i < 12; i++) r.ep[c.ep[i]] = i;
  for (let i = 0; i < 12; i++) r.eo[c.ep[i]] = c.eo[i];
  return r;
}
const invertMove = (m) => m - (m % 3) + (2 - (m % 3)); // quarter <-> counter-quarter, half stays

// One two-phase search over one cube, accepting only totals under capLen; returns the best
// move list found within the node budget, or null.
function runSearch(cube, budget, capLen) {
  nodes = 0;
  nodeBudget = budget;
  aborted = false;
  const { state, finishPhase1 } = makeSolver(cube, capLen);
  const twist = rankTwist(cube.co), flip = rankFlip(cube.eo), slice = rankSlice(cube.ep);
  const h1 = Math.max(P.twistSlice[twist * 495 + slice], P.flipSlice[flip * 495 + slice]);
  for (let len1 = h1; len1 <= 13 && len1 < state.bestLen; len1++) {
    if (dfs1(cube, twist, flip, slice, len1, -1, 0, finishPhase1)) break;
    if (aborted) break;
  }
  if (state.best === null) {
    // No phase-1 solution within depth 13 (not expected for a real scramble): go deeper with a
    // fresh budget rather than leave the instance unanswered.
    nodes = 0;
    aborted = false;
    for (let len1 = 14; len1 <= 16 && len1 < state.bestLen; len1++) {
      if (dfs1(cube, twist, flip, slice, len1, -1, 0, finishPhase1)) break;
      if (aborted) break;
    }
  }
  return state.best;
}

// Solve one cubie cube; returns the move list (indices). The direct search runs first; if it
// stalls at 20 moves or more, the inverse cube gets its own search with the same budget and
// only a strictly shorter inverted solution replaces the direct one.
function solveCube(cube, budget) {
  let best = runSearch(cube, budget, 23);
  if (best === null || best.length >= 20) {
    const invBest = runSearch(inverseCube(cube), budget, best === null ? 23 : best.length);
    if (invBest !== null) {
      const moves = mergeMoves(invBest.slice().reverse().map(invertMove));
      if (best === null || moves.length < best.length) best = moves;
    }
  }
  return best;
}

// ------------------------------------------------------------------ main
const NODE_BUDGET_PER_CUBE = 1_800_000; // per search direction; the inverse search may double it
const WALL_GUARD_MS = 50_000;

function main() {
  const started = Date.now();
  T = buildTables();
  P = buildPruning(T);
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  ids.forEach((id, k) => {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    let moves = [];
    if (!isSolved(cube)) {
      // The wall guard is only a safety net: with the node budgets below a set takes far less.
      const left = ids.length - k;
      const budget = Date.now() - started > WALL_GUARD_MS ? 200_000 : NODE_BUDGET_PER_CUBE;
      moves = solveCube(cube, budget) ?? [];
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  });
}

if (process.argv[1] && process.argv[1].endsWith('main.ts')) main();

// Build the tables once (main does it itself; the self-test imports the solver instead).
function initTables() {
  if (T === null) { T = buildTables(); P = buildPruning(T); }
}

export { fromFacelets, isSolved, solveCube, mergeMoves, moveName, applyMove, solvedCube, MOVES, inverseCube, initTables };
