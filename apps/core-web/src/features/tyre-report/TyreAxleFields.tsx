import { useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { TreadInput } from './TreadInput'
import { DETAIL_FIELDS, FRONT, REAR, editTargets, type DetailField, type TyreMeasurementValues } from './tyre-axle-model'

type Form = UseFormReturn<TyreMeasurementValues>
type WheelPosition = TyreMeasurementValues['wheels'][number]['position']

const CONSTRUCTIONS = ['RADIAL', 'DIAGONAL'] as const
const MARKINGS = ['NONE', 'M_S', 'ALPINE'] as const

function copyDetails(form: Form, source: number, targets: number[]) {
  for (const target of targets) {
    for (const field of DETAIL_FIELDS) {
      form.setValue(`wheels.${target}.${field}`, form.getValues(`wheels.${source}.${field}`), { shouldDirty: true })
    }
  }
}

/** Rear wheels take the front axle values again (the left front wheel is the axle's reference). */
export function copyFrontDetailsToRear(form: Form) {
  copyDetails(form, FRONT[0], [...REAR])
}

function DetailControl({ form, field, readIndex, writeIndices, ariaPrefix }: {
  form: Form
  field: DetailField
  readIndex: number
  writeIndices: number[]
  ariaPrefix: string
}) {
  const { t } = useTranslation('workshop')
  const id = `wheels.${readIndex}.${field}`
  const value = form.watch(`wheels.${readIndex}.${field}`) ?? ''
  const fieldProblem = writeIndices.map((index) => form.formState.errors.wheels?.[index]?.[field]).find(Boolean)
  const label = t(`tyreReport.fields.${field}`)
  const write = (next: string) => {
    // These controls are not registered, so a server error must be cleared here or it would block the next submit.
    form.clearErrors(writeIndices.map((index) => `wheels.${index}.${field}` as const))
    for (const index of writeIndices) form.setValue(`wheels.${index}.${field}`, next as never, { shouldDirty: true })
  }
  const shared = {
    id, value, 'aria-label': `${ariaPrefix} ${label}`, 'aria-invalid': Boolean(fieldProblem),
    'aria-describedby': fieldProblem ? `${id}-error` : undefined,
  }
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {field === 'construction' || field === 'winterMarking' ? (
        <select {...shared} className={`${mobileNativeSelectClass} min-h-11`} onChange={(event) => write(event.target.value)}>
          {field === 'construction'
            ? CONSTRUCTIONS.map((choice) => <option key={choice} value={choice}>{t(`tyreReport.constructions.${choice}`)}</option>)
            : MARKINGS.map((choice) => <option key={choice} value={choice}>{t(`tyreReport.markings.${choice}`)}</option>)}
        </select>
      ) : (
        <Input {...shared} enterKeyHint="next" autoComplete="off" className="min-h-11"
          maxLength={field === 'dot' ? 80 : 100} onChange={(event) => write(event.target.value)} />
      )}
      {fieldProblem && <p id={`${id}-error`} className="text-sm text-destructive">{fieldProblem.message}</p>}
    </div>
  )
}

function DetailGroup({ form, readIndex, writeIndices, ariaPrefix, title }: {
  form: Form
  readIndex: number
  writeIndices: number[]
  ariaPrefix: string
  title?: string
}) {
  return (
    <div className="space-y-3">
      {title && <p className="text-sm font-medium">{title}</p>}
      {DETAIL_FIELDS.map((field) => (
        <DetailControl key={field} form={form} field={field} readIndex={readIndex} writeIndices={writeIndices} ariaPrefix={ariaPrefix} />
      ))}
    </div>
  )
}

function WheelPhoto({ form, index, positionLabel, onPhoto, mediaUrls }: {
  form: Form
  index: number
  positionLabel: string
  onPhoto: (file: File, index: number) => Promise<void>
  mediaUrls: Record<string, string>
}) {
  const { t } = useTranslation('workshop')
  const mediaId = form.watch(`wheels.${index}.mediaId`)
  return (
    <div className="space-y-2">
      <Label className="flex min-h-11 cursor-pointer items-center rounded-md border p-2 text-sm focus-within:ring-1 focus-within:ring-ring">
        {t('tyreReport.capture')}
        <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="sr-only min-h-11"
          aria-label={`${positionLabel} ${t('tyreReport.capture')}`}
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void onPhoto(file, index)
            event.target.value = ''
          }} />
      </Label>
      {mediaId && mediaUrls[mediaId] && <img src={mediaUrls[mediaId]} alt={t('tyreReport.photo', { position: positionLabel })} className="h-24 w-24 rounded-md object-cover" />}
    </div>
  )
}

type WheelColumnProps = {
  form: Form
  index: number
  position: WheelPosition
  enterKeyHint: 'next' | 'done'
  showHint: boolean
  onPhoto?: (file: File, index: number) => Promise<void>
  mediaUrls: Record<string, string>
}

function WheelColumn({ form, index, position, enterKeyHint, showHint, onPhoto, mediaUrls }: WheelColumnProps) {
  const { t } = useTranslation('workshop')
  const positionLabel = t(`tyreReport.positions.${position}`)
  const uneven = form.watch(`wheels.${index}.unevenWear`) === true
  return (
    <div className="min-w-0 space-y-2">
      <p className="text-sm font-semibold">{positionLabel}</p>
      <TreadInput form={form} index={index} positionLabel={positionLabel} enterKeyHint={enterKeyHint} showHint={showHint} />
      <Label className="flex min-h-11 items-center gap-2 text-sm leading-tight">
        <Checkbox checked={uneven} aria-label={`${positionLabel} ${t('tyreReport.unevenWear')}`}
          onCheckedChange={(checked) => {
            form.clearErrors(`wheels.${index}.unevenWear`)
            form.setValue(`wheels.${index}.unevenWear`, checked === true ? true : undefined, { shouldDirty: true })
          }} />
        {t('tyreReport.unevenWear')}
      </Label>
      {onPhoto && <WheelPhoto form={form} index={index} positionLabel={positionLabel} onPhoto={onPhoto} mediaUrls={mediaUrls} />}
    </div>
  )
}

function detailSummaryLines(form: Form, indices: number[], perWheel: boolean, t: TFunction<'workshop'>): string[] {
  const wheels = form.getValues('wheels')
  const shown = perWheel ? indices : indices.slice(0, 1)
  return shown.map((index) => {
    const wheel = wheels[index]
    const text = [wheel.brand, wheel.model, wheel.size].filter(Boolean).join(' ')
    const parts = [text, wheel.dot ? `DOT ${wheel.dot}` : ''].filter(Boolean).join(' · ')
    return perWheel ? `${t(`tyreReport.positions.${wheel.position}`)}: ${parts}` : parts
  })
}

function hasPrefilledDetails(form: Form, indices: number[]): boolean {
  const wheels = form.getValues('wheels')
  return indices.some((index) => Boolean(wheels[index].brand || wheels[index].size || wheels[index].dot))
}

/** Prefilled details stay out of the way: one line per axle and a button to change them. */
function AxleDetailSummary({ form, indices, perWheel, onEdit }: { form: Form; indices: number[]; perWheel: boolean; onEdit: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap items-center gap-x-3" data-testid="axle-detail-summary">
      <div className="min-w-0 text-sm">
        {detailSummaryLines(form, indices, perWheel, t).map((line) => <p key={line} className="break-words">{line}</p>)}
      </div>
      <button type="button" className="inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" onClick={onEdit}>
        {t('tyreReport.changeDetails')}
      </button>
    </div>
  )
}

type DetailsSectionProps = {
  form: Form
  axle: AxleKind
  indices: number[]
  rearFollowsFront: boolean
  perWheel: boolean
  summarised: boolean
  title: string
  onEdit: () => void
  onTogglePerWheel: () => void
}

/** The brand/model/size/DOT area of an axle: a summary line, or the fields and the per-wheel switch. */
function AxleDetailsSection({ form, axle, indices, rearFollowsFront, perWheel, summarised, title, onEdit, onTogglePerWheel }: DetailsSectionProps) {
  const { t } = useTranslation('workshop')
  if (summarised) return <AxleDetailSummary form={form} indices={indices} perWheel={perWheel} onEdit={onEdit} />
  return (
    <>
      <AxleDetails form={form} axle={axle} indices={indices} rearFollowsFront={rearFollowsFront} perWheel={perWheel} ariaPrefix={title} />
      {indices.length > 1 && (
        <button type="button" className="inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" aria-pressed={perWheel} onClick={onTogglePerWheel}>
          {t('tyreReport.singleWheel')}
        </button>
      )}
    </>
  )
}

export type AxleKind = 'front' | 'rear' | 'spare'

type Props = {
  form: Form
  axle: AxleKind
  /** Wheel indices of this axle, e.g. [0, 1] front, [2, 3] rear, [4] spare. */
  indices: number[]
  /** True when the rear has no own values: front edits are written to the rear wheels too. */
  rearFollowsFront: boolean
  /** Rear only: the rear differs from the front and shows its own detail fields. */
  separate?: boolean
  onSeparateChange?: (separate: boolean) => void
  /** Open with "Rad einzeln" on (derived from the loaded wheel values). */
  initialPerWheel: boolean
  /** Prefilled brand, model, size and DOT show as one summary line until the user asks to change them. */
  collapseDetails?: boolean
  lastIndex: number
  onPhoto?: (file: File, index: number) => Promise<void>
  mediaUrls: Record<string, string>
}

function AxleDetails({ form, axle, indices, rearFollowsFront, perWheel, ariaPrefix }: {
  form: Form
  axle: AxleKind
  indices: number[]
  rearFollowsFront: boolean
  perWheel: boolean
  ariaPrefix: string
}) {
  const { t } = useTranslation('workshop')
  const wheels = form.getValues('wheels')
  if (!perWheel) {
    return <DetailGroup form={form} readIndex={indices[0]} writeIndices={editTargets(indices, rearFollowsFront)} ariaPrefix={ariaPrefix} />
  }
  return (
    <>
      {indices.map((index) => {
        const positionLabel = t(`tyreReport.positions.${wheels[index].position}`)
        return <DetailGroup key={index} form={form} readIndex={index} writeIndices={editTargets([index], rearFollowsFront && axle === 'front')}
          ariaPrefix={positionLabel} title={positionLabel} />
      })}
    </>
  )
}

export function TyreAxleFields({
  form, axle, indices, rearFollowsFront, separate = true, onSeparateChange, initialPerWheel, collapseDetails = false, lastIndex, onPhoto, mediaUrls,
}: Props) {
  const { t } = useTranslation('workshop')
  const [perWheel, setPerWheel] = useState(initialPerWheel || indices.length === 1)
  const [editingDetails, setEditingDetails] = useState(false)
  const summarised = collapseDetails && !editingDetails && hasPrefilledDetails(form, indices)
  const titles = { front: t('tyreReport.axles.front'), rear: t('tyreReport.axles.rear'), spare: t('tyreReport.positions.SPARE') }
  const title = titles[axle]
  const wheels = form.getValues('wheels')

  const togglePerWheel = () => {
    if (perWheel) {
      copyDetails(form, indices[0], editTargets(indices.slice(1), false))
      if (rearFollowsFront && axle === 'front') copyFrontDetailsToRear(form)
    }
    setPerWheel(!perWheel)
  }

  return (
    <fieldset className="min-w-0 space-y-4 rounded-md border p-4" data-axle={axle}>
      <legend className="px-1 font-semibold">{title}</legend>
      <div className="grid grid-cols-2 gap-3">
        {indices.map((index) => (
          <WheelColumn key={index} form={form} index={index} position={wheels[index].position}
            enterKeyHint={index === lastIndex ? 'done' : 'next'} showHint={index === indices[0]}
            onPhoto={onPhoto} mediaUrls={mediaUrls} />
        ))}
      </div>
      {axle === 'rear' && onSeparateChange && (
        <Label className="flex min-h-11 items-center gap-2">
          <Checkbox checked={separate} onCheckedChange={(checked) => onSeparateChange(checked === true)} />
          {t('tyreReport.rearDiffers')}
        </Label>
      )}
      {separate && (
        <AxleDetailsSection form={form} axle={axle} indices={indices} rearFollowsFront={rearFollowsFront} perWheel={perWheel}
          summarised={summarised} title={title} onEdit={() => setEditingDetails(true)} onTogglePerWheel={togglePerWheel} />
      )}
    </fieldset>
  )
}
