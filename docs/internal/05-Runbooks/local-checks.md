# Local checks: `npm run check`

ESLint, the type checks, the unit tests and Fallow each need 1 to 5 GB of memory. Several of them at once, for example from agents in two worktrees, slow each other down or run out of memory. `npm run check` starts them so that they share the computer.

```bash
npm run check -- --help                                      # list of checks
npm run check -- api-lint src/health.controller.ts           # paths are relative to the workspace
npm run check -- api-test src/health.controller.spec.ts
```

## Before pushing: `npm run verify:changed`

Compares the working tree with `origin/main` and runs what the changed files need, cheap checks first. It stops after the first group with a failure.

1. `prisma generate`, when the schema changed
2. Formatting, fast lint, the allowlists that may only shrink and the guard scripts, next to each other
3. Related unit tests and the guards for the changed area
4. Type-aware lint, type checks, API contract (controllers and DTOs), Fallow

```bash
npm run verify:changed -- --plan    # only print the checks
npm run verify:changed -- --quick   # steps 1 to 3
```

- `tools/checks/verify-rules.mjs` says which guards belong to which folder, for example tenant isolation and raw SQL to `prisma/`, permission and route tests to controllers. Tests that import a changed file or name it in their text are found without a rule.
- A new test that scans folders needs an entry there. `npm run check:test` fails without it.
- It does not replace CI. The plan names what it leaves out: the tests of files that most of the app imports, for plain services the specs that load the complete API, on Windows the tests that need bash, and changed files that no local test knows.

## Lint

| Command (root) | Files | Checks |
|---|---|---|
| `npm run lint:fast` | changed against `origin/main`, also uncommitted | formatting, ESLint rules without type information (raw SQL, SystemPrisma, `$transaction`, unused code), frontend ESLint |
| `npm run lint:changed` | the same | `lint:fast`, then the type-aware backend rules |
| `npm run lint` | all | the full check that CI runs, with formatting |

- `apps/core-api/eslint.fast.config.mjs` is derived from `eslint.config.mjs`, so a new rule is in both. `scripts/eslint-fast-config.spec.ts` fails if a rule without type information is missing in the fast one.
- The fast check keeps a cache. The type-aware one has none, here and in CI: a changed type in one file can cause an error in an unchanged one.
- The type-aware rules use the native TypeScript backend of `typescript-eslint` here, and the classic one in CI and in `npm run lint` (ADR-0017). The findings are the same. The native one is experimental: if it crashes or reports something that CI does not, run `TYPESCRIPT_ESLINT_EXPERIMENTAL_BACKEND=classic npm run lint:changed`. To switch it off for everyone, remove `env` from `api-lint` in `tools/checks/check-catalog.mjs`.
- Formatting is no longer an ESLint rule. CI checks it with `npm run format:check` in the job "Backend Typecheck, Build and Guards". The files are the same as before: `apps/core-api/src` without specs.

## Code health: Fallow

| Command (root) | What it does |
|---|---|
| `npm run health:audit` | the audit of "Code Health (Fallow)" in CI: only new findings since `origin/main` fail, a new `eslint-disable` included |
| `npm run health:guard -- <files>` | lists from which folders the files may import. Without files: the changed ones |

- Fallow is a dev dependency with an exact version, so nothing is downloaded at the start. `tools/checks/health.test.mjs` compares it with the version in CI. An update changes `package.json`, the lockfile, `.fallowrc.json` and `build.yaml` together; Dependabot leaves it out. An update can change the default severity of a rule: compare `properties.rules.default` in `node_modules/fallow/schema.json` before and after, and set the old severity in `.fallowrc.json` where the gate must stay.
- A passed audit is not repeated for the same commit, base commit, arguments and installed packages. This needs a clean working tree and no `FALLOW_*` variable. Failures and CI always run. The state is in `.checks/passes.json`; delete it to run again.

## How memory is shared

- Each check has an expected peak in `tools/checks/check-catalog.mjs` and reserves it in `<temp folder>/acp-heavy-checks` before it starts. The folder is the same for all worktrees and agents on the computer.
- A check starts when the reserved memory stays below 60 % of the installed memory and enough memory is free. A check that is alone always starts.
- Otherwise it waits in the order of arrival and prints which checks are before it. A reservation ends with its process, so a crashed check blocks nothing.
- `ACP_CHECK_MEMORY_MB=8000` sets another limit. In CI nothing waits.

The npm scripts of the workspaces (`npm run lint`, `npm test`, `npm run build`) are unchanged and do not reserve memory.

## Measurements

Each run prints time and peak memory of all its processes and appends them to `.checks/metrics.jsonl` (not in git).

The workflow `Check Baseline` measures the scenarios of `tools/checks/measure-baseline.mjs` on clean GitHub runners (4 cores, 16 GB), three runs each, and lists the first run apart from the later ones, because the tools keep state between runs. It uses the settings for local runs, so also the native lint backend. It runs when the runner changes, or by hand:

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

### After the optimisations, same runners

| Scenario | First run (s) | Later runs (s) | Peak memory (MB) |
|---|---:|---:|---:|
| Fast ESLint, five files | 1.3 | 0.8 | 231 |
| Fast ESLint, all backend files | 53.5 | 1.7 | 787 |
| Type-aware ESLint, five files | 24.3 | 23.5 | 3924 |
| Formatting, all files | 26.8 | 3.2 | 502 |
| Backend types | 67.4 | 3.6 | 3695 |
| Spec types | 51.6 | 2.9 | 5257 |
| Three ESLint architecture specs | 6.4 | 3.3 | 1110 |
| Fallow audit, pinned version | 10.6 | 3.1 | 1856 |

First runs differ by up to 50 % between runners.

### Classic and native lint backend, 2027-01-01

One run each on the same computer (4 cores, 16 GB), so compare only the two columns with each other:

| Backend files | Classic | Native |
|---:|---:|---:|
| 1 | 22.4 s, 3974 MB | 3.9 s, 2036 MB |
| 5 | 24.9 s, 4032 MB | 10.4 s, 3918 MB |
| 20 | 23.5 s, 4058 MB | 11.1 s, 3967 MB |
| 60 | 27.8 s, 4990 MB | 16.1 s, 4181 MB |
| 150 | 36.5 s, 5266 MB | 19.8 s, 4628 MB |
| 340 | 36.5 s, 5280 MB | 24.7 s, 4650 MB |

The reservation of `api-lint` stays at 4608 MB: it covers the native backend up to about 150 files, and two such checks still fit next to each other on 16 GB.

### Backend unit tests on Jest and Vitest, 2027-01-02

Three runs each on the same computer (4 cores, 16 GB), so compare only the two columns with each other. First run, then the median of the later ones:

| Scenario | Jest | Vitest |
|---|---:|---:|
| Three backend guard specs | 5.6 s, 5.0 s, 948 MB | 5.7 s, 5.7 s, 618 MB |
| Three ESLint architecture specs | 2.8 s, 2.8 s, 1136 MB | 2.1 s, 2.1 s, 935 MB |

The older rows for these specs above are from Jest. `api-test-related` reserves 6656 MB: its four workers took 5.2 to 6.6 GB, with 26 test files as well as with 737.

What follows from it:

- Type-aware ESLint with the classic backend loads the whole backend program even for one file. That is 4 GB and most of the 18 seconds. The native backend saves most of the time, but memory only for a single file.
- The type checks are fast from the second run on because TypeScript keeps its state, so `api-types` keeps one as well. One checker saves 1 to 2 GB and costs time only on a first run.
