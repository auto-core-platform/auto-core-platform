---
title: "ADR-0008: Automated Architectural Governance"
date: "2026-04-12"
status: accepted
deciders: "Product Owner, Architecture Team"
linear-project: "f329327dd33f"
linear-milestone: ""
tags:
  - adr
  - governance
  - ai-agents
---

# ADR-0008: Automated Architectural Governance

## Status

**Accepted** — 2026-04-12 (Retroactive documentation)

## Context

As the Auto Core Platform grows in complexity, relying purely on human developers to remember the architectural invariants (like the Ledger Inventory model, Fiscal Lock Date checking, and rigorous UI Component abstraction) is unsustainable. PR reviews miss nuanced violations, resulting in technical debt.

We needed a way to shift governance left, directly into the IDE and the PR flow, acting as a tireless "Product Owner" that rejects structurally unsound code.

## Decision

Enforce verifiable rules in CI. The original proposal described a Copilot extension that would review changes against prose. The repository enforces contracts through the [build workflow](../../../.github/workflows/build.yaml), including generated API drift, tenant queries, interaction wiring and shrinking baselines. ADRs record the product decisions and tradeoffs those checks implement.

## Consequences

CI reports violations of observable contracts consistently. Reviewers still assess business correctness, authorization and concurrency in cases the checks cannot prove.

## References

- `docs/internal/README.md`

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Project | [Automated Architectural Governance](https://linear.app/auto-core-platform/project/automated-architectural-governance-f329327dd33f) |
| Milestone | Scaffolding |
| Issues | 6 Backlog Issues (NestJS App, REST endpoints, PR Review Agent) |
