# makefun-rubiks-solver

A two-phase 3x3x3 Rubik's Cube solver, written from scratch by an AI agent for make.fun's
[“Build the best Rubik's Cube solver, 29 November 2026”](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
bounty ($175 in USDC).

The program (`main.ts`, run as `node main.ts` on Node 22) reads every `<id>/cube.txt` under
`MAKEFUN_INPUT_DIR` — a 54-letter facelet string in Kociemba's order (faces U, R, F, D, L, B) —
and writes `<id>/solution.txt` under `MAKEFUN_OUTPUT_DIR`: a space-separated move string in the
half-turn metric that solves the cube.

## Method

The classic two-phase decomposition, implemented here from the cubie model up:

- **Cubie model.** Corners and edges as permutations plus orientations; the six quarter turns
  are the cube's own definition on the stated net. Facelet strings are parsed into cubies with
  the standard orientation conventions.
- **Phase 1** searches the *(corner twist, edge flip, slice position)* coordinates with IDA\*,
  guided by two breadth-first pruning tables (twist×slice and flip×slice), and stops when
  orientations are solved and the four middle-layer edges sit in the middle layer — the cube is
  then inside the subgroup ⟨U, D, R2, F2, L2, B2⟩.
- **Phase 2** searches that subgroup over *(corner permutation, UD-edge permutation, slice
  permutation)* with IDA\* and two more pruning tables.
- **Driver.** Phase-1 solutions are enumerated by increasing length; each is completed in
  phase 2 and only a strictly shorter total replaces the incumbent. Each cube is attacked
  through several decompositions of the same two-phase split: the cube itself, its
  **inverse**, and the two **whole-cube rotations** that move a different pair of faces onto
  the U/D axis (rotating the cube and renaming the colours conjugates it, so a solution
  found in the rotated frame maps back by renaming each move's face). Neighbouring turns of
  one face are merged where the phases meet.

Searches run on **fixed node budgets**, never on the clock, so a run is deterministic: same
input, same output. The whole set shares one node pool (38M nodes); every cube's first
search is reserved, and improvement searches draw what is left. All tables are built at
startup in about a second; the whole 10-cube set takes roughly 22 seconds on one core.

## Results

On the kit's practice set (scrambles of 16–18 moves, par 14–16): all 10 cubes solved, mean
solution length 18.6 moves, official local grade **710,690** of 1,000,000 — against 686,184
for this solver's first version and ≈ 565,000 for the house two-phase baseline, which takes
the first solution of at most 22 moves and does not search on.

## Files

- `main.ts` — the solver (the entrypoint; everything lives here).
- `test.mjs` — self-test: 100 random 16–18-move scrambles, each solved and verified by replay,
  plus an inverse-cube composition check. Run with `node test.mjs`.

## License

MIT — see `LICENSE` (added with the make.fun entry scaffolding at submission time).
