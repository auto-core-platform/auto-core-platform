import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { changeUiLanguage, initI18n } from '@/lib/i18n'
import { PUBLIC_API_ERROR_CODE_PARAMS } from '@/api/generated/public-error-codes'
import deErrors from '../../../../locales/de/errors.json'
import enErrors from '../../../../locales/en/errors.json'
import { getFieldIssueMessage, normalizeApiError, translateApiError } from './api-error'

/** Placeholders the calling screen fills itself (not forwarded by the API). */
const CALLER_INTERPOLATED = new Set(['orderNumber'])
const PLACEHOLDER = /\{\{\s*([\w.]+)\s*\}\}/g
const SAMPLE = 471

type Texts = Record<string, string>

function placeholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1])
}

function codesWithParams(): [string, readonly string[]][] {
  return Object.entries(PUBLIC_API_ERROR_CODE_PARAMS).filter(([, keys]) => keys.length > 0)
}

describe('AUT-2584: error params contract', () => {
  beforeAll(async () => {
    await initI18n({ language: 'de' })
  })

  afterEach(async () => {
    await changeUiLanguage('de')
  })

  it.each([
    ['nested number', { code: 'STOCK_QUANTITY_TOO_LARGE', params: { max: 99999 } }, { max: '99999' }],
    ['top-level zero', { code: 'STOCK_QUANTITY_TOO_LARGE', max: 0 }, { max: '0' }],
    ['boolean', { code: 'EMPLOYEE_HAS_WORKSHOP_ORDERS', params: { isActive: false } }, { isActive: 'false' }],
  ])('WHEN the API sends %s THEN the client keeps it as text', (_label, data, expected) => {
    expect(normalizeApiError({ response: { status: 400, data } })?.params).toEqual(expected)
  })

  it.each([
    ['de', 'STOCK_QUANTITY_TOO_LARGE', { params: { max: 99999 } }, 'Die Menge ist zu groß (max. 99999 pro Buchung).'],
    ['en', 'STOCK_QUANTITY_TOO_LARGE', { params: { max: 99999 } }, 'Quantity too large (max. 99999 per booking).'],
    ['de', 'VALUE_OUT_OF_RANGE', { min: 0, max: 9999 }, 'Wert außerhalb des Bereichs (0 bis 9999).'],
    ['en', 'VALUE_OUT_OF_RANGE', { min: 0, max: 9999 }, 'Value out of range (0 to 9999).'],
    ['de', 'MASTER_DATA_FIELD_TOO_LONG', { max: 60 }, 'Der Wert ist zu lang (max. 60 Zeichen).'],
    ['en', 'MASTER_DATA_FIELD_TOO_LONG', { max: 60 }, 'The value is too long (max. 60 characters).'],
    ['de', 'PURCHASE_ORDER_UNIT_COST_TOO_LARGE', { params: { max: 99999.99 } }, 'Preis zu hoch (max. 99.999,99).'],
    ['en', 'PURCHASE_ORDER_UNIT_COST_TOO_LARGE', { params: { max: 99999.99 } }, 'Price too high (max. 99,999.99).'],
  ] as const)('WHEN %s %s carries %j THEN the sentence shows the limit', async (lang, code, extra, expected) => {
    await changeUiLanguage(lang)
    const message = translateApiError({ response: { status: 400, data: { code, ...extra } } })
    expect(message).toBe(expected)
    expect(message).not.toContain('{{')
  })

  it.each([
    ['de', 'Forderungen € 15.759,36, Guthaben € 250,00'],
    ['en', 'receivables € 15.759,36, credits € 250,00'],
  ] as const)('WHEN the erasure is refused in %s THEN the amounts read like prices (AUT-2819)', async (lang, expected) => {
    await changeUiLanguage(lang)
    const data = { code: 'CUSTOMER_ERASURE_BLOCKED', count: 3, totalAmount: '15759.36', totalCredit: '250.00', currency: 'EUR' }
    expect(translateApiError({ response: { status: 409, data } })?.replace(/\u00a0/g, ' ')).toContain(expected)
  })

  it('WHEN a field issue code has a limit THEN the field text shows it', () => {
    expect(getFieldIssueMessage('MASTER_DATA_FIELD_TOO_LONG', { max: '32' })).toBe('Der Wert ist zu lang (max. 32 Zeichen).')
  })

  it('WHEN a text uses a placeholder THEN the registry forwards it (or the caller fills it)', () => {
    const gaps: string[] = []
    for (const [lang, texts] of [['de', (deErrors as { codes: Texts }).codes], ['en', (enErrors as { codes: Texts }).codes]] as const) {
      for (const [code, text] of Object.entries(texts)) {
        const allowed = new Set<string>(PUBLIC_API_ERROR_CODE_PARAMS[code as keyof typeof PUBLIC_API_ERROR_CODE_PARAMS] ?? [])
        for (const name of placeholders(text)) {
          if (!allowed.has(name) && !CALLER_INTERPOLATED.has(name)) gaps.push(`${lang}:${code}:${name}`)
        }
      }
    }
    expect(gaps).toEqual([])
  })

  it.each(['de', 'en'] as const)('WHEN any code with params is rendered in %s THEN no {{…}} remains and the value is inserted', async (lang) => {
    await changeUiLanguage(lang)
    const texts = (lang === 'de' ? deErrors : enErrors).codes as Texts
    const leaks: string[] = []
    for (const [code, keys] of codesWithParams()) {
      const params = Object.fromEntries(keys.map((key) => [key, SAMPLE]))
      const message = translateApiError({ response: { status: 400, data: { code, params } } })
      const used = placeholders(texts[code] ?? '').filter((name) => keys.includes(name))
      if (message.includes('{{')) leaks.push(`${code}: ${message}`)
      if (used.length > 0 && !message.includes(String(SAMPLE))) leaks.push(`${code}: value missing in ${message}`)
    }
    expect(leaks).toEqual([])
  })
})
