import { describe, expect, it } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { changeUiLanguage, i18n } from '@/lib/i18n'
import type { TFunction } from 'i18next'
import deCommon from '../../../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../../../locales/en/common.json' with { type: 'json' }
import { DASHBOARD_WIDGET_SOURCE_VEHICLES, getDashboardWidgetSource } from './sources'
import type { DashboardWidget } from './types'
import { resolveDashboardWidgetDisplayName } from './widget-display-name'

registerGermanUiForTests()

type BuiltInTitleKey = keyof typeof deCommon.dashboard.builtInWidgetTitle

function vehiclesWidget(
  name: string,
  displayType: DashboardWidget['displayType'],
  overrides: Partial<DashboardWidget> = {},
): DashboardWidget {
  return {
    id: 'w1',
    name,
    sourceKey: 'vehicles',
    sourceLabel: 'Vehicles',
    href: '/vehicles',
    displayType,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

const tCommon = i18n.getFixedT('de', 'common') as TFunction<'common'>

const legacyEnglishVehicleTitles: Array<{
  storedName: string
  displayType: DashboardWidget['displayType']
  titleKey: BuiltInTitleKey
  expectedDe: string
  expectedEn: string
  metricCalculation?: DashboardWidget['metricCalculation']
  groupByField?: string
}> = [
  { storedName: 'Vehicles List', displayType: 'list', titleKey: 'vehiclesList', expectedDe: 'Zuletzt angelegte Fahrzeuge', expectedEn: 'Recently added vehicles' },
  { storedName: 'Vehicles Total', displayType: 'metric', titleKey: 'metricCount', expectedDe: 'Fahrzeuge gesamt', expectedEn: 'Vehicles total', metricCalculation: 'count' },
  { storedName: 'Vehicles Donut', displayType: 'donut', titleKey: 'donut', expectedDe: 'Fahrzeuge nach Marke', expectedEn: 'Vehicles by Make', groupByField: 'make' },
]

describe('resolveDashboardWidgetDisplayName (AUT-970)', () => {
  it.each(legacyEnglishVehicleTitles)(
    'resolves legacy English title "$storedName" to German',
    ({ storedName, displayType, expectedDe, metricCalculation, groupByField }) => {
      expect(
        resolveDashboardWidgetDisplayName(
          vehiclesWidget(storedName, displayType, { metricCalculation, groupByField }),
          DASHBOARD_WIDGET_SOURCE_VEHICLES,
          tCommon,
        ),
      ).toBe(expectedDe)
    },
  )

  it.each([
    ['Fahrzeuge Liste', 'list', 'Zuletzt angelegte Fahrzeuge'],
    ['Fahrzeuge Gesamt', 'metric', 'Fahrzeuge gesamt'],
    ['Fahrzeuge Donut-Diagramm', 'donut', 'Fahrzeuge nach Marke'],
  ] as const)('maps the old default name "%s" to "%s"', (stored, displayType, expected) => {
    const widget = vehiclesWidget(stored, displayType, { groupByField: 'make', metricCalculation: 'count' })
    expect(resolveDashboardWidgetDisplayName(widget, DASHBOARD_WIDGET_SOURCE_VEHICLES, tCommon)).toBe(expected)
  })

  it('never shows a chart-type suffix in the German or English default titles', () => {
    for (const titles of [deCommon.dashboard.builtInWidgetTitle, enCommon.dashboard.builtInWidgetTitle]) {
      expect(Object.values(titles).join('|')).not.toMatch(/Donut|Diagramm|Liste|List\b/)
    }
  })

  it.each(['Meine Fahrzeuge', 'Fahrzeuge Liste Wien', 'Fahrzeuge Donut-Diagramm 2', 'Gebrauchtwagen nach Marke'])(
    'keeps the user-renamed title "%s" (anti-criterion)',
    (custom) => {
      const widget = vehiclesWidget(custom, 'donut', { groupByField: 'make' })
      expect(resolveDashboardWidgetDisplayName(widget, DASHBOARD_WIDGET_SOURCE_VEHICLES, tCommon)).toBe(custom)
    },
  )

  it.each(['list', 'metric', 'donut'] as const)(
    'keeps a vehicles %s widget named after the bare source ("Fahrzeuge"/"Vehicles")',
    (displayType) => {
      for (const custom of ['Fahrzeuge', 'Vehicles']) {
        const widget = vehiclesWidget(custom, displayType, { groupByField: 'make', metricCalculation: 'count' })
        expect(resolveDashboardWidgetDisplayName(widget, DASHBOARD_WIDGET_SOURCE_VEHICLES, tCommon)).toBe(custom)
      }
    },
  )

  it('keeps a custom bare-source name on a non-list widget of another source', () => {
    const widget = { ...vehiclesWidget('Kunden', 'metric', { metricCalculation: 'count' }), sourceKey: 'customers', sourceLabel: 'Customers' }
    expect(resolveDashboardWidgetDisplayName(widget, getDashboardWidgetSource('customers'), tCommon)).toBe('Kunden')
  })

  it('keeps user-customised widget titles unchanged', () => {
    const custom = 'Meine BMW-Übersicht'
    expect(
      resolveDashboardWidgetDisplayName(vehiclesWidget(custom, 'list'), DASHBOARD_WIDGET_SOURCE_VEHICLES, tCommon),
    ).toBe(custom)
  })

  it.each(legacyEnglishVehicleTitles)(
    'resolves legacy English title "$storedName" to English',
    async ({ storedName, displayType, expectedEn, metricCalculation, groupByField }) => {
      await changeUiLanguage('en')
      const tEn = i18n.getFixedT('en', 'common') as TFunction<'common'>
      expect(
        resolveDashboardWidgetDisplayName(
          vehiclesWidget(storedName, displayType, { metricCalculation, groupByField }),
          DASHBOARD_WIDGET_SOURCE_VEHICLES,
          tEn,
        ),
      ).toBe(expectedEn)
      await changeUiLanguage('de')
    },
  )

  it('resolves stored German list title when the UI locale changes', async () => {
    const deLabel = deCommon.dashboard.sources.vehicles
    const stored = `${deLabel} Liste`
    await changeUiLanguage('en')
    const tEn = i18n.getFixedT('en', 'common') as TFunction<'common'>
    expect(resolveDashboardWidgetDisplayName(vehiclesWidget(stored, 'list', { sourceLabel: deLabel }), DASHBOARD_WIDGET_SOURCE_VEHICLES, tEn)).toBe(
      'Recently added vehicles',
    )
    await changeUiLanguage('de')
  })

  it('resolves stored German metricCount title when the UI locale changes', async () => {
    const deLabel = deCommon.dashboard.sources.vehicles
    const stored = `${deLabel} Gesamt`
    await changeUiLanguage('en')
    const tEn = i18n.getFixedT('en', 'common') as TFunction<'common'>
    expect(
      resolveDashboardWidgetDisplayName(
        vehiclesWidget(stored, 'metric', { sourceLabel: deLabel, metricCalculation: 'count' }),
        DASHBOARD_WIDGET_SOURCE_VEHICLES,
        tEn,
      ),
    ).toBe('Vehicles total')
    await changeUiLanguage('de')
  })

  it('resolves legacy "Vehicles Widget" using the widget display type', () => {
    expect(
      resolveDashboardWidgetDisplayName(vehiclesWidget('Vehicles Widget', 'list'), DASHBOARD_WIDGET_SOURCE_VEHICLES, tCommon),
    ).toBe('Zuletzt angelegte Fahrzeuge')
  })
})
