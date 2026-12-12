import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { changeUiLanguage, ensureNamespaceLoaded, i18n, initI18n } from '@/lib/i18n'

describe('i18n foundation', () => {
  it('loads German common resources by default in tests', () => {
    expect(i18n.t('common:shell.loading')).toBe('Laden…')
  })

  it('uses distinct Zod email messages per active locale', async () => {
    const schema = z.string().email()

    await changeUiLanguage('de')
    const german = schema.safeParse('not-an-email')
    expect(german.success).toBe(false)
    const germanMessage = german.error?.issues[0]?.message ?? ''

    await changeUiLanguage('en')
    const english = schema.safeParse('not-an-email')
    expect(english.success).toBe(false)
    const englishMessage = english.error?.issues[0]?.message ?? ''

    expect(germanMessage).not.toBe(englishMessage)
    expect(englishMessage.toLowerCase()).toContain('email')
  })

  it('exposes glossary entries in both languages', async () => {
    await changeUiLanguage('de')
    expect(i18n.t('glossary:workshopTaskLine.laborSubtotal.term')).toBe('Arbeitssumme')
    await changeUiLanguage('en')
    expect(i18n.t('glossary:workshopTaskLine.laborSubtotal.term')).toBe('Labor subtotal')
    await changeUiLanguage('de')
  })
  it('resolves API-layer fallback keys from the preloaded common namespace without lazy loading', () => {
    expect(i18n.t('common:apiErrors.workshop.mechanic.loadQueueFailed')).toBe('Warteschlange konnte nicht geladen werden')
    expect(i18n.t('common:apiErrors.vehicleStock.shorteningFailed')).toBe('Gewährleistungsverkürzung konnte nicht gespeichert werden')
    expect(i18n.t('common:apiErrors.dataImport.applyFailed')).toBe('Import konnte nicht angewendet werden')
  })

  it('records loaded namespaces on documentElement.dataset.i18nLoaded', async () => {
    await initI18n({ language: 'de' })
    await ensureNamespaceLoaded('inventory')
    const loaded = (document.documentElement.dataset.i18nLoaded ?? '').split(',')
    expect(loaded).toContain('de:common')
    expect(loaded).toContain('de:inventory')
  })
})
