# Rubik's Cube Solver

[![Make Fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/sabfatih/rubiks-cube-solver-01/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/sabfatih/rubiks-cube-solver-01/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A fast two-phase solver for the [make.fun](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) bounty `rubiks-cube-solver-01-run-20261206`. It reads a scrambled 3x3x3 cube and answers with a short move string in the half-turn metric.

## How it works

`main.ts` (Node 22, standard library only) solves each cube in two phases:

- **Phase 1** brings the cube into the G1 subgroup (corners and edges oriented, E-slice edges in the E slice). It runs an iterative-deepening search over the twist, flip and slice coordinates, guided by two pruning tables built by breadth-first search at startup.
- **Phase 2** finishes the cube inside G1 using only U, D, R2, L2, F2 and B2. It runs an optimal iterative-deepening search over the corner permutation, UD-edge permutation and E-slice permutation, guided by two more pruning tables.

Instead of taking the first phase-1 solution, the solver enumerates many of them at the shallowest depths, ranks them by their phase-2 lower bound, and keeps the shortest combined solution. A slightly longer phase 1 often leads to a much shorter phase 2, so this finds shorter totals than a first-solution search. Adjacent moves on the same face are merged at the end.

On the kit's practice set it averages about 20.6 moves per cube (629,132 points, above the house baseline's 585,405) and solves all ten cubes in about 2 seconds, well inside the 60-second limit. The search is bounded by fixed node counts, never the clock, so two runs write identical bytes.

## Run it

```sh
MAKEFUN_INPUT_DIR=<input dir> MAKEFUN_OUTPUT_DIR=<output dir> node main.ts
```

It reads `<input dir>/<id>/cube.txt` for every instance and writes `<output dir>/<id>/solution.txt` with the move string.

## Layout

- `main.ts` — the whole solver: cubie model, coordinates, move tables, pruning tables, two-phase search and the entrypoint.
- `.makefun/owner.json` — the payout wallet.

## License

MIT. See [LICENSE](LICENSE).
