import { describe, expect, it } from 'vitest'
import i18n from 'i18next'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { bankImportToast } from './bankImportResultToast'

const base = { creditEntries: 7, debitEntries: 1, duplicateCount: 0, importedCount: 8, deduplicated: false }

async function tFor(lng: 'de' | 'en') {
  const instance = i18n.createInstance()
  await instance.init({
    lng,
    ns: ['finance'],
    defaultNS: 'finance',
    resources: { de: { finance: deFinance }, en: { finance: enFinance } },
  })
  return instance.t
}

describe('bankImportToast (AUT-1325)', () => {
  it('separates credits and skipped debits (DE)', async () => {
    const t = await tFor('de')
    expect(bankImportToast(t as never, base)).toEqual({
      kind: 'success',
      message: '7 Gutschriften zum Abgleich, 1 Abbuchung übersprungen.',
      showOpen: true,
    })
  })

  it('uses singular and duplicates (EN)', async () => {
    const t = await tFor('en')
    expect(bankImportToast(t as never, { ...base, creditEntries: 1, debitEntries: 2, duplicateCount: 1 })).toEqual({
      kind: 'success',
      message: '1 credit to reconcile, 2 debits skipped, 1 duplicate skipped.',
      showOpen: true,
    })
  })

  it('reports a re-upload as info (DE)', async () => {
    const t = await tFor('de')
    expect(bankImportToast(t as never, { ...base, importedCount: 0, duplicateCount: 8, deduplicated: true })).toEqual({
      kind: 'info',
      message: 'Dieser Kontoauszug wurde bereits hochgeladen. Keine neuen Umsätze.',
    })
  })

  it('reports nothing new as info even when not flagged deduplicated', async () => {
    const t = await tFor('en')
    expect(bankImportToast(t as never, { ...base, importedCount: 0, duplicateCount: 8 }).kind).toBe('info')
  })
})
