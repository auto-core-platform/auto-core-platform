import { useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { parseDecimalInput } from '@/lib/decimal-input'
import { formatNumber } from '@/lib/format'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { cn } from '@/lib/utils'
import { lowestTread, treadWarning, type TreadWarning, type TyreMeasurementValues } from './tyre-axle-model'

type Form = UseFormReturn<TyreMeasurementValues>
type Point = 'treadInnerMm' | 'treadMiddleMm' | 'treadOuterMm'
const SINGLE: Point[] = ['treadMiddleMm']
const THREE: Point[] = ['treadInnerMm', 'treadMiddleMm', 'treadOuterMm']

function isEntered(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function pairMessage(index: number, values: TyreMeasurementValues, missing: string) {
  const wheel = values.wheels[index]
  return isEntered(wheel?.treadInnerMm) === isEntered(wheel?.treadOuterMm) || missing
}

function rangeMessage(value: number, t: TFunction<'workshop'>) {
  if (value < 0) return t('tyreReport.treadMin')
  return value > 20 ? t('tyreReport.treadMax') : true
}

function validateTread(point: Point, index: number, value: unknown, values: TyreMeasurementValues, t: TFunction<'workshop'>) {
  if (value === undefined) {
    const missing = t('tyreReport.treadRequired')
    return point === 'treadMiddleMm' ? missing : pairMessage(index, values, missing)
  }
  return typeof value !== 'number' || Number.isNaN(value) ? t('tyreReport.treadNotNumber') : rangeMessage(value, t)
}

/** Typed text comes in as a string; values set by the form itself (defaults, reset, 3-point carry) are already numbers. */
function readTread(raw: unknown): number | undefined {
  if (typeof raw === 'number') return raw
  if (typeof raw !== 'string' || raw.trim() === '') return undefined
  return parseDecimalInput(raw) ?? Number.NaN
}

function warningText(warning: TreadWarning, t: TFunction<'workshop'>): string {
  if (warning === 'tooHigh') return t('tyreReport.treadHigh')
  if (warning === 'belowLegal') return t('tyreReport.reasons.TREAD_BELOW_LEGAL_MINIMUM', { value: formatNumber(1.6) })
  return t('tyreReport.reasons.AT_WINTER_TREAD_INSUFFICIENT', { value: formatNumber(4) })
}

function TreadPoint({ form, index, point, ariaLabel, label, enterKeyHint, describedBy }: {
  form: Form
  index: number
  point: Point
  ariaLabel: string
  label?: string
  enterKeyHint: 'next' | 'done'
  describedBy?: string
}) {
  const { t } = useTranslation('workshop')
  const path = `wheels.${index}.${point}` as const
  const fieldProblem = form.formState.errors.wheels?.[index]?.[point]
  const errorId = `${path}-error`
  return (
    <div className="min-w-0 space-y-1">
      {label && <Label htmlFor={path} className={cn('text-xs text-muted-foreground', REQUIRED_LABEL_CLASS)}>{label}</Label>}
      <Input id={path} type="text" inputMode="decimal" enterKeyHint={enterKeyHint} autoComplete="off"
        data-tread="" aria-required="true" aria-label={ariaLabel} aria-invalid={Boolean(fieldProblem)}
        aria-describedby={[fieldProblem ? errorId : null, describedBy].filter(Boolean).join(' ') || undefined}
        className="min-h-11"
        {...form.register(path, {
          setValueAs: readTread,
          validate: (value, values) => validateTread(point, index, value, values, t),
        })} />
      {fieldProblem && <p id={errorId} className="text-xs text-destructive sm:text-sm">{fieldProblem.message}</p>}
    </div>
  )
}

type Props = {
  form: Form
  index: number
  positionLabel: string
  enterKeyHint: 'next' | 'done'
  /** Renders the tread hint icon (once per axle section, not per wheel). */
  showHint?: boolean
}

export function TreadInput({ form, index, positionLabel, enterKeyHint, showHint = false }: Props) {
  const { t } = useTranslation('workshop')
  const initial = form.getValues(`wheels.${index}`)
  const [expanded, setExpanded] = useState(() => isEntered(initial.treadInnerMm) || isEntered(initial.treadOuterMm))
  const season = form.watch('season')
  const warning = treadWarning(lowestTread(form.watch([
    `wheels.${index}.treadInnerMm`, `wheels.${index}.treadMiddleMm`, `wheels.${index}.treadOuterMm`,
  ])), season)
  const warningId = `wheels.${index}.tread-warning`
  const treadLabel = t('tyreReport.treadLabel')

  const toggle = () => {
    if (expanded) {
      const wheel = form.getValues(`wheels.${index}`)
      form.setValue(`wheels.${index}.treadMiddleMm`, lowestTread([wheel.treadInnerMm, wheel.treadMiddleMm, wheel.treadOuterMm]) ?? undefined, { shouldDirty: true })
      form.setValue(`wheels.${index}.treadInnerMm`, undefined, { shouldDirty: true })
      form.setValue(`wheels.${index}.treadOuterMm`, undefined, { shouldDirty: true })
      form.clearErrors([`wheels.${index}.treadInnerMm`, `wheels.${index}.treadOuterMm`])
    }
    setExpanded(!expanded)
  }

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex items-start gap-1">
        <Label htmlFor={`wheels.${index}.treadMiddleMm`} className={cn('leading-tight', REQUIRED_LABEL_CLASS)}>{treadLabel}</Label>
        {showHint && <InfoHint label={t('tyreReport.treadHintAria')}>{t('tyreReport.treadHint')}</InfoHint>}
      </div>
      {(expanded ? THREE : SINGLE).map((point) => (
        <TreadPoint key={point} form={form} index={index} point={point} enterKeyHint={enterKeyHint}
          label={expanded ? t(`tyreReport.fields.${point}`) : undefined}
          ariaLabel={`${positionLabel} ${expanded ? t(`tyreReport.fields.${point}`) : treadLabel}`}
          describedBy={warning ? warningId : undefined} />
      ))}
      {warning && (
        <p id={warningId} role="status" data-tread-warning={warning}
          className={cn('text-xs font-medium sm:text-sm', warning === 'tooHigh' ? 'text-warning' : 'text-destructive')}>
          {warningText(warning, t)}
        </p>
      )}
      {/* A view toggle inside the form, not a record action: a plain button keeps it out of the action registry. */}
      <button type="button" className="inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" aria-expanded={expanded} onClick={toggle}>
        {expanded ? t('tyreReport.onePoint') : t('tyreReport.threePoints')}
      </button>
    </div>
  )
}
