import { cleanup, render, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { TyreSet } from '@/api/tyre-storage'
import { measurement } from '@/features/tyre-report/tyre-report.test-fixtures'
import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { TyreSetPrintTag } from './TyreSetPrintTag'

registerGermanUiForTests()
afterEach(cleanup)

const baseSet: TyreSet = {
  id: 'set-1',
  number: 'TS-000042',
  customerId: 'customer-1',
  vehicleId: 'vehicle-1',
  siteId: 'site-1',
  locationId: 'rack-1',
  locationCode: 'RACK-A',
  label: 'Winterräder W-1130QA',
  season: 'WINTER',
  tyreCount: 4,
  rimType: 'NONE',
  status: 'IN_STORAGE',
  dotCodes: [],
  events: [],
  binLabel: 'B-4',
  storedSince: '2026-01-10',
  customerName: 'Max Muster',
  vehiclePlate: 'W-1130QA',
}

const goodMeasurement: NonNullable<TyreSet['latestMeasurement']> = {
  ...measurement,
  worstStatus: 'GOOD',
  wheels: measurement.wheels.map((wheel, index) => ({
    ...wheel,
    dot: index < 2 ? '1220' : '3521',
    evaluation: {
      ...wheel.evaluation,
      status: 'GOOD',
      minimumTreadMm: index === 3 ? 5.5 : 6,
    },
  })),
}

function renderTag(tyreSet: TyreSet, siteName?: string) {
  const { container } = render(<TyreSetPrintTag tyreSet={tyreSet} siteName={siteName} />)
  const tag = container.querySelector('.tyre-set-print-tag')
  if (!(tag instanceof HTMLElement)) throw new Error('print tag not rendered')
  return within(tag)
}

describe('TyreSetPrintTag (AUT-1121)', () => {
  it('shows the full German label: season, rack, bin, DOTs, worst tread with condition, stored-since and site', () => {
    const tag = renderTag({ ...baseSet, latestMeasurement: goodMeasurement }, 'Filiale Wien')

    expect(tag.getByText('Filiale Wien')).toBeInTheDocument()
    expect(tag.getByText('Max Muster')).toBeInTheDocument()
    expect(tag.getByText('W-1130QA')).toBeInTheDocument()
    expect(tag.getByText('Winterräder W-1130QA')).toBeInTheDocument()
    expect(tag.getByText('Winter')).toBeInTheDocument()
    expect(tag.getByText('Regal: RACK-A')).toBeInTheDocument()
    expect(tag.getByText('Lagerplatz: B-4')).toBeInTheDocument()
    expect(tag.getByText('DOT: 1220 · 3521')).toBeInTheDocument()
    expect(tag.getByText('Profil: 5,5 mm · Gut')).toBeInTheDocument()
    expect(tag.getByText('Eingelagert am: 10.01.2026')).toBeInTheDocument()
  })

  it('prints the set number as text next to the label and adds no second QR code', () => {
    const { container } = render(<TyreSetPrintTag tyreSet={baseSet} />)
    const tag = container.querySelector('.tyre-set-print-tag') as HTMLElement
    expect(within(tag).getByText('Nr.: TS-000042')).toBeInTheDocument()
    expect(tag.querySelector('svg, canvas, img')).toBeNull()
  })

  it.each([
    ['WINTER', 'Winter'],
    ['SUMMER', 'Summer'],
    ['ALL_SEASON', 'All-season'],
  ] as const)('prints the English season label %s as %s, never the enum', async (season, label) => {
    await changeUiLanguage('en')
    const tag = renderTag({ ...baseSet, season })

    expect(tag.getByText(label)).toBeInTheDocument()
    expect(tag.queryByText(season)).not.toBeInTheDocument()
  })

  it('omits the DOT and tread rows without a measurement', () => {
    const tag = renderTag(baseSet)

    expect(tag.getByText('Winter')).toBeInTheDocument()
    expect(tag.queryByText(/^DOT:/)).not.toBeInTheDocument()
    expect(tag.queryByText(/^Profil:/)).not.toBeInTheDocument()
  })

  it('omits rows without data instead of printing placeholders', () => {
    const tag = renderTag({
      ...baseSet,
      locationCode: null,
      binLabel: null,
      storedSince: null,
      customerName: undefined,
      vehiclePlate: null,
    })

    expect(tag.queryByText(/^Regal:/)).not.toBeInTheDocument()
    expect(tag.queryByText(/^Lagerplatz:/)).not.toBeInTheDocument()
    expect(tag.queryByText(/^Eingelagert am:/)).not.toBeInTheDocument()
    expect(tag.queryByText('Filiale Wien')).not.toBeInTheDocument()
  })

  it('prints the tread without a condition when the measurement has no traffic light', () => {
    const tag = renderTag({
      ...baseSet,
      latestMeasurement: { ...goodMeasurement, worstStatus: null },
    })

    expect(tag.getByText('Profil: 5,5 mm')).toBeInTheDocument()
    expect(tag.queryByText(/Profil: .*·/)).not.toBeInTheDocument()
  })

  it('omits the storage rows for a checked-out set that keeps its bin label', () => {
    const tag = renderTag({ ...baseSet, status: 'ON_VEHICLE' })

    expect(tag.queryByText(/^Regal:/)).not.toBeInTheDocument()
    expect(tag.queryByText(/^Lagerplatz:/)).not.toBeInTheDocument()
    expect(tag.queryByText(/^Eingelagert am:/)).not.toBeInTheDocument()
  })

  it('declares an A6 page without browser margins for print', () => {
    const { container } = render(<TyreSetPrintTag tyreSet={baseSet} />)
    const style = container.querySelector('style')

    expect(style?.textContent).toContain('@page')
    expect(style?.textContent).toContain('size: A6')
    expect(style?.textContent).toContain('margin: 0')
  })
})