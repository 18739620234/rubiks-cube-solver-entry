// Rubik's Cube solver for make.fun "Build the best Rubik's Cube solver, 6 December 2026".
// Herbert Kociemba's two-phase algorithm, written from scratch (no dependencies):
//   phase 1 reduces the cube to the subgroup G1 (oriented corners/edges, slice edges in
//   the middle layer); phase 2 solves inside G1.  Several phase-1 solutions are tried and
//   the shortest total solution wins, which is what beats the house baseline (cubejs's
//   first solution of at most 22 moves).
// Deterministic: the search is budgeted by node counts and fixed attempt counts, never
// by the wall clock, so two runs write identical bytes.  Runs as `node main.ts` on
// Node 22 (erasable TypeScript syntax only) and reads /input/<id>/cube.txt, writing
// /output/<id>/solution.txt (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override locally).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- moves
// Move index m = face * 3 + power, face 0..5 = U R F D L B, power 0 = 90 deg clockwise,
// 1 = 180 deg, 2 = 270 deg clockwise.  18 moves in total.
const MOVE_NAMES = [
  'U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'",
  'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'",
];
// Phase-2 moves only (the subgroup G1): U, U2, U', D, D2, D', R2, L2, F2, B2.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---------------------------------------------------------------- cubie cube
// Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edges:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR.
// cp[i]/ep[i] = which cubie sits at position i; co[i] in 0..2, eo[i] in 0..1.
type Cube = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

const CP_MOVE = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO_MOVE = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP_MOVE = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EO_MOVE = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

function solvedCube(): Cube {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c: Cube): Cube {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Apply one quarter-turn of `face` (0..5) clockwise to a copy of c.
function applyQuarter(c: Cube, face: number): Cube {
  const cpM = CP_MOVE[face];
  const coM = CO_MOVE[face];
  const epM = EP_MOVE[face];
  const eoM = EO_MOVE[face];
  const n: Cube = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  for (let i = 0; i < 8; i++) {
    n.cp[i] = c.cp[cpM[i]];
    n.co[i] = (c.co[cpM[i]] + coM[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    n.ep[i] = c.ep[epM[i]];
    n.eo[i] = (c.eo[epM[i]] + eoM[i]) % 2;
  }
  return n;
}

// Apply move m (0..17) to a copy of c.
function applyMove(c: Cube, m: number): Cube {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  let r = c;
  for (let i = 0; i < times; i++) r = applyQuarter(r, face);
  return r;
}

function applyMoves(c: Cube, moves: number[]): Cube {
  let r = c;
  for (const m of moves) r = applyMove(r, m);
  return r;
}

function isSolved(c: Cube): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------- facelets
// Kociemba facelet order: U 0..8, R 9..17, F 18..26, D 27..35, L 36..44, B 45..53.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = [
  ['U', 'R', 'F'], ['U', 'F', 'L'], ['U', 'L', 'B'], ['U', 'B', 'R'],
  ['D', 'F', 'R'], ['D', 'L', 'F'], ['D', 'B', 'L'], ['D', 'R', 'B'],
];
const EDGE_COLOR = [
  ['U', 'R'], ['U', 'F'], ['U', 'L'], ['U', 'B'],
  ['D', 'R'], ['D', 'F'], ['D', 'L'], ['D', 'B'],
  ['F', 'R'], ['F', 'L'], ['B', 'L'], ['B', 'R'],
];

function faceletsToCube(s: string): Cube | null {
  if (s.length !== 54) return null;
  const f = s.split('');
  for (let i = 0; i < 6; i++) if (f[9 * i + 4] !== 'URFDLB'[i]) return null;
  const counts: Record<string, number> = {};
  for (const ch of f) {
    if (!'URFDLB'.includes(ch)) return null;
    counts[ch] = (counts[ch] ?? 0) + 1;
  }
  for (const ch of 'URFDLB') if (counts[ch] !== 9) return null;
  const c = solvedCube();
  for (let i = 0; i < 8; i++) {
    let ori = -1;
    for (let k = 0; k < 3; k++) {
      const ch = f[CORNER_FACELET[i][k]];
      if (ch === 'U' || ch === 'D') { ori = k; break; }
    }
    if (ori < 0) return null;
    const col1 = f[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = f[CORNER_FACELET[i][(ori + 2) % 3]];
    let found = false;
    for (let j = 0; j < 8; j++) {
      if (col1 === CORNER_COLOR[j][1] && col2 === CORNER_COLOR[j][2]) {
        c.cp[i] = j;
        c.co[i] = ori;
        found = true;
        break;
      }
    }
    if (!found) return null;
  }
  for (let i = 0; i < 12; i++) {
    let found = false;
    for (let j = 0; j < 12; j++) {
      if (f[EDGE_FACELET[i][0]] === EDGE_COLOR[j][0] && f[EDGE_FACELET[i][1]] === EDGE_COLOR[j][1]) {
        c.ep[i] = j; c.eo[i] = 0; found = true; break;
      }
      if (f[EDGE_FACELET[i][0]] === EDGE_COLOR[j][1] && f[EDGE_FACELET[i][1]] === EDGE_COLOR[j][0]) {
        c.ep[i] = j; c.eo[i] = 1; found = true; break;
      }
    }
    if (!found) return null;
  }
  // Validity: corner twist sum 0 mod 3, edge flip sum 0 mod 2, permutation parities equal.
  let sCo = 0;
  for (let i = 0; i < 8; i++) sCo += c.co[i];
  if (sCo % 3 !== 0) return null;
  let sEo = 0;
  for (let i = 0; i < 12; i++) sEo += c.eo[i];
  if (sEo % 2 !== 0) return null;
  const parity = (p: number[]): number => {
    let inv = 0;
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (p[i] > p[j]) inv++;
    return inv % 2;
  };
  if (parity(c.cp) !== parity(c.ep)) return null;
  return c;
}

function cubeToFacelets(c: Cube): string {
  const f = new Array<string>(54);
  for (let i = 0; i < 6; i++) f[9 * i + 4] = 'URFDLB'[i]; // centres never move
  for (let i = 0; i < 8; i++) {
    for (let k = 0; k < 3; k++) {
      // The U/D colour (cornerColor[][0]) sits at facelet position co[i].
      f[CORNER_FACELET[i][(k + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][k];
    }
  }
  for (let i = 0; i < 12; i++) {
    f[EDGE_FACELET[i][c.eo[i]]] = EDGE_COLOR[c.ep[i]][0];
    f[EDGE_FACELET[i][1 - c.eo[i]]] = EDGE_COLOR[c.ep[i]][1];
  }
  return f.join('');
}

// ---------------------------------------------------------------- coordinates
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

// Corner twist: 0..2186 (base-3 over the first 7 corners).
function getTwist(c: Cube): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + c.co[i];
  return v;
}
function cubeFromTwist(v: number): Cube {
  const c = solvedCube();
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    s += c.co[i];
    v = (v / 3) | 0;
  }
  c.co[7] = (3 - (s % 3)) % 3;
  return c;
}

// Edge flip: 0..2047 (base-2 over the first 11 edges).
function getFlip(c: Cube): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + c.eo[i];
  return v;
}
function cubeFromFlip(v: number): Cube {
  const c = solvedCube();
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    s += c.eo[i];
    v = v >> 1;
  }
  c.eo[11] = (2 - (s % 2)) % 2;
  return c;
}

// UD-slice edges (FR, FL, BL, BR = edges 8..11): positions among the 12 slots, 0..494.
function getSlice(c: Cube): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  let v = 0;
  for (let k = 0; k < 4; k++) v += cnk(11 - pos[3 - k], k + 1);
  return v;
}
function cubeFromSlice(v: number): Cube {
  const c = solvedCube();
  const q = [0, 0, 0, 0];
  for (let k = 3; k >= 0; k--) {
    let qq = k;
    while (cnk(qq + 1, k + 1) <= v) qq++;
    q[k] = qq;
    v -= cnk(qq, k + 1);
  }
  const pos = [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
  const rest: number[] = [];
  for (let i = 0; i < 12; i++) if (!pos.includes(i)) rest.push(i);
  for (let k = 0; k < 4; k++) c.ep[pos[k]] = 8 + k;
  for (let k = 0; k < 8; k++) c.ep[rest[k]] = k;
  return c;
}

// Corner permutation: Lehmer code, 0..40319.
function permToIndex(p: number[]): number {
  let v = 0;
  for (let i = 0; i < p.length - 1; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    v = v * (p.length - i) + smaller;
  }
  return v;
}
function indexToPerm(v: number, n: number): number[] {
  const p: number[] = [];
  const pool: number[] = [];
  for (let i = 0; i < n; i++) pool.push(i);
  for (let i = n - 1; i >= 0; i--) {
    const f = factorial(i);
    const q = (v / f) | 0;
    v -= q * f;
    p.push(pool.splice(q, 1)[0]);
  }
  return p;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function factorial(n: number): number { return FACT[n]; }

function getCornerPerm(c: Cube): number { return permToIndex(c.cp); }
function cubeFromCornerPerm(v: number): Cube {
  const c = solvedCube();
  c.cp = indexToPerm(v, 8);
  return c;
}
// Permutation of the 8 U/D edges (edges 0..7) among their slots, 0..40319.
function getEdgePerm(c: Cube): number { return permToIndex(c.ep.slice(0, 8)); }
function cubeFromEdgePerm(v: number): Cube {
  const c = solvedCube();
  const p = indexToPerm(v, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
// Permutation of the 4 slice edges within the slice slots, 0..23.
function getSlicePerm(c: Cube): number {
  return permToIndex([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]);
}
function cubeFromSlicePerm(v: number): Cube {
  const c = solvedCube();
  const p = indexToPerm(v, 4);
  for (let k = 0; k < 4; k++) c.ep[8 + k] = 8 + p[k];
  return c;
}

// ---------------------------------------------------------------- move tables
// twistMove[t][m], flipMove[f][m], sliceMove[s][m] for all 18 moves;
// cornerMove / edgeMove / slicePermMove for the 10 phase-2 moves only.
let twistMove: Uint16Array[] = [];
let flipMove: Uint16Array[] = [];
let sliceMove: Uint16Array[] = [];
let cornerMove: Uint16Array[] = [];
let edgeMove: Uint16Array[] = [];
let slicePermMove: Uint8Array[] = [];

function buildMoveTables(): void {
  twistMove = [];
  for (let t = 0; t < 2187; t++) {
    const row = new Uint16Array(18);
    const base = cubeFromTwist(t);
    for (let m = 0; m < 18; m++) row[m] = getTwist(applyMove(base, m));
    twistMove.push(row);
  }
  flipMove = [];
  for (let f = 0; f < 2048; f++) {
    const row = new Uint16Array(18);
    const base = cubeFromFlip(f);
    for (let m = 0; m < 18; m++) row[m] = getFlip(applyMove(base, m));
    flipMove.push(row);
  }
  sliceMove = [];
  for (let s = 0; s < 495; s++) {
    const row = new Uint16Array(18);
    const base = cubeFromSlice(s);
    for (let m = 0; m < 18; m++) row[m] = getSlice(applyMove(base, m));
    sliceMove.push(row);
  }
  cornerMove = [];
  for (let p = 0; p < 40320; p++) {
    const row = new Uint16Array(10);
    const base = cubeFromCornerPerm(p);
    for (let j = 0; j < 10; j++) row[j] = getCornerPerm(applyMove(base, PHASE2_MOVES[j]));
    cornerMove.push(row);
  }
  edgeMove = [];
  for (let p = 0; p < 40320; p++) {
    const row = new Uint16Array(10);
    const base = cubeFromEdgePerm(p);
    for (let j = 0; j < 10; j++) row[j] = getEdgePerm(applyMove(base, PHASE2_MOVES[j]));
    edgeMove.push(row);
  }
  slicePermMove = [];
  for (let p = 0; p < 24; p++) {
    const row = new Uint8Array(10);
    const base = cubeFromSlicePerm(p);
    for (let j = 0; j < 10; j++) row[j] = getSlicePerm(applyMove(base, PHASE2_MOVES[j]));
    slicePermMove.push(row);
  }
}

// ---------------------------------------------------------------- pruning tables
// Depth (in moves) from a coordinate pair to the goal, built by BFS from solved.
let sliceTwistPrune: Int8Array;
let sliceFlipPrune: Int8Array;
let sliceCornerPrune: Int8Array;
let sliceEdgePrune: Int8Array;

function bfsPrune(
  sizeA: number, sizeB: number,
  moveA: Uint16Array[] | Uint8Array[], moveB: Uint16Array[] | Uint8Array[],
  moves: number[],
): Int8Array {
  const table = new Int8Array(sizeA * sizeB).fill(-1);
  table[0] = 0;
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0;
  let tail = 1;
  queue[0] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0;
    const b = cur % sizeB;
    const d = table[cur];
    for (const mv of moves) {
      const na = moveA[a][mv];
      const nb = moveB[b][mv];
      const nxt = na * sizeB + nb;
      if (table[nxt] < 0) {
        table[nxt] = d + 1;
        queue[tail++] = nxt;
      }
    }
  }
  return table;
}

function buildPruningTables(): void {
  // Phase 1: (slice, twist) and (slice, flip), all 18 moves.
  sliceTwistPrune = bfsPrune(495, 2187, sliceMove, twistMove, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  sliceFlipPrune = bfsPrune(495, 2048, sliceMove, flipMove, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  // Phase 2: (slicePerm, cornerPerm) and (slicePerm, edgePerm), 10 moves (index 0..9 into PHASE2_MOVES).
  sliceCornerPrune = bfsPrune(24, 40320, slicePermMove, cornerMove, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  sliceEdgePrune = bfsPrune(24, 40320, slicePermMove, edgeMove, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
}

// ---------------------------------------------------------------- search
// Node budgets (deterministic: counts, never the clock).
const PHASE1_NODE_CAP = 20000000;
const PHASE2_NODE_CAP = 2000000; // per phase-2 attempt
let p1Nodes = 0;
let p2Nodes = 0;
let p2Aborted = false;

// Both searches run purely on coordinates, never on cubie cubes: a node is a
// few table lookups, which makes the search an order of magnitude faster than
// applying moves to a cube at every node.  The cubie cube is rebuilt only once
// per phase-1 solution, to get its phase-2 coordinates.

// Collect up to `limit` phase-1 solutions of length exactly maxDepth (DFS, same
// face never twice in a row, pruned by the phase-1 tables).  Solutions shorter
// than maxDepth were already collected at their own depth, so they are skipped.
function phase1Collect(twist: number, flip: number, slice: number, maxDepth: number, limit: number, out: number[][]): void {
  p1Nodes = 0;
  const dfs = (tw: number, fl: number, sl: number, depth: number, lastFace: number, moves: number[]): void => {
    if (out.length >= limit || p1Nodes > PHASE1_NODE_CAP) return;
    p1Nodes++;
    if (tw === 0 && fl === 0 && sl === 0) {
      if (depth === maxDepth) out.push(moves.slice());
      return;
    }
    if (depth === maxDepth) return;
    const rem = maxDepth - depth;
    if (sliceTwistPrune[sl * 2187 + tw] > rem) return;
    if (sliceFlipPrune[sl * 2048 + fl] > rem) return;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === lastFace) continue;
      moves.push(m);
      dfs(twistMove[tw][m], flipMove[fl][m], sliceMove[sl][m], depth + 1, face, moves);
      moves.pop();
      if (out.length >= limit || p1Nodes > PHASE1_NODE_CAP) return;
    }
  };
  dfs(twist, flip, slice, 0, -1, []);
}

// First phase-2 solution at minimal depth (iterative deepening), or null.
// Abandons the attempt when the node budget is spent, so a hard phase-1
// solution does not eat the budget for the remaining attempts.
function phase2Search(cp: number, ep: number, sp: number, maxDepth: number): number[] | null {
  p2Nodes = 0;
  p2Aborted = false;
  const lb = Math.max(sliceCornerPrune[sp * 40320 + cp], sliceEdgePrune[sp * 40320 + ep]);
  for (let d = lb; d <= maxDepth; d++) {
    const found = phase2Dfs(cp, ep, sp, d);
    if (found !== null) return found;
    if (p2Aborted) return null;
  }
  return null;
}

function phase2Dfs(cp: number, ep: number, sp: number, maxDepth: number): number[] | null {
  const dfs = (ccp: number, cep: number, csp: number, depth: number, lastFace: number, moves: number[]): number[] | null => {
    if (p2Nodes > PHASE2_NODE_CAP) { p2Aborted = true; return null; }
    p2Nodes++;
    if (ccp === 0 && cep === 0 && csp === 0) return moves.slice();
    if (depth === maxDepth) return null;
    const rem = maxDepth - depth;
    if (sliceCornerPrune[csp * 40320 + ccp] > rem) return null;
    if (sliceEdgePrune[csp * 40320 + cep] > rem) return null;
    for (let j = 0; j < 10; j++) {
      const m = PHASE2_MOVES[j];
      const face = (m / 3) | 0;
      if (face === lastFace) continue;
      moves.push(m);
      const r = dfs(cornerMove[ccp][j], edgeMove[cep][j], slicePermMove[csp][j], depth + 1, face, moves);
      moves.pop();
      if (r !== null) return r;
      if (p2Aborted) return null;
    }
    return null;
  };
  return dfs(cp, ep, sp, 0, -1, []);
}

// Solve one facelet string; returns move indices or null if the cube is invalid
// or no solution was found within the budgets.
function solveCube(facelet: string): number[] | null {
  const cube = faceletsToCube(facelet);
  if (cube === null) return null;
  if (isSolved(cube)) return [];
  const tw0 = getTwist(cube);
  const fl0 = getFlip(cube);
  const sl0 = getSlice(cube);
  const lb1 = Math.max(
    sliceTwistPrune[sl0 * 2187 + tw0],
    sliceFlipPrune[sl0 * 2048 + fl0],
  );
  let best: number[] | null = null;
  let tried = 0;
  const MAX_TRIED = 15000;
  // Phase-1 distance can reach 12 even when the lower bound is 7, so search to 12.
  for (let d1 = lb1; d1 <= 12; d1++) {
    const sols: number[][] = [];
    phase1Collect(tw0, fl0, sl0, d1, 1000, sols);
    for (const p1 of sols) {
      if (tried >= MAX_TRIED) break;
      tried++;
      // Only look for a phase-2 solution strictly better than the incumbent.
      const cap = best === null ? 15 : Math.min(15, best.length - d1 - 1);
      if (cap < 0) continue;
      const g1 = applyMoves(cube, p1);
      const p2 = phase2Search(getCornerPerm(g1), getEdgePerm(g1), getSlicePerm(g1), cap);
      if (p2 !== null) {
        const total = p1.concat(p2);
        if (best === null || total.length < best.length) best = total;
        if (best.length <= 18) return best;
      }
    }
    if (tried >= MAX_TRIED) break;
  }
  return best;
}

// ---------------------------------------------------------------- entry point
function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildMoveTables();
  buildPruningTables();
  for (const id of readdirSync(I).sort()) {
    const facelet = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const moves = solveCube(facelet);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}

main();
