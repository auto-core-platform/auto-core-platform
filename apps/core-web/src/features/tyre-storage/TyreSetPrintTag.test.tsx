import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { cleanup, render, within } from '@testing-library/react'
import { readBarcodes, setZXingModuleOverrides } from 'zxing-wasm/reader'
import { afterEach, describe, expect, it } from 'vitest'
import type { TyreSet } from '@/api/tyre-storage'
import { measurement } from '@/features/tyre-report/tyre-report.test-fixtures'
import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { TyreSetPrintTag } from './TyreSetPrintTag'

registerGermanUiForTests()

const SCALE = 8

/** Rasterises the rendered SVG modules and decodes them like a camera would. */
async function decodeRenderedQr(svg: Element): Promise<string | undefined> {
  const size = Number(svg.getAttribute('viewBox')?.split(' ')[2])
  const width = size * SCALE
  const rgba = new Uint8ClampedArray(width * width * 4).fill(255)
  const path = svg.querySelector('path')?.getAttribute('d') ?? ''
  for (const [, x, y] of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    for (let dy = 0; dy < SCALE; dy += 1) {
      for (let dx = 0; dx < SCALE; dx += 1) {
        const at = ((Number(y) * SCALE + dy) * width + Number(x) * SCALE + dx) * 4
        rgba.set([0, 0, 0, 255], at)
      }
    }
  }
  const wasmPath = createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm')
  setZXingModuleOverrides({ wasmBinary: readFileSync(wasmPath).buffer as ArrayBuffer })
  const [result] = await readBarcodes(
    { data: rgba, width, height: width, colorSpace: 'srgb' } as ImageData,
    { formats: ['QRCode'] },
  )
  return result?.text
}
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
  render(<TyreSetPrintTag tyreSet={tyreSet} siteName={siteName} />)
  const tag = document.querySelector('.tyre-set-print-label')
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
    render(<TyreSetPrintTag tyreSet={baseSet} />)
    const tag = document.querySelector('.tyre-set-print-label') as HTMLElement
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

  it('declares a 105 x 148 mm page without browser margins for print', () => {
    render(<TyreSetPrintTag tyreSet={baseSet} />)
    const style = document.querySelector('.tyre-set-print-tag style')

    expect(style?.textContent).toContain('@page { size: 105mm 148mm; margin: 0; }')
  })

  it('renders the tag directly under body so the app shell cannot shift it', () => {
    const { container } = render(<TyreSetPrintTag tyreSet={baseSet} />)

    expect(container).toBeEmptyDOMElement()
    expect(document.querySelector('.tyre-set-print-tag')?.parentElement).toBe(document.body)
  })
})
describe('TyreSetPrintTag per wheel (AUT-2109)', () => {
  function labels(tyreSet: TyreSet) {
    render(<TyreSetPrintTag tyreSet={tyreSet} qrEnabled />)
    return [...document.querySelectorAll<HTMLElement>('.tyre-set-print-label')]
  }

  it('prints four labels with VL/VR/HL/HR, dimension, set number and rack on each', () => {
    const all = labels({ ...baseSet, dimension: '245/45 R18' })

    expect(all).toHaveLength(4)
    expect(all.map((label) => within(label).getByTestId('tyre-label-wheel').textContent)).toEqual(['VL', 'VR', 'HL', 'HR'])
    for (const label of all) {
      expect(within(label).getByText('245/45 R18')).toBeInTheDocument()
      expect(within(label).getByText('Nr.: TS-000042')).toBeInTheDocument()
      expect(within(label).getByText('Regal: RACK-A')).toBeInTheDocument()
      expect(within(label).getByTestId('tyre-label-code')).toBeInTheDocument()
    }
  })

  it('prints English positions FL/FR/RL/RR', async () => {
    await changeUiLanguage('en')
    const all = labels(baseSet)

    expect(all.map((label) => within(label).getByTestId('tyre-label-wheel').textContent)).toEqual(['FL', 'FR', 'RL', 'RR'])
  })

  it('prints one numbered label per wheel for a set that is not four wheels', () => {
    const all = labels({ ...baseSet, tyreCount: 2 })

    expect(all.map((label) => within(label).getByTestId('tyre-label-wheel').textContent)).toEqual(['Rad 1/2', 'Rad 2/2'])
  })

  it.each([
    [['RL', 'RR'], ['HL', 'HR']],
    [['FL', 'FR', 'RL', 'RR', 'SPARE'], ['VL', 'VR', 'HL', 'HR', 'Reserve']],
  ] as const)('prints one label per measured wheel %s', (positions, printed) => {
    const wheels = positions.map((position) => ({ ...goodMeasurement.wheels[0], position }))
    const all = labels({ ...baseSet, tyreCount: positions.length, latestMeasurement: { ...goodMeasurement, wheels } })

    expect(all.map((label) => within(label).getByTestId('tyre-label-wheel').textContent)).toEqual(printed)
  })

  it('omits the dimension row without a dimension and still prints one label for a zero count', () => {
    const all = labels({ ...baseSet, dimension: null, tyreCount: 0 })

    expect(all).toHaveLength(1)
    expect(within(all[0]).queryByText(/R\d\d/)).not.toBeInTheDocument()
  })
})

describe('TyreSetPrintTag QR (AUT-1136)', () => {
  const SET_ID = '3f2a9c1e-5b7d-4e86-9a10-c2d4e6f80a1b'

  function renderQrTag(qrEnabled: boolean) {
    render(<TyreSetPrintTag tyreSet={{ ...baseSet, id: SET_ID }} qrEnabled={qrEnabled} />)
    return document.body
  }

  it('prints a QR that decodes to the set URL and the 8-character code', async () => {
    const container = renderQrTag(true)

    const svg = container.querySelector('svg[data-qr-value]')
    if (!svg) throw new Error('QR not rendered')
    const decoded = await decodeRenderedQr(svg)
    expect(decoded).toBe(`${window.location.origin}/workshop/tyre-storage/${SET_ID}`)
    expect(within(container).getAllByTestId('tyre-label-code')[0]).toHaveTextContent('3F2A9C1E')
  })

  it('shows neither QR nor code with the flag off', () => {
    const container = renderQrTag(false)

    expect(container.querySelector('svg')).toBeNull()
    expect(within(container).queryByTestId('tyre-label-code')).not.toBeInTheDocument()
  })
})
