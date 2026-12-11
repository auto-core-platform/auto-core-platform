---
title: "autoscan Home Tasks and Tyre Hotel Picking Lists"
date: "2026-12-11"
module: "Inventory"
status: approved
linear-project: "Lager-Scanner: autoscan-Integration"
tags:
  - feature-spec
  - integration
  - autoscan
  - tyre-storage
---

# autoscan Home Tasks and Tyre Hotel Picking Lists

## Summary

Warehouse staff can start work from the autoscan home screen by selecting a goods receipt, put-away container, stocktake, workshop order, parts sales order, or tyre hotel picking list. The autoscan Service assembles the home screen from category-specific SOAP summaries and uses the selected number to open the existing workflow. [ADR-0044 §14](../../01-ADR/2026-12-05-autoscan-scanner-integration.md#14-home-screen-tasks-and-tyre-hotel-picking-lists) records the integration decision.

## Existing warehouse tasks

| Home-screen category | SOAP discovery call | Eligibility and selection |
| --- | --- | --- |
| Goods receipt | `GetArticleAcceptingContainerSummaries`, `Status=New` | New receivable purchase orders in the request site using the existing `SENT` mapping. Continue partly accepted orders through the existing goods-receipt flow (`Edited`). Keep `Finished` for completed history. Selection opens the same purchase order by its scanner number. |
| Put-away | `GetArticleStoringContainerSummaries` | One row per purchase order with a positive remaining put-away quantity in the mapped receiving scope. Selection opens that order through `GetArticleStoringContainers`. Implemented in AUT-2439; summary, detail and writes share one site, warehouse-root and receiving-bin scope. |
| Stocktake | `GetInventoryAcquisitionSummaries` | Existing `OPEN` and `COUNTING` sessions for the mapped site and warehouse scope. Selection opens the count by its `IV-…` number. |
| Workshop orders | `GetCustomerOrderSummaries`, `Type=ServiceOrder` | Existing eligible workshop orders with a pickable part flow. Selection uses the existing `W:` number and the linked user's workshop permission. |
| Parts sales orders | `GetCustomerOrderSummaries`, `Type=PartSalesOrder` | Existing eligible parts sales orders. Selection uses the existing `S:` number and the linked user's sales permission. |

- Enable the corresponding ACP module and the autoscan `TasksConfiguration` flags `ArticleAcceptingContainerTasksEnabled`, `ArticleStoringContainerTasksEnabled`, `InventoryAcquisitionTasksEnabled` and `CustomerOrderTasksEnabled`. Set `CustomerOrderTaskTypes` explicitly to `ServiceOrder` and `PartSalesOrder` for this rollout. Keep `BranchOrder` activation on [AUT-1207](https://linear.app/auto-core-platform/issue/AUT-1207/as-6b-branch-supply-on-the-scanner-implementation-to-be-cut-after).
- An enabled category with no eligible records returns `StatusCode=0` and a present empty collection. Preserve existing SOAP failures for missing mapping, module access or user permissions. Validate using the linked user and the request's `InstallationId` and `StorageLocation` mapping.
- For put-away, return `GetArticleStoringContainerSummariesResult` with the singular XML collection name `ArticleStoringContainerSummary` and same-named children. Use the existing container number as `Number` and display it as `DescriptiveNumber`. `Date` is the earliest in-scope receipt date represented on the container, formatted as a site-local date. For a common non-empty `Unit`, `ActualQuantity` is the net quantity already stored and `TargetQuantity` the net quantity received, including completed lines on still-open containers. Serialize the quantities as nil when units cannot be combined. Omit an absent `NoticeSummary`.
- Resolve the same receiving scope for the summary, the selected detail and its writable lines. A warehouse mapping restricts eligible lines to its subtree. An explicit receiving bin further narrows results to that bin. A site-wide mapping without a receiving bin covers the site's eligible lines. When the detail `Filter` matches the full task number, open that exact in-scope order before applying the existing partial-search fallback. Aggregate at container level so an item limit cannot produce misleading container totals.

## Tyre hotel picking lists

### Assignment and daily grouping

- An authorized service adviser selects the outgoing stored `TyreSet` on a booked wheel-change or tyre pickup order in ACP. The explicit assignment binds the order and set, with the same tenant, site and vehicle. Reuse an existing explicit association if it represents the outgoing intent and its lifecycle. Store that intent separately from a historical tyre event and from the prepared tick if the existing records cannot express it. General workshop appointments and automatic season or vehicle matches cannot create a pickable line. Show a missing or ambiguous assignment on the ACP order for staff to resolve.
- Derive the date from the booked start time in the site's timezone. Reuse the preparation list's local day boundary and the site's opening and holiday calendar. Publish separate dated lists for today and the next working day, one per tyre warehouse with eligible lines in the request scope. The next working day skips closures. Assignments from cancelled orders and open assignments rescheduled out of the selected date leave that list on refresh.
- One line represents one whole set. Show the tyre set number and label, source rack and bin, order number and appointment time, with the vehicle registration for identification. Order lines by rack, bin, time and a stable tie-breaker. Resolve warehouse membership from the current source for open lines and the recorded source for completed lines. Two open assignments for the same set must be resolved explicitly before either is offered to pick.
- Keep the progress of a partly picked list across refreshes using the order-linked checkout event associated with the assignment. Show its completed lines with quantity `1/1` while the list still has open lines. A fully picked list leaves the home-screen summaries. Allow an exact reload of its in-scope detail within the active date window so a user can verify a scan after a timeout.

### SOAP contract and checkout

| Operation | Behaviour |
| --- | --- |
| `GetPickingListSummaries` | Serve `Type=DepotOrder` and echo it with a localized `DescriptiveType`. Return `PickingListSummaries` with a stable scanner number for each date and tyre warehouse, a readable date and warehouse label, and actual and target counts in whole sets. Configure `PickingTasksEnabled=true` and `PickingTaskTypes=[DepotOrder]`. |
| `GetPickingLists` / `InitPickingList` | Accept the exact scoped list number from the summary, and use stable list and line IDs for subsequent calls. Return the contract's `PickingList` and `PickingLineItem` shapes with `EnablePickAll=false`. `InitPickingList` opens the same list without changing tyre or order state. Verify the supported Android app opens the task by number and matches ACP's label codes to the right line. |
| `PickLineItem` | Resolve the named list and line together and accept one whole set. Use the existing tyre checkout domain operation with `workshopOrderId` and the linked actor. Validate the assignment, order date and status, set state and source scope at commit. A successful response returns the updated typed `PickingLineItem`. |
| `FinishPickingList` | Acknowledge the scoped list and leave every still-open line available on refresh. The individual scan already posted its checkout. |

- Keep the category behind ACP's `DEPOT_ORDER` module. Reads require `tyre.set.read`. A checkout requires `tyre.set.check_out`. Resolve the linked actor, site and optional warehouse for each operation. Reject forged or stale list/line combinations and revalidate membership on writes. `StartPickingList`, `PickAllLineItems`, picking print jobs and parts picking stay outside this flow.
- The scanner must match the scanned ACP set identifier to the advertised line before it sends `PickLineItem`. The SOAP write carries line identity and quantity. It does not carry the scanned barcode as separate proof. Confirm on the target app that a wrong label does not transmit a checkout and that bulk actions are disabled. The backend independently validates the selected line and supports at most one checkout event per assignment, including concurrent scans, retries and races with ACP checkout.
- Record the completed pick and the order-linked `CHECK_OUT` together. Replaying a completed pick returns the already-picked line where the list remains addressable. A competing checkout or relocation that invalidates a still-open assignment returns the existing scanner business-error shape and prompts a refresh. Preserve the tyre set event and original rack/bin for traceability. Keep tyre events in tyre storage, separate from the parts stock ledger and invoicing.
- In the linked ACP workshop order, a checkout from the greiferschein is already completed when staff open **Räderwechsel**. Let them continue with the removed set's check-in or creation. Reuse the checkout's source rack and bin as a suggestion if still available. Keep the existing checkout-then-check-in flow for work orders without an order-linked scanner checkout.

## Acceptance and verification

| When | Then | Verification |
| --- | --- | --- |
| A linked user refreshes home with the approved categories configured | Eligible records show in their category and each task opens by its number. A new receipt is visible and an `Edited` receipt remains accessible from the goods-receipt flow. | SOAP E2E and autoscan Service + Android acceptance |
| Some lines in a put-away container are done and some remain open | The summary includes progress for the complete scoped container. Finishing the final line removes the summary. A similarly numbered order, another warehouse's lines and an unrelated receiving bin stay out of the selected task. | Contract fixtures and Postgres E2E |
| A site in `Europe/Vienna` opens the scanner on Friday and Monday is a holiday | Separate today and next-working-day lists appear for the appropriate scoped tyre warehouse. Closing or rescheduling a booked order updates the next refresh. | Domain tests with a fixed clock and site calendar, plus SOAP E2E |
| An order has several candidate sets or merely a season match | None of the candidates is pickable until staff assign the exact set on the order. The same set cannot be exposed on two outstanding assignments. | Domain tests and ACP acceptance |
| A user scans the assigned label, repeats it after a timeout, or scans from two devices | At most one linked `CHECK_OUT` exists. The completed line resolves as `1/1` on refresh. Wrong-set scans, unauthorized users and attempts from another warehouse produce no write. | Client acceptance and Postgres concurrency E2E |
| The checkout was posted on the scanner and the work order is opened in ACP | The user finishes the wheel change by storing the removed set without a second checkout or reuse of an occupied bin. | ACP workflow E2E and scanner-to-web acceptance |

## Rollout and scope

Validate the wire format against the target service client and test with autoscan Service plus Android before enabling the task flags in pilot. Record the supported versions, example configuration and anonymized request-log evidence. Ship the existing warehouse tasks independently of tyre picking. The separate supplier task list, generic parts picking lists and packing remain deferred.

## Linear tracking

| Work | Urgent issue |
| --- | --- |
| Put-away summaries and receiving scope | [AUT-2439](https://linear.app/auto-core-platform/issue/AUT-2439/autoscan-offene-einlagerungen-auf-der-startseite-anzeigen) |
| Warehouse task configuration and acceptance | [AUT-2442](https://linear.app/auto-core-platform/issue/AUT-2442/autoscan-startseiten-tasks-fur-wareneingang-einlagerung-inventur-und) |
| Explicit tyre set assignment | [AUT-2440](https://linear.app/auto-core-platform/issue/AUT-2440/reifenhotel-auszulagernden-radsatz-am-gebuchten-auftrag-zuordnen) |
| Daily tyre picking list discovery and detail | [AUT-2441](https://linear.app/auto-core-platform/issue/AUT-2441/autoscan-tagliche-reifenhotel-greiferscheine-als-depotorder-abrufen) |
| Single checkout per scanner pick | [AUT-2443](https://linear.app/auto-core-platform/issue/AUT-2443/autoscan-greiferschein-scan-lagert-den-zugeordneten-radsatz-einmalig) |
| Workshop continuation and end-to-end acceptance | [AUT-2444](https://linear.app/auto-core-platform/issue/AUT-2444/reifenhotel-raderwechsel-nach-scanner-auslagerung-fortsetzen-und-ende) |

## References

- [ADR-0044](../../01-ADR/2026-12-05-autoscan-scanner-integration.md)
- [Tyre storage spec](../Workshop/tyre-storage.md)
- [autoscan SOAP operations](https://contract.autoscan.app/DmsEndpointService.asmx)
- [autoscan tyre hotel picking workflow](https://autoscan.app/de/funktionen)
- [Existing real-scanner transaction smoke test](https://linear.app/auto-core-platform/issue/AUT-2433/autoscan-scanner-blocker-aus-dem-end-to-end-test-lottracking)
- [Linear project](https://linear.app/auto-core-platform/project/lager-scanner-autoscan-integration-5f5e3902d587)
