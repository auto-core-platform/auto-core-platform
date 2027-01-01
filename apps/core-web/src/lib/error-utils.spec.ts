// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { beforeAll, describe, expect, it } from 'vitest'
import { initI18n } from '@/lib/i18n'
import {
  getErrorBody,
  getErrorCode,
  getErrorMessage,
  getErrorMessageFromResponse,
  getPermissionAwareErrorMessage,
} from './error-utils'

describe('getErrorMessage', () => {
  beforeAll(async () => {
    await initI18n({ language: 'de' })
  })

  it('uses HTTP status fallback codes when the body has no wire code', () => {
    const message = getErrorMessage(
      {
        response: {
          status: 400,
          data: {
            message: 'inspected_on must be a valid date',
            eventId: 'evt_12345',
          },
        },
      },
      'fallback',
    )

    expect(message).toBe(
      'Die Anfrage konnte nicht verarbeitet werden. (Error ID: evt_12345)',
    )
    expect(message).not.toContain('inspected_on')
  })

  it('uses HTTP_500 copy for 5xx responses without a domain code', () => {
    const message = getErrorMessage(
      {
        status: 500,
        data: {
          message: 'Internal server error',
          requestId: 'req-1',
          eventId: 'evt-1',
        },
      },
      'fallback',
    )

    expect(message).toBe(
      'Ein unerwarteter Fehler ist aufgetreten. Bitte versuchen Sie es erneut. (ref: req-1)',
    )
  })

  it('maps the active-order conflict code to translated copy', () => {
    const message = getErrorMessage(
      {
        status: 409,
        data: {
          message: 'Vehicle already has active order WO-2026-0007',
          code: 'VEHICLE_HAS_ACTIVE_ORDER',
          orderId: 'wo-live',
          orderNumber: 'WO-2026-0007',
        },
      },
      'fallback',
    )

    expect(message).toBe(
      'Für dieses Fahrzeug besteht bereits ein offener Werkstattauftrag (WO-2026-0007).',
    )
  })

  it('translates known wire codes instead of backend message text', () => {
    const message = getErrorMessage(
      {
        status: 422,
        data: {
          message: 'Seller identity is incomplete.',
          code: 'SELLER_IDENTITY_INCOMPLETE',
        },
      },
      'fallback',
    )

    expect(message).toBe(
      'Die Angaben zum Betrieb sind für den Versand unvollständig. Bitte ergänzen Sie sie.',
    )
  })

  it('reads the code and body from an API error', () => {
    const error = {
      status: 409,
      data: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'wo-live' },
    }

    expect(getErrorCode(error)).toBe('VEHICLE_HAS_ACTIVE_ORDER')
    expect(getErrorBody(error)).toEqual({ code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'wo-live' })
    expect(getErrorCode(new Error('plain'))).toBeUndefined()
  })

  it('returns fallback message when error is not object-like', () => {
    expect(getErrorMessage(null, 'fallback')).toBe('fallback')
    expect(getErrorMessage(undefined, 'fallback')).toBe('fallback')
    expect(getErrorMessage('string error', 'fallback')).toBe('fallback')
  })

  it('shows German copy for vehicle photo upload size errors', () => {
    const message = getErrorMessage(
      {
        response: {
          status: 413,
          data: {
            code: 'VEHICLE_PHOTO_TOO_LARGE',
            message: 'Vehicle photo exceeds the 10 MiB upload limit.',
          },
        },
      },
      'fallback',
    )

    expect(message).toBe(
      'Das Fahrzeugfoto ist größer als 20 MB.',
    )
  })

  it('uses HTTP_413 fallback when a 413 response has no domain code', () => {
    const message = getErrorMessage(
      {
        response: {
          status: 413,
          data: { message: 'Payload Too Large' },
        },
      },
      'fallback',
    )

    expect(message).toBe('Die Anfrage ist zu groß.')
  })

  it('prefers the caller fallback over generic copy when the wire code has no translation', () => {
    const message = getErrorMessage(
      {
        response: {
          status: 409,
          data: { code: 'NOT_IN_THE_CATALOG', message: 'internal copy' },
        },
      },
      'Import fehlgeschlagen',
    )

    expect(message).toBe('Import fehlgeschlagen')
  })

  it('uses the HTTP status when the wire code is unknown and no fallback is given', () => {
    const message = getErrorMessage({
      response: {
        status: 409,
        data: { code: 'NOT_IN_THE_CATALOG', message: 'Raw backend secret' },
      },
    })

    expect(message).toBe('Die Anfrage steht im Konflikt mit dem aktuellen Stand.')
  })

  it('falls back to errors:generic.unexpected for plain Error without code, status, or fallback', () => {
    const message = getErrorMessage(new Error('Raw internal message'))

    expect(message).toBe('Ein unerwarteter Fehler ist aufgetreten.')
    expect(message).not.toContain('Raw internal message')
  })

  it('re-resolves wire codes from errors thrown by throwHttpError', async () => {
    const { throwHttpError } = await import('./error-utils')
    const response = new Response(
      JSON.stringify({
        code: 'FISCAL_PERIOD_LOCKED',
        message: 'Fiscal period is locked for the selected date.',
        lockDay: '2026-11-30',
      }),
      { status: 422 },
    )

    let thrown: unknown
    try {
      await throwHttpError(response, 'fallback')
    } catch (error) {
      thrown = error
    }

    expect(getErrorMessage(thrown, 'fallback')).toBe('Fiskalperiode ist gesperrt (Sperrdatum 30.11.2026).')
  })

  it.each([
    ['HR_WORK_SCHEDULE_VERSION_CONFLICT', 'Eine Arbeitszeitversion ab 01.01.2062 steht im Weg. Wählen Sie ein späteres Datum oder löschen Sie diese Version.'],
    ['HR_WORK_SCHEDULE_VERSION_STARTED', 'Diese Arbeitszeitversion gilt seit 01.01.2062 und kann nicht gelöscht oder verschoben werden.'],
  ])('shows the blocking version date of %s in the local date format', async (code, expected) => {
    const { throwHttpError } = await import('./error-utils')
    const response = new Response(
      JSON.stringify({ code, message: 'raw', conflictingEffectiveFrom: '2062-01-01' }),
      { status: 409 },
    )

    let thrown: unknown
    try {
      await throwHttpError(response, 'fallback')
    } catch (error) {
      thrown = error
    }

    expect(getErrorMessage(thrown, 'fallback')).toBe(expected)
  })

  it('does not leak raw backend message from Response and maps known code', async () => {
    const responseWithKnownCode = new Response(
      JSON.stringify({
        code: 'SELLER_IDENTITY_INCOMPLETE',
        message: 'Raw backend seller message',
      }),
      { status: 422 },
    )
    const msg = await getErrorMessageFromResponse(responseWithKnownCode, 'fallback')
    expect(msg).toBe('Die Angaben zum Betrieb sind für den Versand unvollständig. Bitte ergänzen Sie sie.')
    expect(msg).not.toContain('Raw backend')
  })

  it('does not leak raw backend message from Response when code is unknown', async () => {
    const responseWithUnknownCode = new Response(
      JSON.stringify({
        code: 'UNKNOWN_OR_INTERNAL',
        message: 'Raw unlocalized server text',
      }),
      { status: 400 },
    )
    const msg = await getErrorMessageFromResponse(responseWithUnknownCode, 'Standardfehler')
    expect(msg).toBe('Standardfehler')
    expect(msg).not.toContain('Raw unlocalized')
  })
})


describe('error fallback literal guard', () => {
  it('ensures no direct call site in core-web/src passes a string literal fallback (wrapper indirection not covered)', () => {
    const srcRoot = path.resolve(__dirname, '..')

    function isSourceFile(filePath: string): boolean {
      if (filePath.endsWith('.d.ts')) return false
      if (filePath.endsWith('.test.ts') || filePath.endsWith('.test.tsx')) return false
      if (filePath.endsWith('.spec.ts') || filePath.endsWith('.spec.tsx')) return false
      if (filePath.includes('test-copy.ts')) return false
      if (filePath.includes(`${path.sep}test${path.sep}`) || filePath.includes('/test/')) return false
      return filePath.endsWith('.ts') || filePath.endsWith('.tsx')
    }

    function walk(dir: string): string[] {
      let results: string[] = []
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          results = results.concat(walk(fullPath))
        } else if (isSourceFile(fullPath)) {
          results.push(fullPath)
        }
      }
      return results
    }

    const files = walk(srcRoot)
    const violations: Array<{ file: string; line: number; text: string }> = []

    function checkLiteral(node: ts.Node, sf: ts.SourceFile, relPath: string) {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart())
        violations.push({ file: relPath, line: line + 1, text: node.getText(sf) })
      } else if (ts.isBinaryExpression(node)) {
        checkLiteral(node.left, sf, relPath)
        checkLiteral(node.right, sf, relPath)
      }
    }

    const checkedFunctions = new Set([
      'getErrorMessage',
      'throwImportResponseError',
      'throwHttpError',
      'createHttpError',
    ])

    // Exempted from the AUT-836 migration; tracked in AUT-836 for a follow-up audit
    const UNMIGRATED_THROW_HTTP_ERROR_FILES = new Set([
      'api/api-keys.ts',
      'api/document-branding.ts',
      'api/tyre-storage.ts',
      'components/workshop/MechanicFindingAdvisorPanel.tsx',
    ])

    for (const filePath of files) {
      const src = fs.readFileSync(filePath, 'utf8')
      if (
        !src.includes('getErrorMessage') &&
        !src.includes('throwImportResponseError') &&
        !src.includes('throwHttpError') &&
        !src.includes('createHttpError')
      ) {
        continue
      }

      const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true)
      const relPath = path.relative(srcRoot, filePath).replace(/\\/g, '/')

      function visit(node: ts.Node) {
        if (ts.isCallExpression(node)) {
          const expr = node.expression
          let name = ''
          if (ts.isIdentifier(expr)) name = expr.text
          else if (ts.isPropertyAccessExpression(expr)) name = expr.name.text
          const exempt = name === 'throwHttpError' && UNMIGRATED_THROW_HTTP_ERROR_FILES.has(relPath)
          if (!exempt && checkedFunctions.has(name)) {
            const fallbackArgIndex = name === 'createHttpError' ? 0 : 1
            const fallbackArg = node.arguments[fallbackArgIndex]
            if (fallbackArg) {
              checkLiteral(fallbackArg, sf, relPath)
            }
          }
        }
        ts.forEachChild(node, visit)
      }

      visit(sf)
    }

    expect(violations).toEqual([])
  })
})

describe('getPermissionAwareErrorMessage', () => {
  beforeAll(async () => {
    await initI18n({ language: 'de' })
  })

  // Regression: the board and planner toasts must keep their own wording for a 422, and only a 403 gets the permission copy.
  it.each([
    [403, 'Sie haben keine Berechtigung für diese Aktion.'],
    [422, 'own wording'],
    [500, 'own wording'],
  ])('answers a %i with the expected text', (status, expected) => {
    expect(getPermissionAwareErrorMessage({ status }, 'own wording')).toBe(expected)
  })

  it('keeps the caller text for an error without a status', () => {
    expect(getPermissionAwareErrorMessage(new Error('Network down'), 'own wording')).toBe('own wording')
  })

  it('getLockAwareErrorMessage appends the caller hint only for a closed booking day (AUT-2878, AUT-4900)', async () => {
    const { getLockAwareErrorMessage } = await import('./error-utils')
    const { i18n, changeUiLanguage } = await import('@/lib/i18n')
    const locked = { response: { status: 422, data: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' } } }
    expect(getLockAwareErrorMessage(locked, 'fallback', 'Hinweis.')).toBe(
      'Fiskalperiode ist gesperrt (Sperrdatum 30.11.2026). Hinweis.',
    )
    expect(getLockAwareErrorMessage(locked, 'fallback', 'Hinweis.', () => 'Custom base.')).toBe(
      'Custom base. Hinweis.',
    )
    const inClosing = { response: { status: 422, data: { code: 'FISCAL_PERIOD_IN_CLOSING', lockDay: '2026-12-31' } } }
    expect(getLockAwareErrorMessage(inClosing, 'fallback', 'Hinweis.')).toBe(
      'Der Monat ist im Abschluss (bis 31.12.2026). Bitte ein späteres Datum wählen oder an die Buchhaltung wenden. Hinweis.',
    )
    const other = { response: { status: 409, data: { code: 'PURCHASE_INVOICE_NOT_CANCELLABLE' } } }
    expect(getLockAwareErrorMessage(other, 'fallback', 'Hinweis.')).toBe(
      'Nur gebuchte, nicht bezahlte Rechnungen lassen sich stornieren.',
    )

    // Verify both DE and EN purchase-bill hints render cleanly with the lock date.
    expect(
      getLockAwareErrorMessage(locked, 'fallback', i18n.t('purchaseBills.form.toast.periodLockedHint', { ns: 'finance' })),
    ).toBe('Fiskalperiode ist gesperrt (Sperrdatum 30.11.2026). Buchungsdatum im offenen Monat wählen.')
    expect(
      getLockAwareErrorMessage(locked, 'fallback', i18n.t('purchaseBills.cancel.periodLockedHint', { ns: 'finance' })),
    ).toBe('Fiskalperiode ist gesperrt (Sperrdatum 30.11.2026). Stattdessen Gegenbuchung im offenen Monat erstellen.')

    await changeUiLanguage('en')
    try {
      expect(
        getLockAwareErrorMessage(locked, 'fallback', i18n.t('purchaseBills.form.toast.periodLockedHint', { ns: 'finance' })),
      ).toBe('Fiscal period locked (lock date 30/11/2026). Use a posting date in the open month.')
      expect(
        getLockAwareErrorMessage(locked, 'fallback', i18n.t('purchaseBills.cancel.periodLockedHint', { ns: 'finance' })),
      ).toBe('Fiscal period locked (lock date 30/11/2026). Create a counter-entry in the open month instead.')
    } finally {
      await changeUiLanguage('de')
    }
  })
})
