---
title: "ADR-0046: Workshop Board Columns Stay Without CSS Containment"
date: "2026-12-13"
status: accepted
deciders: "Engineering Team"
tags:
  - adr
  - workshop
  - performance
---

# ADR-0046: Workshop Board Columns Stay Without CSS Containment

## Status

**Accepted — 2026-12-13** (AUT-2268).

## Context

The columns in `workshop-board-column-styles.ts` have no containment. AUT-2268 asked to try `content-visibility: auto` plus `contain-intrinsic-size` and ship it only if drag performance measurably improves.

## Measurement

Harness (committed): `apps/core-web/e2e/perf/workshop-board-containment.perf.spec.ts`, run with `npm run test:perf` (own `perf` project, not part of `test:e2e`). Tests: "AUT-2268: workshop board drag performance › WHEN the touch drag runs on the baseline board (run N) THEN INP proxy and frame timing are recorded" and the same for the `containment` board, N = 1..3. Each run attaches its numbers as `aut-2268-<variant>-run-<N>`.

Setup: headless Chromium (Playwright 1.65), 1024×768, touch, 10 mechanic columns, 120 cards, long-press drag as in the AUT-1035 touch test (60 touch moves). The containment variant injects `content-visibility: auto; contain-intrinsic-size: auto 288px auto 1200px` only on the column roots (`board-column-unassigned`, `board-column-m0..m9`), not on `board-column-presence` or the completed section.

| Metric (runs 1 / 2 / 3) | Baseline | Containment |
|---|---|---|
| Slowest event (INP proxy) | 152 / 176 / 168 ms | 160 / 152 / 144 ms |
| Long-task total | 351 / 391 / 315 ms | 270 / 490 / 260 ms |
| Worst frame | 83 / 100 / 83 ms | 83 / 83 / 83 ms |
| Median frame | 16.7 / 16.7 / 16.7 ms | 16.7 / 16.7 / 16.7 ms |
| p95 frame | 16.8 / 16.8 / 16.8 ms | 16.8 / 16.8 / 16.8 ms |

The runs overlap (long tasks 270–490 ms vs 315–391 ms; an earlier ad-hoc run with a broader selector showed containment slightly worse). Differences are within run-to-run noise; frame pacing is identical.

## Decision

**No-ship.** Containment was not measurably better (differences within noise). The CSS is not added. Safari 26+ is the only target that could differ; that needs a real mid-range tablet, which this environment does not have.

## Consequences

- No style change; AUT-1035 touch drag and `DragOverlay` are untouched.
- Re-run `npm run test:perf` on a mid-range tablet (Safari 26+) before reopening.

## References

- AUT-2268, AUT-1035
