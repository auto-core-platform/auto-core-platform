import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'
import deFinance from '../../../../../locales/de/finance.json'
import { creditNoteDisplayTitle } from './credit-note-title'

const t = ((key: string, options?: Record<string, string>) => {
  const value = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], deFinance) as string
  return value.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => options?.[name] ?? '')
}) as unknown as TFunction<'finance'>

const draft = { creditNumber: null, invoiceNumber: 'RE-2026-0075', customerName: 'Jane Doe' }

describe('creditNoteDisplayTitle', () => {
  it('uses the credit number once issued', () => {
    expect(creditNoteDisplayTitle(t, { ...draft, creditNumber: 'CN-2026-0004', status: 'FINALIZED' })).toBe('CN-2026-0004')
  })

  it('names a draft "Gutschrift-Entwurf zu <invoice>"', () => {
    expect(creditNoteDisplayTitle(t, { ...draft, status: 'DRAFT' })).toBe('Gutschrift-Entwurf zu RE-2026-0075 · Jane Doe')
    expect(creditNoteDisplayTitle(t, { ...draft, customerName: null })).toBe('Gutschrift-Entwurf zu RE-2026-0075')
    expect(creditNoteDisplayTitle(t, { ...draft, invoiceNumber: null })).toBe('Gutschrift-Entwurf')
  })

  it('marks a voided draft as void', () => {
    expect(creditNoteDisplayTitle(t, { ...draft, status: 'VOID' })).toBe('Gutschrift-Entwurf zu RE-2026-0075 · Jane Doe (ungültig)')
  })
})
