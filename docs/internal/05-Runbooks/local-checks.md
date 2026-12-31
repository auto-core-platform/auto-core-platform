# Local checks: `npm run check`

ESLint, the type checks, the unit tests and Fallow each need 1 to 5 GB of memory. Several of them at once, for example from agents in two worktrees, slow each other down or run out of memory. `npm run check` starts them so that they share the computer.

```bash
npm run check -- --help                                      # list of checks
npm run check -- api-lint src/health.controller.ts           # paths are relative to the workspace
npm run check -- api-test src/health.controller.spec.ts
```

## How memory is shared

- Each check has an expected peak in `tools/checks/check-catalog.mjs` and reserves it in `<temp folder>/acp-heavy-checks` before it starts. The folder is the same for all worktrees and agents on the computer.
- A check starts when the reserved memory stays below 60 % of the installed memory and enough memory is free. A check that is alone always starts.
- Otherwise it waits in the order of arrival and prints which checks are before it. A reservation ends with its process, so a crashed check blocks nothing.
- `ACP_CHECK_MEMORY_MB=8000` sets another limit. In CI nothing waits.

The npm scripts of the workspaces (`npm run lint`, `npm test`, `npm run build`) are unchanged and do not reserve memory.

## Measurements

Each run prints time and peak memory of all its processes and appends them to `.checks/metrics.jsonl` (not in git).

The workflow `Check Baseline` measures the scenarios of `tools/checks/measure-baseline.mjs` on clean GitHub runners (4 cores, 16 GB), three runs each, and lists the first run apart from the later ones, because the tools keep state between runs. It runs when the runner changes, or by hand:

```bash
gh workflow run check-baseline.yaml --ref <branch>
```

Compare only results of this workflow with each other. Times on a developer computer depend on what else runs there.

### Baseline of 2026-12-31, before the optimisations

| Scenario | Slowest (s) | Median (s) | Peak memory (MB) |
|---|---:|---:|---:|
| Type-aware ESLint, one file | 18.2 | 17.9 | 3966 |
| Type-aware ESLint, five files | 24.3 | 23.9 | 3951 |
| Backend types, no saved state | 51.9 | 51.3 | 4680 |
| Backend types, one checker, no saved state | 50.5 | 50.2 | 3761 |
| Spec types | 42.3 | 3.6 | 6829 |
| Spec types, one checker | 57.3 | 3.5 | 4909 |
| Frontend types, all projects | 23.0 | 22.4 | 2256 |
| Three backend guard specs | 6.4 | 3.4 | 835 |
| One frontend test file | 1.7 | 1.3 | 626 |
| Fallow audit | 12.3 | 3.5 | 2100 |

What follows from it:

- Type-aware ESLint loads the whole backend program even for one file. That is 4 GB and most of the 18 seconds.
- The type checks are fast from the second run on because TypeScript keeps its state, so `api-types` keeps one as well. One checker saves 1 to 2 GB and costs time only on a first run.
