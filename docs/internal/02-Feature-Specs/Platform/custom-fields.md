---
title: "Custom Fields and Invoice Snapshots"
date: "2026-12-22"
module: Platform
status: accepted
linear-project: ""
linear-milestone: ""
tags: [feature-spec, platform, workshop, invoicing]
---

# Custom Fields and Invoice Snapshots

## Summary

Phase 1 of [ADR-0053](../../01-ADR/2026-12-22-extension-architecture.md) extends the existing customer and vehicle custom fields (AUT-1043, AUT-2191) to workshop orders and prints selected fields on invoices. A dealer can print the internal fleet number of a customer's car on the invoice, and a reprint shows the same number after the fleet has been renumbered.

Accepted on 2026-12-26 (Product Owner). The first draft planned drafts, publication, revisions and a migration of select options. The revision removed them: the type of a field is already fixed after creation, value writes already merge under a row lock, and issued documents are frozen.

## User Stories

- An administrator adds a field to workshop orders without help from ACP and decides whether it is printed.
- A service adviser fills in the field without losing values another colleague has entered.
- A billing clerk reprints or credits an old invoice and sees the original text.

## Scope and permissions

Active OWNER and ADMIN members manage definitions, as today. Reading and writing values follows the existing permission for the customer, vehicle or workshop order, its state and its site. Recheck the active site against the site of the workshop order on every operation. Customers and vehicles remain tenant-wide. No new access for public API, MCP or webhook consumers.

`Tenant.custom_fields_enabled` stays the switch of the platform operator. Today it is off for new tenants. Phase 1 changes the default to on, so that dealers can configure fields themselves. Existing tenants keep their setting.

Phase 1 prints on invoices and their credit notes only. Out of scope: estimates, order PDFs, purchase contracts, receipts, lists and search for workshop order fields, required fields, formulas, file uploads, free layouts and any mapping to structured invoices or accounting.

Do not use a custom field for the payer's order number or approval. ACP has domain fields for them (AUT-4588), which also reach the e-invoice.

## Definition and value contract

Existing behaviour that stays:

- 30 active fields per tenant and entity, 500 characters per text value, 50 options per select field. The existing count check is enough. A rare field above the limit after two simultaneous saves does no harm.
- Validation per type, including German number input, the check for special categories of personal data, purpose, personal data marker and retention class.
- Type and key never change after creation. Keys are never reused, also after archiving.
- Select values are stored as the option text. Replacing an option converts stored values, and a removed option stays readable on records that hold it.
- Unknown and archived keys are rejected on write. Archived values stay stored but are not shown on the record. The access report contains them.
- Reserved keys (AUT-4643): one central list, `RESERVED_CUSTOM_FIELD_KEYS`, contains the keys ACP itself stores in `custom_fields`, such as the advertising block, its origin and its history. Creating a field with a reserved key is rejected with `CUSTOM_FIELD_KEY_RESERVED`. An older field with such a key stays and is marked `reserved_key`. Records and the import mapping do not offer it, values sent for it are ignored, and its stored values are never converted. The list applies to workshop orders as well.

New behaviour:

- **Entity `WORKSHOP_ORDER`** with the same field types and limits. Every place that chooses a table by entity handles all three entities explicitly, and an unknown entity is an error. Today some places treat everything except a customer as a vehicle.
- **Print option** per field, off by default, at most 5 printable fields per entity. When a field is marked as personal data, the option warns that the printed value is kept with the invoice for the statutory period. When the option is switched on for a vehicle field that already has stored values, the administrator sees how many vehicles hold a value and is warned that a value can come from an earlier owner. The administrator either confirms that the values may be printed or clears them all in the same step. Without this choice the option stays off.
- **English label** for the field and for each select option, optional. The stored option text stays the value. The English label of a removed option stays stored while records still hold that option.
- **Version number** per definition. Every change to a definition sends the version it is based on. An older version gets 409 and changes nothing. Replacing a select option converts many records in several calls: each further call uses the version returned by the previous one. Reordering neither checks nor increases the version.
- **Printable characters.** A value of a printable field is checked when it is saved against the characters the invoice PDF can render. This includes imports. The print option cannot be switched on while stored values, labels or options contain characters the PDF cannot render. The message links to the records.

## Change of owner

A printable vehicle field can hold a reference of the current owner. The owner changes when the vehicle had a main contact and that contact is replaced by another customer or removed. Assigning the first owner is no change, so creating or importing a vehicle keeps its values.

On a change, ACP clears the stored values of printable vehicle fields in the same transaction and writes an audit entry that names the cleared fields without their values. The same transaction increases `owner_change_count` of the vehicle, also when no value was stored. Values sent in the same save belong to the new owner and are kept. The message after saving names the cleared fields. Fields without the print option stay.

The rule applies to every code path that writes the main contact: `setOwnerInTx`, adding or changing a vehicle party, their import, and the undo of a vehicle import, which writes the contact directly. Values restored by an undo belong to the restored owner and are kept. A changed payer or leasing company is no change of owner. Cancelling a purchase or sale does not restore cleared values.

Merging two customer records is no change of owner. Values stay.

## Database Impact

| Table | Change | Migration |
|---|---|---|
| `custom_field_definitions` | `print_on_invoice` (default false), `label_en` (nullable), `option_labels_en` (nullable JSON), `version` (default 1) | Additive |
| `tenants` | Default of `custom_fields_enabled` changes from false to true for new rows | No update of existing rows |
| `CustomFieldEntity` | Add `WORKSHOP_ORDER` | Additive |
| `workshop_orders` | `custom_fields` JSON, default empty object. `vehicle_owner_change_count` integer, default 0 | Additive |
| `vehicles` | `owner_change_count` integer, default 0 | Additive |
| Invoice and credit note snapshots | Optional list of printable blocks. Absence means no fields. | None. Never rewrite issued documents. |

No existing definition or value is converted. Readers of the snapshot ship before the writer.

## API Contract Changes

Regenerate OpenAPI and web types under [ADR-0010](../../01-ADR/2026-04-12-openapi-contract-first.md).

| Route | Change |
|---|---|
| `/api/custom-fields/definitions` | Accept the entity `WORKSHOP_ORDER`, the new attributes and `version` |
| Create, read and update of workshop orders | Optional `custom_fields: Record<string, string \| number \| boolean \| null>` |

Send only changed keys. A missing key keeps its value, `null` clears it. Merge under the row lock as for customers and vehicles. When two people change the same field, use the existing pattern of expected values, so that the second save gets a conflict and keeps its input. Today it covers custom fields of customers only. Vehicles and workshop orders get the same check. Guards for permission, state and site come first, also when only a custom field changes. One invalid field rejects the whole save.

A workshop order save with `custom_fields` cannot also change the schedule, move the order to another customer or vehicle, or change intake values. It is rejected with `WORKSHOP_ORDER_CUSTOM_FIELDS_SEPARATE`.

## Print contract

Follow [ADR-0023](../../01-ADR/2026-09-20-legal-invoicing-and-accounting-export.md) and the [document language rules](i18n-de-en.md).

1. **What is printed.** Active printable fields with a value, in display order: fields of the billed customer in the header, then workshop order fields, then vehicle fields. A workshop invoice takes the vehicle of the order, a vehicle sale takes the sold vehicle, a parts sale has no vehicle. An anonymous sale has no customer fields. Never infer a vehicle from the customer. Each vehicle counts its changes of owner, and a workshop order stores the count when its vehicle is set. If the two counts differ at issue, the invoice prints no vehicle fields. Do not derive this from the dates of vehicle parties or from the customer of the order.
2. **Who gets it.** Custom fields print when the cost bearer of the invoice is `CUSTOMER` or not set, as for parts and vehicle sales. A leasing or fleet company that pays for the customer counts as `CUSTOMER`. Warranty, goodwill and internal documents print none.
3. **Freeze at issue.** In the committing transaction, store a list of blocks. Each block has source type and source ID. Each field has key, type, value, label, formatted text and order. The document already freezes language and regional format. For select fields store the option text and the printed label.
4. **Missing translation.** Use the other label and freeze it. A missing translation never stops an invoice. Issuance fails only when a required source record cannot be read.
5. **Reprint and credit note.** Read only the snapshot. A credit note copies the blocks of the credited invoice unchanged. The list of copied snapshot fields is explicit in the code, so add the blocks there. Invoices issued earlier get no fields.
6. **Later.** Collective invoices ([ADR-0032](../../01-ADR/2026-10-19-collective-workshop-invoice-sources.md)) add one block per order. Their tests belong to that work.

Long texts wrap and may continue on the next page. Nothing is cut off.

## Privacy

- The access report contains the fields of the customer's workshop orders from the first release.
- Erasure empties all custom fields on the customer's workshop orders, as it does today for the customer and their vehicles. It does not depend on the personal data marker.
- The audit log never stores custom field values. For customers and vehicles this already holds. For vehicles, AUT-4647 denied `custom_fields`, mapped the type `VEHICLE` of the import undo to the policy of `Vehicle`, and removed the values already stored in the log. `WorkshopOrder` is logged as a full row, so its `custom_fields` are denied audit fields since AUT-4280 added the column. The log may name the changed field keys.
- Issued invoices keep the frozen values for the period of [ADR-0059](../../01-ADR/2026-12-26-statutory-document-retention.md).
- Update the [deletion policy](../../../deletion-policy.md) with the implementation.

## Importing data from an old system

Create the fields first, then import. An import never creates a field on its own. An administrator can create one in the mapping step, as today. The customer and vehicle imports already map columns to existing fields. Old data without a use in daily work is not imported as a custom field.

## UX Compliance

- **Settings:** the existing page for custom fields gets workshop orders as a third entity, the print option and the English label. No new page. Saving applies at once.
- **Records:** the same section for custom fields on customer, vehicle and workshop order, in display order. Hide the section when no field exists.
- **Conflicts:** keep the input and offer to reload.
- Follow [ADR-0036](../../01-ADR/2026-11-02-frontend-interaction-rules.md) for actions, Cmd+K, saving and loading. German and English texts.

## Requirements / Scenarios (WHEN/THEN)

One regression test per ID in the matching existing suite. IDs of the first draft are kept, removed ones are not reused.

| Test ID | WHEN | THEN |
|---|---|---|
| CF01 API | Two tenants use the same key | Each sees only its own definition and values. A foreign ID is not found. |
| CF02 API | A user switches away from the site of an order | Read and update are denied and no value is shown. |
| CF03 API | A user without admin rights changes a definition | Access is denied and nothing changes. |
| CF05 API | A save contains an unknown or archived key, a wrong type, 501 characters or an invalid option | The whole save fails. |
| CF06 API | A workshop order is saved with one value of each type, including zero and false | The same values are read back. |
| CF07 API | Two users change different fields of one order at the same time and one clears a third | Both changes stay and only the cleared field is empty. |
| CF10 API | A change of type or key is attempted, or an archived key is created again | It is rejected. |
| CF11 PDF | An English invoice is issued and labels change later | The reprint shows the original English labels. |
| CF13 Credit | An invoice is credited after values and labels changed | The credit note shows the original block. |
| CF14 PDF | An invoice from before this feature is reprinted | It shows no custom fields. |
| CF15 Web | A field is archived in another session | The open form refreshes its fields and keeps other input. A create dialog drops the value of the archived field and can be saved. |
| CF16 API | A public API client reads a record | It contains no custom fields. |
| CF17 PDF | Five printable fields per entity have 500 characters each, with special characters | All text is printed, also across pages. Fields without the print option are absent. |
| CF21 API | Two administrators change the same definition from the same version | One succeeds, the other gets 409 and loses no input. |
| CF22 PDF | Order and vehicle fields have the same position | Order fields come first, then vehicle fields, ties sorted by key. |
| CF23 API | A save with only custom fields violates a rule of the order | The error of that rule is returned and nothing changes. |
| CF24 PDF | A German and an English invoice contain a yes/no value and 1234.5 | Yes and No follow the language, numbers follow the frozen format. |
| CF26 PDF | A parts sale and a vehicle sale are issued | Both show customer fields, only the vehicle sale shows vehicle fields. |
| CF29 Migration | Existing definitions and values are migrated | Nothing changes and nothing is printed. |
| CF34 Credit | A vehicle sale is credited after the vehicle's fields changed | The credit note shows the original vehicle block. |
| CF35 PDF | A warranty or goodwill invoice is issued for an order with printable fields | It shows none of them. |
| CF36 API | A vehicle with a printable value gets a new owner by each supported way | The value is cleared, the audit log names the field without its value, other fields stay. A save with a new owner and a new value keeps the new value. Creating or importing a vehicle with its first owner and a value keeps the value. |
| CF37 API | A field with a reserved key is created | It is rejected. |
| CF38 API | A customer with filled order fields asks for access and then for erasure | The report contains the values. Afterwards the values are gone from the orders, the audit log contains none of them, and issued invoices are unchanged. |
| CF39 PDF | An English invoice contains a field without an English label | The German label is printed and frozen, and the invoice is issued. |
| CF40 API | A select option of a workshop order field is replaced on more than 500 orders, and vehicles have a field with the same key and value | All orders are converted without a conflict. No vehicle changes. |
| CF41 PDF | A vehicle gets a new owner and a new value while an order of the old owner is open | The invoice of the old order shows no vehicle fields, also when the change happened on the same day or the first owner came back. |
| CF42 API | The platform operator creates a tenant | Custom fields are on. The setting of existing tenants is unchanged. |
| CF43 API | The print option is switched on for a vehicle field with stored values | Without a choice nothing changes and the number of vehicles is returned. The administrator can keep or clear the values. |

## Testing Plan

Extend the existing suites for definitions, records, invoice issue, credit notes and privacy. Check the stored snapshot and the rendered PDF. Add a two-session browser test for CF15. Check OpenAPI drift and German and English PDFs before the print option is available.

## References

[Extension Architecture](../../01-ADR/2026-12-22-extension-architecture.md) owns the boundaries. This specification supersedes no ADR.

## Linear Tracking

| Field | Value |
|---|---|
| Project | Unassigned |
| Milestone | Unassigned |
| Phase 1 | [AUT-4279](https://linear.app/auto-core-platform/issue/AUT-4279) |
| Migration and definitions | [AUT-4280](https://linear.app/auto-core-platform/issue/AUT-4280), [AUT-4281](https://linear.app/auto-core-platform/issue/AUT-4281) |
| Values on workshop orders, change of owner, privacy | [AUT-4283](https://linear.app/auto-core-platform/issue/AUT-4283) |
| Settings and record UI | [AUT-4284](https://linear.app/auto-core-platform/issue/AUT-4284) |
| Snapshots, PDFs and credits | [AUT-4285](https://linear.app/auto-core-platform/issue/AUT-4285), [AUT-4286](https://linear.app/auto-core-platform/issue/AUT-4286), [AUT-4287](https://linear.app/auto-core-platform/issue/AUT-4287) |
| No longer needed | [AUT-4282](https://linear.app/auto-core-platform/issue/AUT-4282) |
