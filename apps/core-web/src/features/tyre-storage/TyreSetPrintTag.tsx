import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { TyreSet } from '@/api/tyre-storage'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { formatIsoDateOnly, formatNumber } from '@/lib/format'
import { POSITIONS } from '@/features/tyre-report/tyre-measurement-payload'
import { WHEEL_ORDER } from '@/features/tyre-report/tyre-wheel-layout'
import { TyreLabelQr } from '@/features/tyre-qr/TyreLabelQr'
import { axleSpecLine } from './tyre-axle-spec'

// Chromium does not know the page size keyword "A6", so the size is in millimetres.
// The tag is a direct child of <body>: hiding its siblings removes the app shell and its offset.
const PRINT_STYLES = `
  @page { size: 105mm 148mm; margin: 0; }
  @media print {
    html, body { margin: 0; padding: 0; min-height: 0; background: white; }
    body > *:not(.tyre-set-print-tag) { display: none !important; }
    .tyre-set-print-tag { display: block !important; width: 105mm; }
    .tyre-set-print-label {
      display: flex;
      flex-direction: column;
      width: 105mm;
      height: 148mm;
      padding: 6mm;
      box-sizing: border-box;
      overflow: hidden;
      background: white;
      color: black;
      break-after: page;
    }
    .tyre-set-print-label:last-child { break-after: auto; }
    .tyre-set-print-label > * { flex-shrink: 0; }
    .tyre-set-print-label p { line-height: 1.2; overflow-wrap: anywhere; }
    .tyre-set-print-label .print-clamp {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      overflow: hidden;
    }
    .tyre-set-print-label svg { width: 30mm; height: 30mm; }
  }
  .tyre-set-print-tag { display: none; }
`

function distinctDotCodes(measurement: TyreSet['latestMeasurement']): string[] {
  const dots = new Set<string>()
  for (const wheel of measurement?.wheels ?? []) {
    const dot = wheel.dot?.trim()
    if (dot) dots.add(dot)
  }
  return [...dots]
}

function worstTreadMm(measurement: TyreSet['latestMeasurement']): number | null {
  const values = (measurement?.wheels ?? []).map((wheel) => wheel.evaluation.minimumTreadMm)
  return values.length > 0 ? Math.min(...values) : null
}

function printTagConditionKey(
  status: 'GOOD' | 'RECOMMENDED' | 'URGENT',
):
  | 'tyreStorage.printTag.condition.GOOD'
  | 'tyreStorage.printTag.condition.RECOMMENDED'
  | 'tyreStorage.printTag.condition.URGENT' {
  switch (status) {
    case 'GOOD':
      return 'tyreStorage.printTag.condition.GOOD'
    case 'RECOMMENDED':
      return 'tyreStorage.printTag.condition.RECOMMENDED'
    case 'URGENT':
      return 'tyreStorage.printTag.condition.URGENT'
  }
}

type LabelPosition = NonNullable<TyreSet['latestMeasurement']>['wheels'][number]['position']

/** The measured positions when they cover the set, else the four axle positions of a 4-wheel set. */
function labelPositions(count: number, measurement: TyreSet['latestMeasurement']): readonly LabelPosition[] {
  const measured = new Set(measurement?.wheels.map((wheel) => wheel.position))
  if (measured.size === count) return WHEEL_ORDER.filter((position) => measured.has(position))
  return count === POSITIONS.length ? POSITIONS : []
}

/** Label slot per wheel: its position where known, otherwise a plain i/N counter. */
function wheelSlots(count: number, measurement: TyreSet['latestMeasurement']) {
  const positions = labelPositions(count, measurement)
  return Array.from({ length: Math.max(1, count) }, (_, index) => ({
    key: `wheel-${index}`,
    position: positions[index] ?? null,
    index: index + 1,
  }))
}

type TyreSetPrintTagProps = {
  tyreSet: TyreSet
  siteName?: string | null
  /** Tenant flag `tyreQrScanEnabled`: QR and 8-character code appear only when on. */
  qrEnabled?: boolean
}

/** One A6 storage label per wheel (`tyreCount`), rendered only for print; rows without data are omitted. */
export function TyreSetPrintTag({ tyreSet, siteName, qrEnabled = false }: TyreSetPrintTagProps) {
  const { t } = useTranslation('inventory')
  const measurement = tyreSet.latestMeasurement
  const dots = distinctDotCodes(measurement)
  const tread = worstTreadMm(measurement)
  const condition = measurement?.worstStatus ?? null
  const showsStorage = tyreSet.status === 'IN_STORAGE'

  const slots = wheelSlots(tyreSet.tyreCount, measurement)
  const spec = axleSpecLine(tyreSet, t) ?? ([tyreSet.brand, tyreSet.dimension].filter(Boolean).join(' ') || null)

  return createPortal(
    <div className="tyre-set-print-tag">
      <style>{PRINT_STYLES}</style>
      {slots.map((slot) => (
        <div key={slot.key} className="tyre-set-print-label">
          {siteName ? <p className="print-clamp text-sm">{siteName}</p> : null}
          <p className="font-mono text-lg font-bold">{t('tyreStorage.printTag.number', { value: tyreSet.number })}</p>
          <p className="text-2xl font-bold" data-testid="tyre-label-wheel">
            {slot.position
              ? t(`tyreStorage.printTag.position.${slot.position}`)
              : t('tyreStorage.printTag.wheel', {
                  index: slot.index,
                  total: slots.length,
                })}
          </p>
          {spec ? <p className="text-lg font-semibold">{spec}</p> : null}
          {tyreSet.customerName ? <p className="print-clamp text-lg font-semibold">{tyreSet.customerName}</p> : null}
          {tyreSet.vehiclePlate ? <p>{tyreSet.vehiclePlate}</p> : null}
          <p className="print-clamp font-medium">{tyreSet.label}</p>
          <p className="text-xl font-semibold">{formatStatusLabel(tyreSet.season)}</p>
          {showsStorage && tyreSet.locationCode ? (
            <p className="text-2xl font-bold">{t('tyreStorage.printTag.rack', { value: tyreSet.locationCode })}</p>
          ) : null}
          {showsStorage && tyreSet.binLabel ? (
            <p className="text-2xl font-bold">{t('tyreStorage.detail.bin', { value: tyreSet.binLabel })}</p>
          ) : null}
          {dots.length > 0 ? <p>{t('tyreStorage.printTag.dot', { value: dots.join(' · ') })}</p> : null}
          {tread != null ? (
            <p>
              {t('tyreStorage.printTag.tread', { value: formatNumber(tread) })}
              {condition ? ` · ${t(printTagConditionKey(condition))}` : ''}
            </p>
          ) : null}
          {showsStorage && tyreSet.storedSince ? (
            <p>
              {t('tyreStorage.printTag.storedSince', {
                value: formatIsoDateOnly(tyreSet.storedSince),
              })}
            </p>
          ) : null}
          <TyreLabelQr tyreSetId={tyreSet.id} enabled={qrEnabled} />
        </div>
      ))}
    </div>,
    document.body,
  )
}
