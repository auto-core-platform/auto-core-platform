import { beforeAll, describe, expect, it } from 'vitest'
import { changeUiLanguage, initI18n } from '@/lib/i18n'
import { PUBLIC_API_ERROR_CODE_PARAMS } from '@/api/generated/public-error-codes'
import deErrors from '../../../../locales/de/errors.json'
import enErrors from '../../../../locales/en/errors.json'
import { normalizeApiError, translateApiError } from './api-error'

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

  it('WHEN the API sends max as a number or boolean THEN the client keeps it as text', () => {
    const normalized = normalizeApiError({
      response: { status: 400, data: { code: 'STOCK_QUANTITY_TOO_LARGE', params: { max: 99999 } } },
    })
    expect(normalized?.params).toEqual({ max: '99999' })
    const topLevel = normalizeApiError({
      response: { status: 400, data: { code: 'STOCK_QUANTITY_TOO_LARGE', max: 0 } },
    })
    expect(topLevel?.params).toEqual({ max: '0' })
    const flag = normalizeApiError({
      response: { status: 409, data: { code: 'EMPLOYEE_HAS_WORKSHOP_ORDERS', params: { isActive: false } } },
    })
    expect(flag?.params).toEqual({ isActive: 'false' })
  })

  it('WHEN STOCK_QUANTITY_TOO_LARGE carries max: 99999 THEN DE and EN show 99999, no placeholder', async () => {
    const error = { response: { status: 400, data: { code: 'STOCK_QUANTITY_TOO_LARGE', params: { max: 99999 } } } }
    await changeUiLanguage('de')
    expect(translateApiError(error)).toContain('99999')
    await changeUiLanguage('en')
    expect(translateApiError(error)).toContain('99999')
    await changeUiLanguage('de')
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
    await changeUiLanguage('de')
    expect(leaks).toEqual([])
  })
})
