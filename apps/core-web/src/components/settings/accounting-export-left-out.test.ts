import { describe, expect, it } from 'vitest'
import deSettings from '../../../../../locales/de/settings.json'
import enSettings from '../../../../../locales/en/settings.json'
import { buildLeftOutCsv, type LeftOutDocument } from './accounting-export-left-out'

const documents: LeftOutDocument[] = [
  {
    id: 'a',
    kind: 'INVOICE',
    number: 'RE-2026-0075',
    date: '2026-12-03',
    grossTotal: '16675.20',
    code: 'CANCELLED_DOCUMENT',
    message: 'Cancelled invoices cannot be exported.',
  },
  {
    id: 'b',
    kind: 'PURCHASE_INVOICE',
    number: null,
    date: '2026-12-04',
    grossTotal: null,
    code: 'PURCHASE_PROFILE_UNSUPPORTED',
    message: 'x',
  },
]

function translatorFor(resource: typeof deSettings) {
  return ((key: string) => {
    const value = key
      .replace(/^accountingExport\./, '')
      .split('.')
      .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], resource.accountingExport)
    return String(value)
  }) as never
}

describe('buildLeftOutCsv (AUT-2876)', () => {
  it('writes German headers, document types and amounts without raw enum values', () => {
    const csv = buildLeftOutCsv(documents, translatorFor(deSettings))
    const [header, first, second] = csv.replace('\ufeff', '').split('\r\n')

    expect(csv.startsWith('\ufeff')).toBe(true)
    expect(header).toBe('Belegnummer;Datum;Belegart;Grund;Brutto (EUR)')
    expect(first).toMatch(/^RE-2026-0075;03\.12\.2026;Rechnung;.+;16675,20$/)
    expect(second).toContain(';Eingangsrechnung;')
    expect(second.endsWith(';')).toBe(true)
    expect(csv).not.toMatch(/INVOICE|CREDIT_NOTE|;number;/)
  })

  it('writes English headers and kinds in English', () => {
    const [header, first] = buildLeftOutCsv(documents, translatorFor(enSettings as never)).replace('\ufeff', '').split('\r\n')
    expect(header).toBe('Document number;Date;Document type;Reason;Gross (EUR)')
    expect(first).toContain(';Invoice;')
  })
})
