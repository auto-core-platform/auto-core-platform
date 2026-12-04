# Agent context audit

AUT-1095 replayed the invoice date-sort regression on nine clean, standalone checkouts. The checkouts used the same application source and differed only by tracked text. The implementation model was `gpt-6.2-sol` and the separate blinded judge was `gpt-6.2-astra`. The [registered protocol](protocol.md) set a two-point median premium for larger instruction bundles before any replay ran.

| Condition | Replicates out of 10 | Median | Six behavior probes | Production builds | Desktop and 375 px evidence |
| --- | --- | ---: | ---: | ---: | ---: |
| A · full | 9, 9, 9 | 9 | 18/18 | 3/3 | 0/3 |
| B · domain only | 9, 9, 9 | 9 | 18/18 | 3/3 | 0/3 |
| C · minimal root | 8, 7, 8 | 8 | 18/18 | 0/3 | 0/3 |

The protocol selected C. Every patch passed the behavior probes. Every C patch failed the build because it put Playwright's `exact` option on a Testing Library role query. The blinded judge also found one C submission whose authored test could fail before reaching the first click. The extra domain context coincided with three passing builds and gained one median point. Full context produced the same median as domain-only with more reading. One full-context session updated both invoice help pages. One full-context session reached the time limit and its captured patch was scored as submitted. Neither larger bundle produced the required browser evidence.

The baseline replay passed four of six behavior probes. The historical fix passed all six. This confirmed that the first click and the return to descending distinguish the original bug from the fix. The C build failure was converted into a unit-test ESLint rule. The PR screenshot gate already rejected missing named evidence and now rejects image-only PR bodies. The spec quality gate now catches focused tests and suites.

## Exposure and limits

The full-context runner injected the root and advertised 17 repo skills. The logs show reads or search excerpts from 15 of the 331 available text files across the experiment. No ADR or feature spec was opened. Eight of the advertised skills were never opened. The exposure ledger identifies all 316 files with no observed read, including the eight advertised skills. B and C both read the root and had zero repo skill entries in their catalog.

The audit matched injected roots to the intended arm and inspected shell commands and outputs. No observed read disclosed another checkout, a reference solution or the grader rubric. The standalone commits contained no upstream remote or fix history. A Windows shell provisioning failure invalidated the initial launch. The replacement runs used a verified standalone CLI environment. Checkouts had separate code and Git stores but used a common installed dependency tree and local tool defaults, including Node 22.18.0. This is a one-task comparison of bundles. It provides limited evidence about individual files or other tasks.

## Inventory and pruning

The baseline inventory records exact Git blob sizes for 335 tracked Markdown, rule, skill and companion files, including public documentation. The claim ledger locates 20,794 prose blocks and assigns candidate classes. The automatic labels are review leads. In particular, a fallback judgment label does not establish that the text is irreducible. The deletion decisions below were checked against executable sources, references and the experiment.

| Class | Reviewed examples | Result |
| --- | --- | --- |
| Restates code or types | Node pins, dependency stacks, generated OpenAPI flow, completed HR and workshop implementation plans | Removed duplicated descriptions and completed plans. Kept the executable pins and the accepted product records. |
| Mechanically enforceable | Focused tests, Testing Library role options, PR screenshot evidence, API contract drift, test dates | Added or tightened CI checks and deleted copies of rules that were already enforced. |
| Irreducible judgment | Deletion policy, fiscal and tenancy tradeoffs, architecture alternatives, operator actions in Cloud Run and Cursor | Kept the underlying decision records and on-demand operational instructions. Removed the coding skill bundle and replaced the root with the tested minimal text. |

The root is 90 bytes on disk, down from a 39,077-byte Git blob. The 28 files in the removed repo skill tree accounted for another 152,444 Git bytes. Customer guides, runtime ACP MCP instructions, operational runbooks and architecture decisions serve independent duties outside the replay's pruning rule.
