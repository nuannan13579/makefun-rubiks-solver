// Self-test for the solver in main.ts: scramble 100 cubes the way the competition's generator
// does (16 to 18 random face turns, never the same face twice in a row), solve each with the
// production entry point, and check the solution really solves it by replaying it on the cubie.
// Also checks the inverse-cube helper by composing random cubes with their inverses.
// Run: node test.mjs   (prints success rate, mean solution length and mean solve time)

import { initTables, solveCube, applyMove, solvedCube, isSolved, MOVES, inverseCube } from './main.ts';

// A small deterministic PRNG (mulberry32) so the test itself is reproducible.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

initTables();

// Inverse helper: cube * inverse(cube) and inverse(cube) * cube are both the identity.
{
  const rand = rng(12345);
  for (let n = 0; n < 50; n++) {
    let c = solvedCube();
    for (let i = 0; i < 25; i++) c = applyMove(c, MOVES[(rand() * 18) | 0], solvedCube());
    const inv = inverseCube(c);
    if (!isSolved(applyMove(c, inv, solvedCube()))) throw new Error('inverse check failed (right)');
    if (!isSolved(applyMove(inv, c, solvedCube()))) throw new Error('inverse check failed (left)');
  }
  console.log('inverse check: 50/50 ok');
}

const rand = rng(20261129);
let solved = 0, totalLen = 0, totalMs = 0, worstMs = 0;
const N = 100;
for (let n = 0; n < N; n++) {
  const scrambleLen = 16 + ((rand() * 3) | 0);
  let cube = solvedCube();
  let lastFace = -1;
  for (let i = 0; i < scrambleLen; i++) {
    let face;
    do { face = (rand() * 6) | 0; } while (face === lastFace);
    lastFace = face;
    cube = applyMove(cube, MOVES[face * 3 + ((rand() * 3) | 0)], solvedCube());
  }
  const t0 = Date.now();
  const solution = solveCube(cube, 1_800_000);
  const ms = Date.now() - t0;
  totalMs += ms;
  worstMs = Math.max(worstMs, ms);
  if (solution === null) { console.log(`cube ${n}: NO SOLUTION`); continue; }
  let check = cube;
  for (const m of solution) check = applyMove(check, MOVES[m], solvedCube());
  if (!isSolved(check)) { console.log(`cube ${n}: solution does not solve`); continue; }
  solved++;
  totalLen += solution.length;
}
console.log(`scrambles: ${solved}/${N} solved, mean length ${(totalLen / solved).toFixed(2)} moves, ` +
  `mean solve time ${(totalMs / N).toFixed(0)} ms, worst ${worstMs} ms`);
if (solved !== N) process.exit(1);
