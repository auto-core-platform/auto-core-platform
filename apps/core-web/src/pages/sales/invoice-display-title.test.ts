import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'
import { invoiceDisplayTitle } from './invoice-display-title'

const t = ((key: string, opts?: { number?: string }) => `${key}:${opts?.number}`) as unknown as TFunction<'sales'>
const id = '6d9fe6a1-0000-4000-8000-000000000000'

describe('invoiceDisplayTitle', () => {
  it('WHEN a draft has no invoice number THEN the draft number is the title, never the id', () => {
    const title = invoiceDisplayTitle(t, { invoice_number: null, draft_number: 'RE-D-20', id } as never)
    expect(title).toBe('shared.invoiceDraftTitle:RE-D-20')
    expect(title).not.toContain('6d9fe6a1')
  })

  it('WHEN an invoice is issued THEN the invoice number is unchanged', () => {
    expect(invoiceDisplayTitle(t, { invoice_number: 'RE-2026-7', draft_number: 'RE-D-20' })).toBe('RE-2026-7')
  })

  it('WHEN neither number exists THEN there is no title', () => {
    expect(invoiceDisplayTitle(t, { invoice_number: null, draft_number: undefined })).toBeNull()
  })
})
