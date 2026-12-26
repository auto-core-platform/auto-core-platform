---
name: acp-mcp
description: Use the ACP MCP server safely; read the canonical tool catalog and behavior instructions before making MCP calls.
---

# ACP MCP skill

Read and follow [AGENTS.md](./AGENTS.md) before using the ACP MCP server. It is the canonical source for registered tools, policy behavior, errors, trace IDs, and safe usage recipes.

Pick the tool by job; [AGENTS.md](./AGENTS.md) has one section per job with the tier and when to use each tool:

- **Annahme**: slots, bays, check-in, bookings, registration intake.
- **Werkstatt**: orders, tasks, line items, findings, completion, invoice drafts, documents.
- **KVA/Kunde**: estimates, order communications, `check_contact_permission`.
- **Teile**: parts, stock, reservations, catalog, prices, purchase orders.
- **Leihwagen**: available loaners, loaner bookings.
- **Verkauf**: listing status, NoVA preview, stock age and margin reports.
- **Berichte**: KPI and revenue reports, weekly PDF, Pickerl due, staff availability.
- **Stammdaten**: customer and vehicle search and proposals, tenant settings.

Rules for every job:

- Preview every write with `dry_run: true` first. A dry run or a `needs_approval` proposal is not completed work.
- Before any customer contact (estimate mail, ready notice, reminder), call `check_contact_permission`. Stop on `allowed: false`.
- Search before you propose a customer or vehicle. On `DUPLICATE_CUSTOMER` or `DUPLICATE_VEHICLE`, propose an update instead; check warnings and `duplicate_candidates` otherwise.
- Never use a tool to get around `Off`, `HUMAN_ONLY`, or a refusal. Consent, legal and tax settings, roles, payments, invoice finalizing or sending, and deletions are human-only.

For MCP write tools, preview first with `dry_run: true`, inspect `policy_decision` and `would_change`, then call again without `dry_run` when policy allows execution or proposal.

Example read questions (wave 2 loaner / estimates / comms / check-in / staff):

- “Welche Leihwagen sind überfällig?” → `list_loaner_bookings` with `overdueOnly: true`
- “Welche KVAs von Kunde X sind offen?” → `list_estimates` with `customerId` and `status: SENT`

Example customer master-data questions:

- “Lege einen neuen Kunden an.” → `propose_customer_create` with the customer type, name, and contact data. The server checks the tenant for a duplicate e-mail, phone, UID, and name with postcode, and refuses an exact UID hit with `DUPLICATE_CUSTOMER`. Then propose `propose_customer_update` for the customer it found. A used e-mail does not block, because several customers may share one: check the candidates and ask the user when unsure.
- “Ändere die E-Mail-Adresse von Kunde X.” → `propose_customer_update` with the `customer_id`, the changed fields in `changes`, and a `reason`. Only the changed fields are stored, and a person approves the change.

Both tools are PROPOSE-only: they store a pending proposal and change nothing until a person applies it. Consent fields are not writable and are rejected by the schema.

Example vehicle master-data questions:

- “Lege ein neues Fahrzeug an.” → `propose_vehicle_create` with make, model, and optional VIN/plate/owner. Exact VIN duplicates are refused with `DUPLICATE_VEHICLE`; normalized plate or same owner make/model/first-registration matches return warnings and `duplicate_candidates`.
- “Korrigiere den Kilometerstand von Fahrzeug X.” → `propose_vehicle_update` with `vehicle_id`, `changes`, and `reason` (required when decreasing mileage). Stock, sales, listing, valuation, and inspection fields are rejected by the schema.
- “Merk dir am Fahrzeug X, dass …” / “Warne vor …” → `propose_vehicle_notice_create` with `vehicle_id`, `type` (`REMARK` or `WARNING`), `title`, and optional `body`. Campaigns and recalls cannot be proposed.
