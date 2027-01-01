import { describe, expect, it, beforeAll, vi } from 'vitest'
import { initI18n, changeUiLanguage } from '@/lib/i18n'
import { fetchJsonWithAuth, getErrorMessage, normalizeApiError, translateApiError } from './api-error'
import { RequestTimeoutError } from './request-timeout'

describe('api-error decoder', () => {
  beforeAll(async () => {
    await initI18n({ language: 'de' })
  })

  it('WHEN the request timed out THEN the copy is the timeout text in DE and EN, not the 5xx or empty text', async () => {
    expect(getErrorMessage(new RequestTimeoutError(), 'Laden fehlgeschlagen')).toBe('Der Server antwortet nicht. Bitte erneut versuchen.')
    await changeUiLanguage('en')
    expect(getErrorMessage(new RequestTimeoutError(), 'Load failed')).toBe('The server is not responding. Please try again.')
    await changeUiLanguage('de')
  })

  it.each([
    ['WALK_IN_LIMIT_EXCEEDED', /^Über € 400,00 brutto Kunde mit Name und Adresse wählen\.$/],
    ['SMALL_AMOUNT_LIMIT_TOO_HIGH', /^Die Grenze darf höchstens € 400,00 sein\.$/],
  ])('AUT-3368: %s shows the limit as a German price', (code, text) => {
    const error = { response: { status: 422, data: { code, params: { limit: '400.00', currency: 'EUR' } } } }

    expect(translateApiError(error)?.replace(/\s/g, ' ')).toMatch(text)
  })

  it('translates a known wire code using errors:codes without backend message text', () => {
    const error = {
      response: {
        status: 409,
        data: {
          code: 'CHECK_IN_CONFLICT',
          message: 'English diagnostic only',
        },
      },
    }
    expect(translateApiError(error)).toBe(
      'Die Annahme wurde zwischenzeitlich geändert. Bitte laden Sie die Seite neu und versuchen Sie es erneut.',
    )
  })

  it('AUT-2477: WHEN the API answers VALIDATION_FAILED THEN DE and EN text come from errors:codes and the fields are marked', async () => {
    const error = {
      response: {
        status: 400,
        data: {
          code: 'VALIDATION_FAILED',
          message: 'Validation failed',
          field_issues: [
            { field: 'email', code: 'invalid_email' },
            { field: 'last_name', code: 'required' },
          ],
        },
      },
    }
    expect(normalizeApiError(error)?.violations).toEqual([
      { field: 'email', code: 'invalid_email' },
      { field: 'last_name', code: 'required' },
    ])
    expect(translateApiError(error)).toBe('Einige Felder sind ungültig.')
    await changeUiLanguage('en')
    expect(translateApiError(error)).toBe('Some fields are invalid.')
    await changeUiLanguage('de')
  })

  it.each([
    ['DEMO_ACTION_FORBIDDEN', 403, 'Diese Aktion ist im Demo-Zugang nicht verfügbar.', 'This action is not available in the demo account.'],
    ['FORBIDDEN_PERMISSION', 403, 'Dafür fehlt Ihnen die Berechtigung.', 'You do not have permission for this.'],
    ['CUSTOMER_NOT_FOUND', 404, 'Kunde nicht gefunden.', 'Customer not found.'],
    ['BAY_NOT_FOUND', 404, 'Arbeitsplatz nicht gefunden.', 'Bay not found.'],
    ['PURCHASE_ORDER_ITEM_NOT_FOUND', 404, 'Bestellposition nicht gefunden.', 'Purchase order item not found.'],
    ['CATALOG_ITEM_NOT_FOUND', 404, 'Katalogteil nicht gefunden.', 'Catalog item not found.'],
    ['PURCHASE_ORDER_NOT_RECEIVABLE', 409, 'Auf diese Bestellung kann kein Wareneingang mehr gebucht werden.', 'This purchase order can no longer receive goods.'],
  ])('shows DE and EN text for %s instead of the backend message', async (code, status, de, en) => {
    const error = { response: { status, data: { code, message: 'Access denied.' } } }
    expect(translateApiError(error)).toBe(de)
    await changeUiLanguage('en')
    expect(translateApiError(error)).toBe(en)
  })

  it.each([
    [409, 'LOANER_BOOKING_OVERLAP', { bookedFrom: '07.12.2026 08:30', bookedTo: '07.12.2026 19:00' }, 'Der Wagen ist von 07.12.2026 08:30 bis 07.12.2026 19:00 bereits gebucht.'],
    [400, 'LOANER_ODOMETER_IN_INVALID', { minOdometer: '18450' }, 'Der Kilometerstand muss mindestens 18.450 sein (Stand bei Übergabe).'],
    [409, 'LOANER_VEHICLE_ON_LOAN', {}, 'Der Wagen ist noch auf einer anderen Buchung verliehen.'],
    [403, 'LOANER_FORBIDDEN_WRITE', {}, 'Ihre Rolle darf Ersatzfahrzeuge und Buchungen nicht ändern.'],
  ])('shows loaner code %s %s with its details instead of the generic copy', (status, code, params, expected) => {
    const error = { response: { status, data: { code, message: 'ignored', params } } }
    expect(normalizeApiError(error)?.code).toBe(code)
    expect(translateApiError(error)).toBe(expected)
  })

  it.each([
    ['FISCAL_PERIOD_LOCKED', 'Fiskalperiode ist gesperrt (Sperrdatum 30.11.2026).'],
    ['BANK_PERIOD_LOCKED', 'Buchungstag ist gesperrt (Sperrdatum 30.11.2026). In offener Periode buchen.'],
  ])('AUT-2907: %s names the lock date in German', (code, expected) => {
    const error = { response: { status: 422, data: { code, message: 'ignored', lockDay: '2026-11-30' } } }
    expect(translateApiError(error)).toBe(expected)
  })

  it.each([
    ['FISCAL_PERIOD_LOCKED', 'Fiskalperiode ist gesperrt.'],
    ['BANK_PERIOD_LOCKED', 'Buchungstag ist gesperrt. In offener Periode buchen.'],
  ])('AUT-2907: %s without a lock date has no raw placeholder', (code, expected) => {
    const error = { response: { status: 422, data: { code, message: 'ignored' } } }
    expect(translateApiError(error)).toBe(expected)
  })

  it.each([
    ['FISCAL_PERIOD_LOCKED', 'Fiscal period locked (lock date 30/11/2026).'],
    ['BANK_PERIOD_LOCKED', 'Booking day locked (lock date 30/11/2026). Book in an open period.'],
  ])('AUT-2907: %s names the lock date in English', async (code, expected) => {
    await changeUiLanguage('en')
    const error = { response: { status: 422, data: { code, message: 'ignored', lockDay: '2026-11-30' } } }
    expect(translateApiError(error)).toBe(expected)
  })

  it.each([
    ['de', '2026-12-31', 'Der Dezember ist im Abschluss. Bitte mit einem Datum ab 01.01. buchen oder an die Buchhaltung wenden.'],
    ['de', '2027-01-31', 'Der Jänner ist im Abschluss. Bitte mit einem Datum ab 01.02. buchen oder an die Buchhaltung wenden.'],
    ['en', '2026-12-31', 'December is being closed. Please book with a date from 01/01 or ask accounting.'],
  ] as const)('AUT-4901: a month in closing is named with the first open day (%s, %s)', async (language, lockDay, expected) => {
    await changeUiLanguage(language)
    const error = { response: { status: 422, data: { code: 'FISCAL_PERIOD_IN_CLOSING', message: 'ignored', lockDay } } }
    expect(translateApiError(error)).toBe(expected)
  })

  it('AUT-1560: names the part number and open remainder for an over-receipt', () => {
    const error = {
      response: {
        status: 400,
        data: {
          code: 'PURCHASE_RECEIPT_EXCEEDS_REMAINING',
          message: 'ignored',
          params: { sku: 'SKU-1', remaining: '8' },
        },
      },
    }
    expect(translateApiError(error)).toBe('Höchstens 8 von SKU-1 noch offen.')
  })

  it('interpolates allowlisted params for vehicle active order conflicts', () => {
    const error = {
      response: {
        status: 409,
        data: {
          code: 'VEHICLE_HAS_ACTIVE_ORDER',
          message: 'ignored',
          orderNumber: 'WO-2026-0042',
        },
      },
    }
    const normalized = normalizeApiError(error)
    expect(normalized?.params.orderNumber).toBe('WO-2026-0042')
    const text = translateApiError(error)
    expect(text).toContain('WO-2026-0042')
    expect(text).not.toContain('ignored')
  })

  it('falls back to generic unexpected copy for unknown codes', () => {
    const error = {
      response: {
        status: 400,
        data: {
          code: 'TOTALLY_UNKNOWN_CODE',
          message: 'Do not show this',
        },
      },
    }
    expect(translateApiError(error)).toBe(
      'Ein unerwarteter Fehler ist aufgetreten.',
    )
  })

  it('switches language when the UI language changes', async () => {
    const error = {
      response: {
        status: 409,
        data: { code: 'CHECK_IN_EXISTS', message: 'ignored' },
      },
    }
    await changeUiLanguage('en')
    expect(translateApiError(error)).toContain('check-in already exists')
    await changeUiLanguage('de')
  })

  it('translates a code-less 503 response using its HTTP status', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Unavailable', { status: 503 }),
    )

    try {
      await expect(fetchJsonWithAuth('/api/test', 'Laden fehlgeschlagen')).rejects.toThrow(
        'Der Dienst ist vorübergehend nicht verfügbar.',
      )
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('fetchJsonWithAuth preserves status/data and never leaks raw backend message', async () => {
    const { fetchJsonWithAuth } = await import('./api-error')
    const { vi } = await import('vitest')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ code: 'UNKNOWN_CODE', message: 'Raw SQL constraint detail' }),
        { status: 409 },
      ),
    )

    try {
      await fetchJsonWithAuth('/api/test', 'Aktion fehlgeschlagen')
      expect.unreachable('expected fetchJsonWithAuth to throw')
    } catch (err) {
      expect((err as Error).message).not.toContain('Raw SQL constraint detail')
      expect((err as { status?: number }).status).toBe(409)
      expect((err as { data?: { code?: string } }).data?.code).toBe('UNKNOWN_CODE')
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('migrated delete wrappers (locations, brands) never leak raw backend or English fallback text', async () => {
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
    const { renderHook } = await import('@testing-library/react')
    const { createElement } = await import('react')
    const { vi } = await import('vitest')
    const { useDeleteLocation } = await import('./locations')
    const { useDeleteBrand } = await import('./brands')

    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      createElement(QueryClientProvider, { client }, children)

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(
        JSON.stringify({ code: 'STILL_IN_USE', message: 'Cannot delete: still referenced' }),
        { status: 409 },
      ),
    )

    try {
      const { result: locResult } = renderHook(() => useDeleteLocation(), { wrapper })
      await expect(locResult.current.mutateAsync('loc-1')).rejects.toThrow(
        'Lagerort konnte nicht gelöscht werden',
      )

      const { result: brandResult } = renderHook(() => useDeleteBrand(), { wrapper })
      await expect(brandResult.current.mutateAsync(1)).rejects.toThrow(
        'Marke konnte nicht gelöscht werden',
      )
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('AUT-4413: WHEN a preparation order cannot be completed THEN DE and EN text name the lines concerned', async () => {
    const refusal = (code: string) => ({ response: { status: 409, data: { code, lines: 'Bremsen, Politur' } } })
    expect(getErrorMessage(refusal('WORKSHOP_STOCK_PREP_LABOR_RATE_MISSING'))).toContain('Interner Kostensatz fehlt: Bremsen, Politur.')
    expect(getErrorMessage(refusal('WORKSHOP_STOCK_PREP_PART_COST_MISSING'))).toContain('Einkaufskosten fehlen für verbrauchte Teile: Bremsen, Politur.')
    await changeUiLanguage('en')
    expect(getErrorMessage(refusal('WORKSHOP_STOCK_PREP_LABOR_RATE_MISSING'))).toContain('Internal cost rate missing: Bremsen, Politur.')
    expect(getErrorMessage(refusal('WORKSHOP_STOCK_PREP_PART_COST_MISSING'))).toContain('Purchase cost missing for used parts: Bremsen, Politur.')
    await changeUiLanguage('de')
  })
})
