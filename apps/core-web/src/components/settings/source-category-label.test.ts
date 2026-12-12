import i18n from 'i18next'
import { describe, expect, it } from 'vitest'

import de from '../../../../../locales/de/settings.json'
import en from '../../../../../locales/en/settings.json'
import { getSourceCategoryLabel } from './source-category-label'

async function tFor(lng: 'de' | 'en') {
  const instance = i18n.createInstance()
  await instance.init({
    lng,
    ns: ['settings'],
    defaultNS: 'settings',
    resources: { de: { settings: de }, en: { settings: en } },
  })
  return instance.getFixedT(lng, 'settings')
}

describe('getSourceCategoryLabel', () => {
  it('translates fixed categories by key in DE and EN', async () => {
    const category = { key: 'manual_line', label: 'Manual invoice lines' }
    expect(getSourceCategoryLabel(category, await tFor('de'))).toBe('Freie Rechnungspositionen')
    expect(getSourceCategoryLabel(category, await tFor('en'))).toBe('Manual invoice lines')
    expect(getSourceCategoryLabel({ key: 'labor', label: 'x' }, await tFor('de'))).toBe(
      'Arbeitswerte / Werkstattleistungen',
    )
    expect(getSourceCategoryLabel({ key: 'vehicle_margin', label: 'x' }, await tFor('de'))).toBe(
      'Differenzbesteuerung Fahrzeuge',
    )
  })

  it('keeps revenue group names unchanged', async () => {
    expect(
      getSourceCategoryLabel({ key: 'revenue_group:2', label: 'Parts / Goods 20%' }, await tFor('de')),
    ).toBe('Parts / Goods 20%')
  })
})
