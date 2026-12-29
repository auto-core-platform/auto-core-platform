---
title: "RecordPage (page kit)"
date: "2026-12-29"
tags:
  - component-spec
  - ui
  - layout
---

# RecordPage (page kit)

## Purpose

Every page that shows one record (order, invoice, customer, vehicle) has the same frame. The page passes data and steps. The kit decides places, sizes, gaps, the phone layout, Ctrl+K and Ctrl+Enter. Code: `apps/core-web/src/components/page/`.

## Building blocks

| Block | Use it for |
|------|---------|
| `RecordPage` | The frame: title with status, facts, notices, main column, side panel, totals at the bottom |
| `useRecordActions` | All steps of the page in one list, each with its place |
| `PageCard` | One subject, in the main column or in the side panel |
| `RecordTable` | Read-only rows; the same definition gives the phone card |
| `RecordTabs` | Parts that are not needed at the same time; the open tab is in the address |
| `FactList` | Label and value inside a card |
| `RecordState` | Loading, not found, failed with a second try |

## Places of a step

| `place` | Where it appears |
|------|---------|
| `main` | The one button that comes next. A second one moves to "⋯" |
| `status` | Menu behind the status badge |
| `documents` | Menu "Belege": print, preview, send |
| `new` | Menu "Neu": starts another record from this one |
| `more` | "⋯". Destructive steps stand last and in red |

A blocked step gets its text from `unavailableReason` of the registry action or from `reason`. A registry action with `href` becomes a real link.

## Example

```tsx
const actions = useRecordActions('invoice', { record, context, name: invoice.invoice_number, steps })

<RecordPage
  back={{ to: '/sales/invoices', label: t('invoices.detail.back') }}
  title={invoice.invoice_number}
  status={<InvoiceStatusBadge status={invoice.status} />}
  actions={actions}
  facts={[{ id: 'customer', label: t('customer'), value: customer.name, to: customerPath(customer) }]}
  side={<RecordTasksCard type="invoice" id={invoice.id} />}
  totals={totals}
>
  <RecordTable label={t('lines')} columns={columns} groups={groups} rowId={(line) => line.id} empty={t('noLines')} />
</RecordPage>
```

## Converting a page

1. List every step, card, notice and total of the old page. Nothing may get lost; the existing tests are the check list.
2. Put the steps into `useRecordActions` and the rest into the slots of `RecordPage`. Cards keep their component.
3. Delete own phone lists, own gaps and own card frames.
4. Delete the line of the page in `record-page.guard.test.ts`.
5. In the browser tests of the page, run and check the steps only through `apps/core-web/e2e/pom/RecordPagePOM.ts`
   (`run`, `expectOffered`, `expectNotOffered`, `expectBlocked`, all by `data-action-id`), never by button name or test
   id. Every menu entry carries `data-action-id`.

Editable line grids, dialogs and print sheets stay outside the kit. An editor passes its lines as children and its own bar as `footer`.

## Rules

- No `className` for place or size on kit blocks. If a page needs something else, extend the kit.
- `record-page.guard.test.ts` finds every page with its own header. Its first list holds the record pages still to convert and only gets shorter. A new list, report or print page goes into the second list, a new record page into none.
