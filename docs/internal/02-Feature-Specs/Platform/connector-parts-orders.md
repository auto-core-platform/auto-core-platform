---
title: "Connector Contract: Parts Orders"
date: "2026-12-26"
module: Platform
status: proposed
linear-project: ""
linear-milestone: ""
tags: [feature-spec, platform, integration, parts]
---

# Connector Contract: Parts Orders

## Summary

First contract under [ADR-0053](../../01-ADR/2026-12-22-extension-architecture.md), section 5. A partner connects the parts ordering of one vehicle brand and runs the connector outside ACP. Nobody types an order twice, and ACP contains no code for the brand.

The contract was tried with a prototype: a mock of ACP, a mock manufacturer with a fictional brand and a connector between them, 18 automatic tests. It was not tried with a real manufacturer. The connector parts are built when a dealer's brand and partner are known. The staff parts are useful earlier and have their own issues.

## User Stories

- Parts staff send an order in ACP and see the answer of the manufacturer per line, without opening a portal.
- A service advisor sees that a part for a waiting customer comes later.
- An administrator connects a partner, limits it to brand, supplier and sites, and can switch it off at any time.
- A partner builds and tests a connector without calling ACP.

## Principles

1. ACP owns order, stock and price. The connector delivers answers.
2. ACP records facts by itself: order number of the manufacturer, confirmed quantity, date. A person decides about another price, a replaced part, a line that is not available, a date too late for a waiting customer, a refused cancellation, cancellation costs and an unknown line. The same question is asked once.
3. An announced delivery never books stock. It fills in the goods receipt, and a person counts.
4. Every answer goes through the same service as an entry by hand or from a file. This service is planned in AUT-4580 and is not built yet. It uses the existing services for replacements and cancellations. There is no second logic for connectors.
5. No customer, plate, job number or purchase price leaves ACP. The connector learns that a customer waits, and until when. A manufacturer that needs a VIN gets it only through a later, separate option per supplier.

## Unit

A **supplier order** is the part of one purchase order that belongs to one connector: one supplier, its brands and one site. Lines of other brands stay with the staff.

| State | Meaning |
|---|---|
| `sent` | Sent in ACP, not picked up |
| `received` | Claimed by the connector |
| `accepted` | Has an order number of the manufacturer |
| `by_hand` | Staff ordered it themselves. The connector must not order, but may still deliver answers. |

Only orders sent while the connector is active become supplier orders. Orders sent earlier and receipts without an order never do. Lines of a supplier order are left out of the e-mail, the PDF for the supplier and the order file, unless staff take them over by hand.

## Reading

The connector asks for changes. ACP does not call the connector, so the partner needs no reachable address, and work after a downtime is simply caught up. A webhook as a faster signal can follow later.

| Route | Content |
|---|---|
| `GET /api/public/v1/connector` | Own state, supplier, brands, order types, sites with dealer codes |
| `GET /api/public/v1/supplier-orders?after={sequence}` | Changed supplier orders, each as a complete copy |
| `GET /api/public/v1/supplier-orders/{id}` | One supplier order |

A supplier order contains number, site, dealer code, order type, wanted date, time of sending, sequence, handling and the number of the manufacturer. Per line it contains part number, brand, quantity, cancelled quantity, unit, whether a customer waits and until when. It also lists requested cancellations. The dealer code needs the [site brands](site-brands.md), which are not built yet (AUT-4652).

## Writing

One route, `POST /api/public/v1/connector-messages`, with an `Idempotency-Key` as in [ADR-0042](../../01-ADR/2026-12-04-public-api-write-scopes-and-webhooks.md).

| Message | Content |
|---|---|
| `order_received` | Claim of a supplier order with the sequence that was read |
| `order_response` | Number of the manufacturer, time of the answer and per line one or more results: `confirmed`, `backorder`, `replaced` by one or more parts, `not_available`, each with quantity, date and price |
| `cancellation_response` | `confirmed` or `refused` with reason, and costs if any |
| `despatch_advice` | Delivery note number, site, expected date, quantities per line |
| `connector_problem` | For example `MANUFACTURER_UNAVAILABLE`, `CREDENTIALS_REJECTED`, `ORDER_NOT_ACCEPTED`, and when it is solved |

ACP answers per line with `recorded`, `needs_decision` or `superseded`.

## Rules for the connector

1. **Claim before ordering.** The claim carries the sequence that was read. If the order changed or staff took it over in the meantime, ACP refuses it. Without a claim a cancelled line could still be ordered. A claim is valid for one attempt only. After a restart, an error or a pause, the connector claims again directly before ordering. ACP refuses the claim if staff took the order over.
2. **Search before ordering.** The connector first looks for its own reference at the manufacturer, so that a crash never leads to a second order. If a manufacturer offers no such search, the connector reports the case and a person decides.
3. **Each answer is the complete state of a line.** An older answer never replaces a newer one.
4. **No change message.** Less is a cancellation, more is a new order.
5. **Credentials of the manufacturer** stay with the partner.

## Rights

New scopes `supplier-orders:read` and `supplier-orders:write`. The key belongs to exactly one connector and can hold only these two scopes. The connector is limited to one supplier, its brands and sites. Today's keys are valid for the whole tenant, so this limit has to be built first. Anything else looks as if it did not exist. Switching the connector off or revoking the key stops access at once.

## Errors

| Status and code | The connector |
|---|---|
| 401, 403 `CONNECTOR_OFF` | stops |
| 404 | has no right to the order or it does not exist |
| 409 `ORDER_CHANGED` | reads again |
| 409 `ORDER_HANDLED_BY_HAND` | does not order |
| 409 `MCP_COMMAND_IDEMPOTENCY_CONFLICT`, `DELIVERY_NOTE_EXISTS` | has a fault |
| 422 with code and field | corrects the message, nothing was stored |
| 429, 5xx | tries again later |

## When something goes wrong

| Case | ACP | Staff |
|---|---|---|
| Connector does not pick up | Notice after 15 minutes for urgent orders and 4 working hours for others, adjustable | Take over by hand: file or portal |
| Manufacturer or login fails | Shows the reported problem | Wait or take over |
| Take over although already claimed | Asks to check the portal first | Confirm, then enter the number of the manufacturer |
| Line or goods unknown | Processes the rest and asks | Assign or dismiss |
| Delivery differs | Books the counted quantity | Clarify the difference |
| Connector switched off or replaced | Open orders stay. Orders with a number of the manufacturer can move to the next connector, claimed orders without a number are checked by a person. | Work as without a connector |

If staff order in the portal without taking the order over in ACP, the connector orders it as well. The page must therefore show clearly who orders.

## UX Compliance

No new page for work. The state of the transfer, the answers per line and the open questions are on the purchase order. The list of purchase orders gets a filter, and open questions appear as one bundled line in "Meine Aufgaben" (AUT-4642). The connector is set up on the supplier, next to the existing order settings. Follow [ADR-0036](../../01-ADR/2026-11-02-frontend-interaction-rules.md).

## Partner kit

A test tenant with invented data, the reference connector for a fictional brand and the contract tests. The same tests run in the CI of ACP, so that a change of ACP cannot break the contract unnoticed. Changes follow the version rules of ADR-0053.

## Standards

The structure follows the usual three steps order, order response and despatch advice, as in UBL and EDIFACT. Several results per line are taken from the idea of the [Peppol order response](https://docs.peppol.eu/poacc/upgrade-3/profiles/28-ordering/). ACP uses its own simple words and copies no schema. A connector converts to the format its manufacturer needs.

## Requirements / Scenarios (WHEN/THEN)

| Test ID | WHEN | THEN |
|---|---|---|
| CP01 | An order with two brands is sent and one has a connector | The connector sees only its lines, the others stay with staff |
| CP02 | A line is partly confirmed, partly in back order and partly replaced | Each part of the quantity is shown, only the replacement asks a person |
| CP03 | A line is cancelled between reading and claiming | The claim is refused and the old quantity is not ordered |
| CP04 | The connector stops after ordering and starts again | The order exists once at the manufacturer |
| CP05 | The same message arrives twice, or an older one after a newer one | The state does not change |
| CP06 | Staff take an order over by hand | The connector cannot claim it, later answers still arrive |
| CP07 | An announced delivery arrives | Stock is unchanged until a person books the receipt |
| CP08 | A connector asks for an order of another supplier, brand or site | It gets 404 |
| CP09 | The connector is off for a day | Staff see the open transfers, afterwards every order is processed once |
| CP10 | A supplier order for a workshop job is read | It contains no customer, plate, job number or price |
| CP11 | The connector claims an order and stops, staff take it over and order by hand, the connector starts again | The new claim is refused and nothing is ordered |
| CP12 | A connector is switched on while older orders are open, and a mixed order is then sent by e-mail | It sees none of the older orders. The e-mail contains only the lines without a connector. |

## Reuse for other processes

Reusable for warranty claims, vehicle orders and sales reports: the connector with its limits, reading by sequence, the message with key and time, the claim, open questions, problem reports and taking over by hand. Each process needs its own content. Price files are bulk data and need a file route.

## Not needed for the first partner

Webhooks for orders, app store, OAuth, pages of a partner inside ACP, automatic acceptance of prices, automatic stock booking, live price and availability.

## Not verified

- Whether real manufacturers allow a search by the reference of the dealer and give a reliable time for an answer
- Licence terms of STAR and openTRANS, only relevant for a partner that uses them

## Testing Plan

One test per ID above against the real API, plus the contract tests of the partner kit.

## References

[ADR-0053](../../01-ADR/2026-12-22-extension-architecture.md), [site brands](site-brands.md), [interface register](interface-register.md), [developer guide](partner-api-webhooks-developer-guide.md)

## Linear Tracking

| Field | Value |
|---|---|
| Useful without a partner | [AUT-4580](https://linear.app/auto-core-platform/issue/AUT-4580) answers per line, [AUT-4652](https://linear.app/auto-core-platform/issue/AUT-4652) dealer number per site, [AUT-4650](https://linear.app/auto-core-platform/issue/AUT-4650) state of the transfer |
| Connector | [AUT-4648](https://linear.app/auto-core-platform/issue/AUT-4648), [AUT-4649](https://linear.app/auto-core-platform/issue/AUT-4649) |
| Partner kit | [AUT-4651](https://linear.app/auto-core-platform/issue/AUT-4651) |
