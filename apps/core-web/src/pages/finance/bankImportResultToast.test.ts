import { describe, expect, it } from 'vitest'
import i18n from 'i18next'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { bankImportToast, type BankImportResult } from './bankImportResultToast'

const base: BankImportResult = {
  importedCount: 8,
  importedCreditCount: 7,
  importedDebitCount: 1,
  importedReturnDebitCount: 0,
  duplicateCount: 0,
  skippedZeroCount: 0,
  rejectedFutureCount: 0,
  skippedPendingCount: 0,
  deduplicated: false,
}

async function tFor(lng: 'de' | 'en') {
  const instance = i18n.createInstance()
  await instance.init({
    lng,
    ns: ['finance'],
    defaultNS: 'finance',
    resources: { de: { finance: deFinance }, en: { finance: enFinance } },
  })
  return instance.getFixedT(lng, 'finance')
}

const CASES: ReadonlyArray<{
  name: string
  lng: 'de' | 'en'
  result: BankImportResult
  expected: ReturnType<typeof bankImportToast>
}> = [
  {
    name: 'separates credits and skipped debits',
    lng: 'de',
    result: base,
    expected: { kind: 'success', message: '7 Zahlungseingänge zum Abgleich, 1 Zahlungsausgang übersprungen.', showOpen: true },
  },
  {
    name: 'names returned direct debits and keeps the open action (AUT-2912)',
    lng: 'de',
    result: { ...base, importedCount: 2, importedCreditCount: 0, importedDebitCount: 0, importedReturnDebitCount: 2 },
    expected: { kind: 'success', message: '2 Rücklastschriften zu prüfen.', showOpen: true },
  },
  {
    name: 'uses the singular for one returned direct debit in English (AUT-2912)',
    lng: 'en',
    result: { ...base, importedCount: 2, importedCreditCount: 1, importedDebitCount: 0, importedReturnDebitCount: 1 },
    expected: {
      kind: 'success',
      message: '1 incoming payment to reconcile, 1 direct debit return to review.',
      showOpen: true,
    },
  },
  {
    name: 'uses singular forms and duplicates',
    lng: 'en',
    result: { ...base, importedCount: 3, importedCreditCount: 1, importedDebitCount: 2, duplicateCount: 1 },
    expected: { kind: 'success', message: '1 incoming payment to reconcile, 2 outgoing payments skipped, 1 duplicate skipped.', showOpen: true },
  },
  {
    name: 'counts only new entries for a partial overlap (7 credits + 1 debit, 3 duplicates)',
    lng: 'de',
    result: { ...base, importedCount: 5, importedCreditCount: 4, importedDebitCount: 1, duplicateCount: 3 },
    expected: {
      kind: 'success',
      message: '4 Zahlungseingänge zum Abgleich, 1 Zahlungsausgang übersprungen, 3 Duplikate übersprungen.',
      showOpen: true,
    },
  },
  {
    name: 'hides the open action when no new credit landed',
    lng: 'de',
    result: { ...base, importedCount: 1, importedCreditCount: 0, importedDebitCount: 1, duplicateCount: 7 },
    expected: { kind: 'success', message: '1 Zahlungsausgang übersprungen, 7 Duplikate übersprungen.', showOpen: false },
  },
  {
    name: 'adds the 0 € and future-dated counts in one line (AUT-2544)',
    lng: 'de',
    result: { ...base, importedCount: 3, importedCreditCount: 3, importedDebitCount: 0, skippedZeroCount: 1, rejectedFutureCount: 2 },
    expected: {
      kind: 'success',
      message: '3 Zahlungseingänge zum Abgleich, 1 0-€-Buchung übersprungen, 2 Buchungen mit Zukunftsdatum abgelehnt.',
      showOpen: true,
    },
  },
  {
    name: 'names skipped entries instead of "nothing new" when nothing was imported (AUT-2544)',
    lng: 'en',
    result: { ...base, importedCount: 0, importedCreditCount: 0, importedDebitCount: 0, rejectedFutureCount: 1 },
    expected: { kind: 'info', message: '1 future-dated entry rejected.' },
  },
  {
    name: 'counts pending entries in the summary line (AUT-2927)',
    lng: 'de',
    result: { ...base, importedCount: 1, importedCreditCount: 1, importedDebitCount: 0, skippedPendingCount: 1 },
    expected: { kind: 'success', message: '1 Zahlungseingang zum Abgleich, 1 Vormerkung nicht übernommen.', showOpen: true },
  },
  {
    name: 'names what is still left out on a re-upload (AUT-2927)',
    lng: 'en',
    result: { ...base, importedCount: 0, deduplicated: true, rejectedFutureCount: 1, skippedPendingCount: 2 },
    expected: {
      kind: 'info',
      message: 'This statement was already uploaded. No new transactions. 1 future-dated entry rejected, 2 pending entries not imported.',
    },
  },
  {
    name: 'reports a re-upload of the same file as info',
    lng: 'de',
    result: { ...base, importedCount: 0, importedCreditCount: 0, importedDebitCount: 0, duplicateCount: 8, deduplicated: true },
    expected: { kind: 'info', message: 'Dieser Kontoauszug wurde bereits hochgeladen. Keine neuen Umsätze.' },
  },
  {
    name: 'reports an overlapping file with nothing new as info',
    lng: 'en',
    result: { ...base, importedCount: 0, importedCreditCount: 0, importedDebitCount: 0, duplicateCount: 8 },
    expected: { kind: 'info', message: 'No new transactions (all already present).' },
  },
]

describe('bankImportToast (AUT-1325)', () => {
  it.each(CASES)('$name', async ({ lng, result, expected }) => {
    expect(bankImportToast(await tFor(lng), result)).toEqual(expected)
  })
})

describe('bankImportToast balances (AUT-2926)', () => {
  it.each(['de', 'en'] as const)('warns with the amount and keeps the summary (%s)', async (lng) => {
    const t = await tFor(lng)
    const toast = bankImportToast(t, { ...base, balanceDifference: '3900.00' })
    expect(toast.kind).toBe('warning')
    expect(toast.message).toMatch(lng === 'de' ? /^Differenz im Auszug: .*3\.900,00/ : /^Statement difference: .*3[.,]900/)
    expect(toast.message).toContain(bankImportToast(t, base).message)
  })

  it('stays a normal success when balances add up or are absent, and on a re-upload', async () => {
    const t = await tFor('de')
    expect(bankImportToast(t, { ...base, balanceDifference: '0.00' }).kind).toBe('success')
    expect(bankImportToast(t, { ...base, balanceDifference: null }).kind).toBe('success')
    expect(bankImportToast(t, { ...base, deduplicated: true, balanceDifference: '5.00' }).kind).toBe('info')
  })
})
