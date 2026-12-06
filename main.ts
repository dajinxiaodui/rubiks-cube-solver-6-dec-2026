// Rubik's cube solver — a fresh from-scratch implementation of Kociemba's
// two-phase algorithm (phase 1: reach the subgroup G1 where all corners and
// edges are oriented and the middle-slice edges sit in the slice; phase 2:
// solve inside G1). Written for make.fun's "Build the best Rubik's Cube
// solver, 6 December 2026" bounty (rubiks-cube-solver-01-run-20261206).
//
// Usage: node main.ts — reads /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR)
// and writes /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR), one run
// over the whole set. Pure Node, no dependencies, no network, no clock:
// the search is bounded by a fixed node budget, so two runs on the same
// set write the same bytes.
//
// The cube model and the 18 move definitions follow the competition's own
// spec (generator/subject/cube.mjs in the kit): Kociemba facelet order
// U, R, F, D, L, B; a move is a face letter, optionally 2 or '.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
const FACES = 'URFDLB';
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB,
// DR, DF, DL, DB, FR, FL, BL, BR.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7,
  FR = 8, FL = 9, BL = 10, BR = 11;

// The six face turns as cubie permutations and orientation changes, exactly
// as the competition spec defines them (U R F D L B).
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Move m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Apply move m to a cubie state held in four plain arrays (in place).
function applyMove(cp, co, ep, eo, m) {
  const face = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    const ncp = new Array(8), nco = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = face.cp[to];
      ncp[to] = cp[from];
      nco[to] = (co[from] + face.co[to]) % 3;
    }
    const nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = face.ep[to];
      nep[to] = ep[from];
      neo[to] = (eo[from] + face.eo[to]) % 2;
    }
    for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
  }
}

// Facelet tables from the spec: which facelet sits on each cubie slot.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Parse a 54-letter facelet string (Kociemba order) into cubies.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ------------------------------------------------------------ combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const C = [];
for (let n = 0; n <= 12; n++) {
  C[n] = [];
  for (let k = 0; k <= 12; k++) C[n][k] = (k > n) ? 0 : (k === 0 || k === n) ? 1 : C[n - 1][k - 1] + C[n - 1][k];
}

// Lehmer code of a permutation (values 0..n-1) -> 0..n!-1, and back.
function permToIndex(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function indexToPerm(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const q = FACT[n - 1 - i];
    const d = (idx / q) | 0;
    idx -= d * q;
    p[i] = avail.splice(d, 1)[0];
  }
  return p;
}

// Corner twist: base-3 digits of co[0..6]; co[7] is forced by the sum.
function twistToCo(tw) {
  const co = new Array(8);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = tw % 3; sum += co[i]; tw = (tw / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function coToTwist(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
// Edge flip: bits of eo[0..10]; eo[11] is forced by parity.
function flipToEo(fl) {
  const eo = new Array(12);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = fl & 1; sum += eo[i]; fl >>= 1; }
  eo[11] = sum % 2;
  return eo;
}
function eoToFlip(eo) {
  let fl = 0;
  for (let i = 10; i >= 0; i--) fl = (fl << 1) | eo[i];
  return fl;
}
// Slice coordinate: which 4 of the 12 edge slots hold a middle-slice edge
// (FR, FL, BL, BR = edges 8..11). Combinadic: scanning slots from the top,
// a slice edge at slot p with k still to place adds C(p, k). The raw sum
// runs 0..494 with the solved cube at 494, so the coordinate is flipped to
// make the solved cube 0, as every pruning table expects.
function epToSlice(ep) {
  let idx = 0, k = 4;
  for (let p = 11; p >= 0; p--) {
    if (ep[p] >= 8) { idx += C[p][k]; k--; }
  }
  return 494 - idx;
}
function sliceToEp(sl) {
  sl = 494 - sl;
  const ep = new Array(12);
  let k = 4, nextSlice = 8, nextUD = 0;
  const isSlice = new Array(12).fill(false);
  for (let p = 11; p >= 0; p--) {
    if (k > 0 && sl >= C[p][k]) { sl -= C[p][k]; isSlice[p] = true; k--; }
  }
  for (let p = 0; p < 12; p++) ep[p] = isSlice[p] ? nextSlice++ : nextUD++;
  return ep;
}
// Phase-2 coordinates: corner permutation (8!), UD-edge permutation (8!),
// middle-slice edge permutation (4!). The UD/slice split is only meaningful
// inside G1, where phase-2 moves keep the two edge groups apart.
function slicePermToEp(sp) {
  const p = indexToPerm(sp, 4);
  const ep = new Array(12);
  for (let i = 0; i < 8; i++) ep[i] = i;
  for (let i = 0; i < 4; i++) ep[8 + i] = 8 + p[i];
  return ep;
}

// ------------------------------------------------------- move tables (built)
const TWIST_N = 2187, FLIP_N = 2048, SLICE_N = 495, CP_N = 40320, EP_N = 40320, SP_N = 24;
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2
const PHASE2_SET = new Array(18).fill(false);
for (const m of PHASE2_MOVES) PHASE2_SET[m] = true;
const PHASE1_MAX = 12; // phase 1 never needs more than 12 moves
const PHASE2_MAX = 18; // phase 2 never needs more than 18 moves

function buildMoveTables() {
  const twistMove = new Int32Array(TWIST_N * 18);
  const flipMove = new Int32Array(FLIP_N * 18);
  const sliceMove = new Int32Array(SLICE_N * 18);
  const cpMove = new Int32Array(CP_N * 18);
  const epMove2 = new Int32Array(EP_N * 10); // phase-2 moves only
  const spMove2 = new Int32Array(SP_N * 10); // phase-2 moves only
  // The composed edge permutation of each of the 18 moves, for tracking the
  // full edge permutation through phase 1 (the UD/slice split is not defined
  // outside G1, so phase 1 tracks the raw permutation instead).
  const edgePerm18 = [];
  const idCp = [0, 1, 2, 3, 4, 5, 6, 7], idEp = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const zero8 = [0, 0, 0, 0, 0, 0, 0, 0], zero12 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let m = 0; m < 18; m++) {
    const cp = idCp.slice(), co = zero8.slice(), ep = idEp.slice(), eo = zero12.slice();
    applyMove(cp, co, ep, eo, m);
    edgePerm18.push(ep.slice());
  }
  for (let t = 0; t < TWIST_N; t++) {
    for (let m = 0; m < 18; m++) {
      const cp = idCp.slice(), co = twistToCo(t), ep = idEp.slice(), eo = zero12.slice();
      applyMove(cp, co, ep, eo, m);
      twistMove[t * 18 + m] = coToTwist(co);
    }
  }
  for (let fl = 0; fl < FLIP_N; fl++) {
    for (let m = 0; m < 18; m++) {
      const cp = idCp.slice(), co = zero8.slice(), ep = idEp.slice(), eo = flipToEo(fl);
      applyMove(cp, co, ep, eo, m);
      flipMove[fl * 18 + m] = eoToFlip(eo);
    }
  }
  for (let s = 0; s < SLICE_N; s++) {
    for (let m = 0; m < 18; m++) {
      const cp = idCp.slice(), co = zero8.slice(), ep = sliceToEp(s), eo = zero12.slice();
      applyMove(cp, co, ep, eo, m);
      sliceMove[s * 18 + m] = epToSlice(ep);
    }
  }
  for (let c = 0; c < CP_N; c++) {
    for (let m = 0; m < 18; m++) {
      const cp = indexToPerm(c, 8), co = zero8.slice(), ep = idEp.slice(), eo = zero12.slice();
      applyMove(cp, co, ep, eo, m);
      cpMove[c * 18 + m] = permToIndex(cp);
    }
  }
  for (let e = 0; e < EP_N; e++) {
    for (let j = 0; j < 10; j++) {
      const cp = idCp.slice(), co = zero8.slice(), ep = indexToPerm(e, 8).concat([8, 9, 10, 11]), eo = zero12.slice();
      applyMove(cp, co, ep, eo, PHASE2_MOVES[j]);
      epMove2[e * 10 + j] = permToIndex(ep.slice(0, 8));
    }
  }
  for (let s = 0; s < SP_N; s++) {
    for (let j = 0; j < 10; j++) {
      const cp = idCp.slice(), co = zero8.slice(), ep = slicePermToEp(s), eo = zero12.slice();
      applyMove(cp, co, ep, eo, PHASE2_MOVES[j]);
      spMove2[s * 10 + j] = permToIndex(ep.slice(8).map((x) => x - 8));
    }
  }
  return { twistMove, flipMove, sliceMove, cpMove, epMove2, spMove2, edgePerm18 };
}

// ---------------------------------------------------------- pruning tables
function bfsPrune(size, start, next) {
  const dist = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur] + 1;
    const ns = next(cur);
    for (let i = 0; i < ns.length; i++) {
      if (dist[ns[i]] < 0) { dist[ns[i]] = d; queue[tail++] = ns[i]; }
    }
  }
  return dist;
}

function buildPruneTables(T) {
  const twistPrune = bfsPrune(TWIST_N, 0, (t) => {
    const out = new Array(18);
    for (let m = 0; m < 18; m++) out[m] = T.twistMove[t * 18 + m];
    return out;
  });
  // Combined flip+slice table: index flip * 495 + slice.
  const flipSlicePrune = bfsPrune(FLIP_N * SLICE_N, 0, (fs) => {
    const fl = (fs / SLICE_N) | 0, sl = fs % SLICE_N;
    const out = new Array(18);
    for (let m = 0; m < 18; m++) out[m] = T.flipMove[fl * 18 + m] * SLICE_N + T.sliceMove[sl * 18 + m];
    return out;
  });
  // Combined corner-permutation + slice-permutation table, phase-2 moves.
  const cpSlicePrune = bfsPrune(CP_N * SP_N, 0, (cs) => {
    const c = (cs / SP_N) | 0, s = cs % SP_N;
    const out = new Array(10);
    for (let j = 0; j < 10; j++) {
      const m = PHASE2_MOVES[j];
      out[j] = T.cpMove[c * 18 + m] * SP_N + T.spMove2[s * 10 + j];
    }
    return out;
  });
  const epPrune = bfsPrune(EP_N, 0, (e) => {
    const out = new Array(10);
    for (let j = 0; j < 10; j++) out[j] = T.epMove2[e * 10 + j];
    return out;
  });
  return { twistPrune, flipSlicePrune, cpSlicePrune, epPrune };
}

// ------------------------------------------------------------------ search
// Opposite faces: U<->D, R<->L, F<->B. Consecutive moves on the same face
// combine into one move, and moves on opposite faces commute, so a search
// that never plays a face right after itself or right after its opposite
// still reaches every cube state at no greater length (any sequence can be
// reordered into that form: bubble each opposite-face move left past the
// move it commutes with; same-face neighbours merge and only shorten).
const OPP = [3, 4, 5, 0, 1, 2];

class StopSearch extends Error {}

let T, P;
let nodes = 0;
let nodeBudget = 0;
let n1 = 0, n2 = 0; // debug counters: dfs1 / dfs2 calls
let bestLen = Infinity;
let bestMoves = null;
// Phase-1 edge permutations, one scratch array per depth (no allocation in
// the hot loop): epStack[d] is the edge permutation at depth d.
const epStack = [];
for (let d = 0; d <= PHASE1_MAX; d++) epStack.push(new Array(12));
// The phase-1 path being explored (move numbers), for recording solutions.
const path1 = [];

function h1(tw, fl, sl) {
  const a = P.twistPrune[tw];
  const b = P.flipSlicePrune[fl * SLICE_N + sl];
  return a > b ? a : b;
}
function h2(cp, ep, sp) {
  const a = P.cpSlicePrune[cp * SP_N + sp];
  const b = P.epPrune[ep];
  return a > b ? a : b;
}

// Phase-2 search inside G1: depth-first, first solution only, bounded by
// maxDepth. The h2 pruning table keeps the tree small; the caller only asks
// for solutions shorter than the best total so far.
//
// Move ordering: the successor moves are tried in ascending h2 order, so the
// search dives toward the goal first instead of wandering a fixed move
// order — a good tail is found sooner, and the first solution found at a
// given depth is reached with far fewer nodes. Successor coordinates are
// precomputed once per node into per-depth scratch (no allocation in the
// hot loop) and insertion-sorted; the sort is stable, so equal-h2 moves keep
// their fixed order and the run stays deterministic.
const d2scratch = [];
for (let d = 0; d <= PHASE2_MAX; d++) {
  d2scratch.push({ ord: new Int8Array(10), cp: new Int32Array(10), ep: new Int32Array(10), sp: new Int32Array(10), h: new Int8Array(10) });
}
function dfs2(cp, ep, sp, depth, maxDepth, lastFace, path) {
  if (++nodes > nodeBudget) throw new StopSearch();
  n2++;
  if (cp === 0 && ep === 0 && sp === 0) return path;
  if (depth === maxDepth) return null;
  if (h2(cp, ep, sp) > maxDepth - depth) return null;
  // Successor coordinates and h2, indexed by move slot j; only the small
  // ord permutation is sorted, so sorting costs a few array accesses per
  // shift instead of shuffling every coordinate array.
  const sc = d2scratch[depth];
  let n = 0;
  for (let j = 0; j < 10; j++) {
    const m = PHASE2_MOVES[j];
    const face = (m / 3) | 0;
    if (face === lastFace || OPP[face] === lastFace) continue;
    sc.cp[j] = T.cpMove[cp * 18 + m];
    sc.ep[j] = T.epMove2[ep * 10 + j];
    sc.sp[j] = T.spMove2[sp * 10 + j];
    sc.h[j] = h2(sc.cp[j], sc.ep[j], sc.sp[j]);
    sc.ord[n++] = j;
  }
  for (let i = 1; i < n; i++) {
    const oj = sc.ord[i];
    const hj = sc.h[oj];
    let k = i - 1;
    while (k >= 0 && sc.h[sc.ord[k]] > hj) { sc.ord[k + 1] = sc.ord[k]; k--; }
    sc.ord[k + 1] = oj;
  }
  for (let i = 0; i < n; i++) {
    const j = sc.ord[i];
    // Sorted ascending, so once a successor is too far to solve within the
    // remaining depth, every later one is too.
    if (sc.h[j] > maxDepth - depth - 1) break;
    const m = PHASE2_MOVES[j];
    const face = (m / 3) | 0;
    path.push(m);
    const r = dfs2(sc.cp[j], sc.ep[j], sc.sp[j], depth + 1, maxDepth, face, path);
    if (r) return r;
    path.pop();
  }
  return null;
}

// Phase-2 search with iterative deepening on the phase-2 depth: a loose
// maxDepth would let the depth-first search wander deep subtrees of wrong
// first moves before ever trying the move that solves it, so each depth is
// tried from the h2 lower bound upward and the first depth that yields a
// solution gives the shortest phase-2 tail for this G1 state.
function solvePhase2(cp, ep, sp, maxDepth) {
  const h = h2(cp, ep, sp);
  // Only near-shortest tails: a tail longer than h + 2 costs ~7x per extra
  // move to prove, and a G1 state whose true tail is that long is not the
  // one to spend the budget on — another G1 state will do better.
  const top = Math.min(maxDepth, h + 2);
  for (let d = h; d <= top; d++) {
    const r = dfs2(cp, ep, sp, 0, d, -1, []);
    if (r) return r;
  }
  return null;
}

// Phase-1 search with a TIGHT depth limit d1limit: a node is only explored
// while depth + h1 <= d1limit, so the search stays on near-shortest routes
// into G1 (a loose total-depth bound would let it wander an enormous tree
// before ever reaching G1). At every G1 node it tries phase 2, but only
// for a solution shorter than the best total so far.
//
// Two prunes keep the tree small. (1) From a G1 node at depth d whose
// phase-2 distance is h2, every continuation costs at least d + h2 moves:
// a phase-2 move changes h2 by at most one, and leaving G1 and coming back
// costs moves without ever cutting h2 faster than the moves spent. So when
// d + h2 >= bestLen the node cannot improve the best solution and is cut.
// (2) The phase-2 moves from a G1 node are not retried here: the phase-2
// search above already explores that whole tree with the h2 bound, so the
// move loop below only tries the quarter turns that leave G1 (the way back
// in is a new G1 node, tried in turn).
// Per-depth scratch for phase-1 move ordering (see dfs1 below): successor
// coordinates and h1 per move, insertion-sorted ascending by h1.
const d1scratch = [];
for (let d = 0; d <= PHASE1_MAX; d++) {
  d1scratch.push({ ord: new Int8Array(18), tw: new Int32Array(18), fl: new Int32Array(18), sl: new Int32Array(18), cp: new Int32Array(18), h: new Int8Array(18) });
}
function dfs1(tw, fl, sl, cp, depth, d1limit, lastFace) {
  if (++nodes > nodeBudget) throw new StopSearch();
  n1++;
  const inG1 = (tw === 0 && fl === 0 && sl === 0);
  if (inG1) {
    const epArr = epStack[depth];
    const ep = permToIndex(epArr.slice(0, 8));
    const sp = permToIndex(epArr.slice(8).map((e) => e - 8));
    const h2v = h2(cp, ep, sp);
    if (process.env.SOLVER_DEBUG === '2') console.error('  G1 hit depth=%d cp=%d ep=%d sp=%d h2=%d bestLen=%s', depth, cp, ep, sp, h2v, bestLen);
    if (depth + h2v < bestLen) {
      const tail = solvePhase2(cp, ep, sp, Math.min(PHASE2_MAX, bestLen - depth - 1));
      if (tail) {
        bestLen = depth + tail.length;
        bestMoves = path1.slice(0, depth).concat(tail);
      }
    }
    if (depth >= d1limit) return;
    if (depth + h2v >= bestLen) return;
  } else {
    if (depth >= d1limit) return;
    if (depth + h1(tw, fl, sl) > d1limit) return;
  }
  // Move ordering, as in dfs2: successors are tried in ascending h1 order,
  // so the search reaches G1 (h1 = 0) along the most promising routes first
  // and a good bestLen is set early, which lets prune (1) above cut the
  // rest of the tree. Successor coordinates are precomputed once per node
  // into per-depth scratch and insertion-sorted (stable, so the run stays
  // deterministic).
  const ep = epStack[depth], nep = epStack[depth + 1];
  const sc = d1scratch[depth];
  let n = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace || OPP[face] === lastFace) continue;
    if (inG1 && PHASE2_SET[m]) continue;
    sc.tw[m] = T.twistMove[tw * 18 + m];
    sc.fl[m] = T.flipMove[fl * 18 + m];
    sc.sl[m] = T.sliceMove[sl * 18 + m];
    sc.cp[m] = T.cpMove[cp * 18 + m];
    sc.h[m] = h1(sc.tw[m], sc.fl[m], sc.sl[m]);
    sc.ord[n++] = m;
  }
  for (let i = 1; i < n; i++) {
    const oj = sc.ord[i];
    const hj = sc.h[oj];
    let k = i - 1;
    while (k >= 0 && sc.h[sc.ord[k]] > hj) { sc.ord[k + 1] = sc.ord[k]; k--; }
    sc.ord[k + 1] = oj;
  }
  for (let i = 0; i < n; i++) {
    const m = sc.ord[i];
    // Sorted ascending: a non-G1 successor too far from G1 to reach within
    // the limit can only be followed by ones at least as far. (A G1
    // successor, h = 0, is never skipped: it still gets its phase-2 attempt
    // even at the depth limit.)
    if (sc.h[m] > 0 && depth + 1 + sc.h[m] > d1limit) break;
    const face = (m / 3) | 0;
    const pe = T.edgePerm18[m];
    for (let j = 0; j < 12; j++) nep[j] = ep[pe[j]];
    path1[depth] = m;
    dfs1(sc.tw[m], sc.fl[m], sc.sl[m], sc.cp[m], depth + 1, d1limit, face);
  }
}

// Invert a cubie state (the cube that undoes it): cp'[cp[i]] = i with the
// twist negated, ep'[ep[i]] = i with the flip kept (flipping twice is the
// identity). Solving the inverse and inverting the moves solves the cube,
// and the two-phase search walks a different tree there, so the shorter of
// the two answers wins.
function invertCube(cube) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[cube.cp[i]] = i; co[cube.cp[i]] = (3 - cube.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[cube.ep[i]] = i; eo[cube.ep[i]] = cube.eo[i]; }
  return { cp, co, ep, eo };
}
// Invert a move list: reverse the order and invert each move (a quarter
// turn becomes its counter-quarter, a half turn stays a half turn).
function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = (m / 3 | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1);
  }
  return out;
}

// One two-phase search of a cube with a node budget. The phase-1 depth
// limit rises from the phase-1 lower bound: each limit's tree stays small
// because the bound is tight, and each G1 node reached is tried in phase 2.
// Deeper limits reach more G1 states (some with a shorter phase-2 tail),
// so the best total only improves. Always returns a solution (an empty list
// only if the cube was unsolvable, which a legal cube never is).
function searchCube(cube, budget) {
  const tw = coToTwist(cube.co);
  const fl = eoToFlip(cube.eo);
  const sl = epToSlice(cube.ep);
  const cp = permToIndex(cube.cp);
  for (let i = 0; i < 12; i++) epStack[0][i] = cube.ep[i];
  nodes = 0;
  bestMoves = null;
  nodeBudget = budget;
  const DBG = !!process.env.SOLVER_DEBUG;
  const lb = h1(tw, fl, sl);
  if (DBG) console.error('searchCube start tw=%d fl=%d sl=%d cp=%d h1=%d', tw, fl, sl, cp, lb);
  // Only solutions of at most 21 moves are worth the phase-2 work at first:
  // a longer first solution would set a loose bound and let the search
  // spend its budget on mediocre G1 states. If no such solution turns up,
  // the cap is raised below.
  bestLen = 22;
  try {
    for (let d1 = lb; d1 <= PHASE1_MAX; d1++) {
      dfs1(tw, fl, sl, cp, 0, d1, -1);
      if (DBG) console.error('  d1=%d done nodes=%d bestLen=%s', d1, nodes, bestLen);
      if (bestMoves && bestLen <= 17) break; // near-optimal already
      if (nodes > nodeBudget * 0.9) break;
    }
  } catch (e) {
    if (!(e instanceof StopSearch)) throw e;
  }
  if (DBG) console.error('searchCube done nodes=%d bestLen=%s', nodes, bestLen);
  if (!bestMoves) {
    // Extremely defensive fallback: raise the cap and search again with a
    // fresh budget, so the instance is still answered.
    bestLen = 28;
    nodeBudget = nodes + budget;
    try {
      for (let d1 = lb; d1 <= PHASE1_MAX; d1++) {
        dfs1(tw, fl, sl, cp, 0, d1, -1);
        if (bestMoves) break;
      }
    } catch (e) {
      if (!(e instanceof StopSearch)) throw e;
    }
  }
  return bestMoves ?? [];
}

// Solve one cube: search it, and when the answer is long also search its
// inverse (a different tree, sometimes a shorter answer) and keep the
// shorter of the two. The node budget is split 60/40 between the two.
function solveCube(cube, budget) {
  const TRY_INVERSE = process.env.SOLVER_TRY_INVERSE !== '0';
  let best = searchCube(cube, TRY_INVERSE ? Math.floor(budget * 0.6) : budget);
  if (TRY_INVERSE && (!best || best.length > 20)) {
    const inv = searchCube(invertCube(cube), budget - Math.floor(budget * 0.6));
    if (inv) {
      const sol = invertMoves(inv);
      if (!best || sol.length < best.length) best = sol;
    }
  }
  return best ?? [];
}

// -------------------------------------------------------------------- driver
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
// Node budget per cube. The whole set (10 cubes) must finish inside the
// 60-second wall budget on one CPU; the count, not the clock, bounds the
// search, so two runs on the same set write identical bytes. 6,000,000 is
// enough for the move-ordered search below to reach its best solutions on
// the practice set (the same solutions as at 15,000,000), while a full
// budget exhaustion on all ten cubes still stays near 38 s of wall here —
// the ordered search costs ~600 ns/node, so a larger budget would risk the
// 60-second wall on a slower grader CPU for no better solutions.
const NODES_PER_CUBE = Number(process.env.SOLVER_NODES_PER_CUBE ?? 6000000);

function main() {
  T = buildMoveTables();
  P = buildPruneTables(T);
  for (const id of readdirSync(INPUT_DIR).sort()) {
    const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(text);
    let moves = [];
    if (cube) moves = solveCube(cube, NODES_PER_CUBE);
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

main();
