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

Headless Chromium (Playwright 1.65), 1024×768, touch, 10 mechanic columns, 120 cards, long-press drag across the board (60 touch moves), 3 runs each. Baseline ran on `main`; the variant injected `content-visibility: auto; contain-intrinsic-size: auto 288px auto 1200px` on `[data-testid^="board-column-"]`.

| Metric (3 runs) | Baseline | Containment |
|---|---|---|
| Slowest event (INP proxy) | 128 / 136 / 160 ms | 160 / 168 / 184 ms |
| Long-task total | 217 / 296 / 369 ms | 316 / 354 / 428 ms |
| Worst frame | 67 / 67 / 100 ms | 83 / 83 / 117 ms |
| Median / p95 frame | 16.7 / 16.8 ms | 16.7 / 16.8 ms |

## Decision

**No-ship.** Containment was not better and tended to be worse. The CSS is not added. Safari 26+ is the only target that could differ; that needs a real mid-range tablet, which this environment does not have.

## Consequences

- No style change; AUT-1035 touch drag and `DragOverlay` are untouched.
- Re-measure on a mid-range tablet before reopening.

## References

- AUT-2268, AUT-1035
