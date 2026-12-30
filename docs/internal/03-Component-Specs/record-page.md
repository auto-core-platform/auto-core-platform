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
| `RecordState` | Loading, not found, failed with a second try. Without a network the first load shows the failure and goes on by itself once the network is back |

## Places of a step

| `place` | Where it appears |
|------|---------|
| `main` | The one button that comes next. A second one moves to "⋯" |
| `beside` | The one outline button left of the main button in the bar. On a phone, and for a second one, "⋯"; a step that also has another place is not repeated there |
| `status` | Menu behind the status badge |
| `documents` | Menu "Belege": print, preview, send. A single document is a button with its own name. `documentsExtra` stands below the entries (scanner code) |
| `new` | Menu "Neu": starts another record from this one |
| `more` | "⋯". Destructive steps stand last and in red |

A blocked step gets its text from `unavailableReason` of the registry action or from `reason`. A registry action with `href` becomes a real link.

Flags of a step:

| Flag | Use it when |
|------|---------|
| `loading` | The step runs right now |
| `pending` | The button waits for unsaved input. Ctrl+K keeps the step, because its run saves first. Not for a step that is running: that is `loading`, or `busy` for all steps |
| `unknown` | It is not known yet whether the step may run, e.g. another record still loads: the button waits without a reason, and Ctrl+K leaves the step out |
| `danger` | The step ends something, but the registry does not mark it `destructive` |
| `reasonOnPage` | The user looks for the step: its reason stands below the buttons, not only in the menu |

`side` as a list gives every entry its own panel. Keep an entry that is empty now as `null`, so the others keep what is typed in them.

A step that both the page and the record search offer appears once in Ctrl+K: the page runs it. A step that is blocked on the page is blocked in Ctrl+K as well; a step the search knows itself stays visible there, greyed out.

Pass `busy` to `useRecordActions` while one step of the record is running: until it is done no other step of the record starts, neither on the page nor in Ctrl+K, also none that only the search knows. A button outside the title line asks `useBlockedRecordActions`.

## Small options

| Option | Use it for |
|------|---------|
| `totals` without `gross` and `vat` | A document that knows only net (purchase order): net is the large amount |
| `totals="live"` | An editor that knows its amounts only while the user types; it calls `useReportTotals` |
| `onPhone` on a line in `totals.leading` | An amount that stays visible in the one-row bar of a phone |
| `PageCard` `flush` | Content that brings its own padding, e.g. a line editor |
| `PageCard` `empty` | Nothing to show: the title line with its action stays; in the side panel a card without an action disappears |
| `RecordState` `failed` | Text for a failure without a reason from the API |
| `RecordState` `failedTitle` | What could not be loaded: stands above the reason of the API (403, 500), and alone when there is no answer |
| `RecordTable` column `kind: 'action'` | The button of a row, e.g. remove. Its header is only read out |
| `RecordTable` column `phone: 'input'` | An input of the row: on a phone it shares the second line with the button of the row |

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
2. Put the steps into `useRecordActions` and the rest into the slots of `RecordPage`. Cards keep their component. Keep `record`, `context` and `steps` in a `useMemo` and handlers in `useStableRun` (`features/actions/use-stable-run.ts`): a new list is published to Ctrl+K again.
3. Delete own phone lists, own gaps, own card frames and, in both languages, every text that lost its last use (CI does not report them).
   In the pull request name only the pictures that prove the change, 1440 px, 390 px and dark mode among them: the reviewer gets the first 40.
   The request behind `RecordState` must throw with the HTTP status (`throwHttpError`), or every failure reads "not found".
   Without a network the same failure shows, and the page loads by itself once the network is back. Test it with the real request and a replaced `fetch` (`CreditNoteDetailPage.loading.test.tsx`).
4. Call `usePageBreadcrumbs` next to the query of the page, so that the path also stands while the record loads.
5. Delete the line of the page in `record-page.guard.test.ts`.
6. Search `apps/core-web/e2e` for the old test ids, button names and reason texts. A step that moved into a menu needs its menu opened first; a check that something is absent must name the new place, or it passes without checking.
7. In the browser tests of the page, run and check the steps only through `apps/core-web/e2e/pom/RecordPagePOM.ts`
   (`run`, `expectOffered`, `expectNotOffered`, `expectOnlyOffered`, `expectBlocked`, all by `data-action-id`), never by
   button name or test id; then a step can move without a change in a spec. Every menu entry carries `data-action-id`.

On a phone (below 640 px) the head is one row: way back, title, status and one "⋯" menu that also holds "Neu" and "Belege". The breadcrumb is hidden. Mark the facts that are needed all the time with `important` (customer, vehicle, due date; two, at most three): only they stay visible there, the others and every `detail` open with "Mehr". Without a marked fact all of them show.

Slots for special cases: `mainAction` (own main button with its reason, e.g. a split button), `factsBar` (facts edited in place), `noticeDetails` (the notices in full), `unsaved` (Ctrl+Enter saves first).

Editable line grids, dialogs and print sheets stay outside the kit. An editor passes its lines as children, sets `totals="live"` on the page and hands over its amounts with `useReportTotals` while the user types: only the bar draws again. No page builds a bar, a portal for it or a Ctrl+Enter for the main step of its own.

## Rules

- No `className` for place or size on kit blocks. If a page needs something else, extend the kit.
- `record-page.guard.test.ts` finds every page with its own header. Its first list holds the record pages still to convert and only gets shorter. A new list, report or print page goes into the second list, a new record page into none.
