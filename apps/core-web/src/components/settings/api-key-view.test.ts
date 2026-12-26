import { describe, expect, it } from 'vitest'

import type { TenantApiKey } from '@/api/api-keys'
import { changeUiLanguage, i18n } from '@/lib/i18n'
import { apiKeyCreatorLabel } from './api-key-view'

const key = (createdByEmail: string | null, createdByDeactivated: boolean) =>
  ({ createdByEmail, createdByDeactivated }) as TenantApiKey

describe('apiKeyCreatorLabel (AUT-3522)', () => {
  it('marks a locked creator in German and English', async () => {
    await changeUiLanguage('en')
    await changeUiLanguage('de')
    const locked = key('gone@example.com', true)

    expect(apiKeyCreatorLabel(locked, i18n.getFixedT('de', 'settings'))).toBe('Angelegt von gone@example.com (gesperrt)')
    expect(apiKeyCreatorLabel(locked, i18n.getFixedT('en', 'settings'))).toBe('Created by gone@example.com (locked)')
  })

  it('keeps the plain e-mail for an active creator and names an unknown one', () => {
    const t = i18n.getFixedT('de', 'settings')

    expect(apiKeyCreatorLabel(key('here@example.com', false), t)).toBe('here@example.com')
    expect(apiKeyCreatorLabel(key(null, false), t)).toBe('Unbekannter Ersteller')
  })
})
