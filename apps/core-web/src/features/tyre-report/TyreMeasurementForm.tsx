import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Loader2 } from 'lucide-react'
import { translateApiError } from '@/api/api-error'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { DialogFooter } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { TyreAxleFields, copyFrontDetailsToRear } from './TyreAxleFields'
import { DETAIL_FIELDS, deriveAxleModes, type Season, type TyreMeasurementValues, type WheelValues } from './tyre-axle-model'
import { useSeasonMismatchGate } from './use-season-mismatch-gate'
import { applyServerErrors, getInitialFormValues, hasCompleteTreads, newWheel, toPayload, type Payload } from './tyre-measurement-payload'
import type { components } from '@/api/generated/openapi'
import { axleIndices, type WheelPosition } from './tyre-wheel-layout'
import { useWheelSelection } from './use-wheel-selection'
import { WheelCountChoice } from './WheelCountChoice'

type Measurement = components['schemas']['TyreMeasurementResponseDto']
type Form = UseFormReturn<TyreMeasurementValues>

export type TyreMeasurementFormState = { isDirty: boolean; isSubmitting: boolean }

type Props = {
  onStateChange?: (state: TyreMeasurementFormState) => void
  onSave: (body: Payload) => Promise<unknown>
  initial?: Measurement
  /** Season of the tyre set: inherited by all wheels. Without it the form asks for the season once. */
  season?: Season
  /** Proposed season (mounted set, else calendar): prefilled, still visible and editable. */
  suggestedSeason?: Season
  /** Offers "2 · 4 · 5 wheels" instead of the spare wheel switch and starts with these wheels. */
  wheelLayout?: readonly WheelPosition[]
  /** Last measurement of the tyre set being saved: a wheel of another season is asked about first. */
  seasonRecord?: Measurement | null
  /** The caller asks for the season elsewhere and syncs it with `form.setValue('season', …)`. */
  seasonAskedElsewhere?: boolean
  /** Prefilled axle details show as a summary with a change button. */
  collapseDetails?: boolean
  /** The caller has its own discard guard; a form reset would drop caller-synced values (season, prefill). */
  hideDiscard?: boolean
  disabled?: boolean
  submitLabel?: string
  /** Visible line under a disabled save button: what the caller still needs before saving. */
  submitBlockedReason?: string | null
  onPhoto?: (file: File) => Promise<string>
  pendingMediaIds?: string[]
  mediaUrls?: Record<string, string>
  removedMediaIds?: string[]
}

const ENTER_FIELDS = 'input:not([type=checkbox]):not([type=file]):not([type=hidden]), select'

/** Enter moves to the next field and never submits. Tread fields chain among themselves (FL → FR → RL → RR → Reserve). */
function handleEnterKey(event: KeyboardEvent<HTMLFormElement>) {
  const target = event.target
  if (event.key !== 'Enter' || !(target instanceof HTMLInputElement) || !event.currentTarget.contains(target)) return
  if (target.type === 'checkbox' || target.type === 'file') return
  event.preventDefault()
  const group = target.hasAttribute('data-tread') ? '[data-tread]' : ENTER_FIELDS
  const fields = [...event.currentTarget.querySelectorAll<HTMLElement>(group)]
    .filter((field) => !(field as HTMLInputElement).disabled)
  const next = fields[fields.indexOf(target) + 1]
  if (next) next.focus()
  else target.blur()
}

function WeightClassField({ form }: { form: Form }) {
  const { t } = useTranslation('workshop')
  const error = form.formState.errors.weightClass
  return (
    <div className="space-y-1">
      <Label htmlFor="tyre-weight-class">{t('tyreReport.weightClass')}</Label>
      <select id="tyre-weight-class" className={`${mobileNativeSelectClass} min-h-11`}
        aria-invalid={Boolean(error)} aria-describedby={error ? 'tyre-weight-class-error' : undefined}
        {...form.register('weightClass')}>
        {(['UP_TO_3500_KG', 'OVER_3500_KG'] as const).map((weight) => <option key={weight} value={weight}>{t(`tyreReport.weights.${weight}`)}</option>)}
      </select>
      {error && <p id="tyre-weight-class-error" className="text-sm text-destructive">{error.message}</p>}
    </div>
  )
}

function SeasonField({ form }: { form: Form }) {
  const { t } = useTranslation('workshop')
  const error = form.formState.errors.season
  return (
    <div className="space-y-1">
      <Label htmlFor="tyre-season">{t('tyreReport.fields.season')}</Label>
      <select id="tyre-season" className={`${mobileNativeSelectClass} min-h-11`}
        aria-invalid={Boolean(error)} aria-describedby={error ? 'tyre-season-error' : undefined}
        {...form.register('season', { required: t('tyreReport.seasonRequired') })}>
        <option value="" disabled>—</option>
        {(['SUMMER', 'WINTER', 'ALL_SEASON'] as const).map((season) => <option key={season} value={season}>{t(`tyreReport.seasons.${season}`)}</option>)}
      </select>
      {error && <p id="tyre-season-error" className="text-sm text-destructive">{error.message}</p>}
    </div>
  )
}

function DiscardDialogContent({ onConfirm }: { onConfirm: () => void }) {
  const { t } = useTranslation(['workshop', 'common'])
  return (
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{t('tyreReport.discard')}</AlertDialogTitle>
        <AlertDialogDescription>{t('tyreReport.discardDescription')}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
        <AlertDialogAction onClick={onConfirm}>{t('tyreReport.confirmDiscard')}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}

function FormStatusMessages({ pending, error, pendingText }: { pending: boolean; error?: string; pendingText: string }) {
  return (
    <>
      {pending && <p role="status" className="text-sm text-muted-foreground">{pendingText}</p>}
      {error && <p role="alert" tabIndex={-1} data-form-error="" className="text-sm text-destructive">{error}</p>}
    </>
  )
}

/** Returned as an element (not a component) so a surrounding `DialogContent` finds the footer as a direct child and pins it. */
function renderSaveFooter({ form, pending, disabled, submitLabel, submitBlockedReason, hideDiscard, t }: {
  form: Form
  pending: boolean
  disabled: boolean
  submitLabel?: string
  submitBlockedReason?: string | null
  hideDiscard?: boolean
  t: TFunction<'workshop'>
}) {
  const saving = form.formState.isSubmitting
  const isLocked = disabled || saving
  const defaultLabel = saving ? t('tyreReport.saving') : t('tyreReport.save')
  return (
    <DialogFooter className="sticky bottom-0 z-10 gap-2 bg-background pt-2">
      {form.formState.isDirty && !hideDiscard && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button type="button" variant="outline" disabled={isLocked} className="min-h-11">
              {t('tyreReport.discard')}
            </Button>
          </AlertDialogTrigger>
          <DiscardDialogContent onConfirm={() => form.reset()} />
        </AlertDialog>
      )}
      <div className="flex flex-col gap-1 sm:items-end">
        <Button type="submit" disabled={isLocked || pending || Boolean(submitBlockedReason)} aria-describedby={disabledReasonDescribedBy('tyre-save-reason', submitBlockedReason)} className="min-h-11">
          {saving && <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />}
          {submitLabel ?? defaultLabel}
        </Button>
        <DisabledReason id="tyre-save-reason" reason={submitBlockedReason} />
      </div>
    </DialogFooter>
  )
}

async function uploadWheelPhoto({
  file,
  onPhoto,
  onError,
}: {
  file: File
  onPhoto: (file: File) => Promise<string>
  onError: (err: unknown) => void
}): Promise<string | null> {
  try {
    return await onPhoto(file)
  } catch (error) {
    onError(error)
    return null
  }
}

function useFormStateSync(
  onStateChange: ((state: TyreMeasurementFormState) => void) | undefined,
  dirty: boolean,
  busy: boolean,
) {
  useEffect(() => {
    onStateChange?.({ isDirty: dirty, isSubmitting: busy })
  }, [dirty, busy, onStateChange])
  useEffect(() => () => {
    onStateChange?.({ isDirty: false, isSubmitting: false })
  }, [onStateChange])
}

type FocusKind = 'field' | 'root'

/** After a failed save the first invalid field (or the form error) gets focus once the form is editable again. */
function useErrorFocus(formRef: RefObject<HTMLFormElement | null>, saving: boolean) {
  const pendingFocus = useRef<FocusKind | null>(null)
  useEffect(() => {
    const kind = pendingFocus.current
    if (saving || !kind) return
    pendingFocus.current = null
    const selector = kind === 'root' ? '[data-form-error]' : '[aria-invalid="true"]'
    formRef.current?.querySelector<HTMLElement>(selector)?.focus()
  }, [saving, formRef])
  return (kind: FocusKind | null) => { pendingFocus.current = kind }
}

function SpareWheelToggle({
  hasSpare,
  onToggle,
}: {
  hasSpare: boolean
  onToggle: (checked: boolean) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <Label className="flex min-h-11 items-center gap-2">
      <Checkbox
        checked={hasSpare}
        onCheckedChange={(checked) => onToggle(Boolean(checked))}
      />
      {t('tyreReport.includeSpare')}
    </Label>
  )
}

type AxlesProps = {
  form: Form
  positions: WheelPosition[]
  modes: ReturnType<typeof deriveAxleModes>
  onPhoto?: (file: File, index: number) => Promise<void>
  mediaUrls: Record<string, string>
  collapseDetails?: boolean
}

function MeasurementAxles({ form, positions, modes, onPhoto, mediaUrls, collapseDetails }: AxlesProps) {
  const [rearSeparate, setRearSeparate] = useState(modes.rearSeparate)
  const { front, rear, spare } = axleIndices(positions)
  const shared = { form, lastIndex: positions.length - 1, onPhoto, mediaUrls, collapseDetails }
  const bothAxles = front.length > 0 && rear.length > 0
  const changeRear = (separate: boolean) => {
    if (!separate) copyFrontDetailsToRear(form)
    setRearSeparate(separate)
  }
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
      {front.length > 0 && <TyreAxleFields {...shared} axle="front" indices={front} rearFollowsFront={bothAxles && !rearSeparate} initialPerWheel={modes.frontPerWheel} />}
      {rear.length > 0 && <TyreAxleFields {...shared} axle="rear" indices={rear} rearFollowsFront={false} initialPerWheel={modes.rearPerWheel}
        separate={!bothAxles || rearSeparate} onSeparateChange={bothAxles ? changeRear : undefined} />}
      {spare.length > 0 && <TyreAxleFields {...shared} axle="spare" indices={spare} rearFollowsFront={false} initialPerWheel />}
    </div>
  )
}

function withDefaults({ disabled, pendingMediaIds, mediaUrls }: Props) {
  return { disabled: disabled ?? false, pendingMediaIds: pendingMediaIds ?? [], mediaUrls: mediaUrls ?? {} }
}

function hasPendingPhoto(form: Form, pendingMediaIds: string[]) {
  return form.watch('wheels').some((wheel) => wheel.mediaId && pendingMediaIds.includes(wheel.mediaId))
}

function usePhotoCapture(form: Form, onPhoto: Props['onPhoto']) {
  const [uploading, setUploading] = useState(false)
  const capturePhoto = async (file: File, index: number) => {
    if (!onPhoto) return
    setUploading(true)
    const mediaId = await uploadWheelPhoto({
      file,
      onPhoto,
      onError: (err) => form.setError('root', { message: translateApiError(err) }),
    })
    if (mediaId) form.setValue(`wheels.${index}.mediaId`, mediaId, { shouldDirty: true })
    setUploading(false)
  }
  return { uploading, capturePhoto: onPhoto ? capturePhoto : undefined }
}

/** A deleted photo must not be sent with the measurement, or saving it fails. */
function useDropRemovedPhotos(form: Form, removedMediaIds: string[] | undefined) {
  useEffect(() => {
    if (!removedMediaIds?.length) return
    form.getValues('wheels').forEach((wheel, index) => {
      if (wheel.mediaId && removedMediaIds.includes(wheel.mediaId)) {
        form.setValue(`wheels.${index}.mediaId`, undefined, { shouldDirty: true })
      }
    })
  }, [form, removedMediaIds])
}

function useMeasurementSubmit({ form, formRef, seasonRecord, busy, onSave, requestFocus }: {
  formRef: RefObject<HTMLFormElement | null>
  seasonRecord: Props['seasonRecord']
  form: Form
  busy: boolean
  onSave: Props['onSave']
  requestFocus: (kind: FocusKind | null) => void
}) {
  const { t } = useTranslation('workshop')
  const seasonGate = useSeasonMismatchGate(formRef, seasonRecord)
  const save = form.handleSubmit(async (body) => {
    if (busy || !hasCompleteTreads(body.wheels)) return
    const payload = seasonGate.resolve(toPayload(body))
    if (!payload) return
    form.clearErrors()
    requestFocus(null)
    try {
      await onSave(payload)
      form.reset(body)
    } catch (error) {
      requestFocus(applyServerErrors(error, payload, form, t('tyreReport.invalidField')))
    }
  })
  return { save, seasonQuestion: seasonGate.dialog }
}

/**
 * "Hinterachse weicht ab" and "Rad einzeln" follow the wheel values. `applyPrefill` replaces the details and weight
 * class with another measurement's (tread values stay) and derives both again.
 */
function useAxleLayout(form: Form, wheels: WheelValues[]) {
  const [layout, setLayout] = useState(() => ({ modes: deriveAxleModes(wheels), revision: 0 }))
  const applyPrefill = useCallback((source: Measurement | undefined) => {
    form.getValues('wheels').forEach((wheel, index) => {
      const next = newWheel(wheel.position, source)
      for (const field of DETAIL_FIELDS) form.setValue(`wheels.${index}.${field}`, next[field])
    })
    form.setValue('weightClass', source?.weightClass ?? 'UP_TO_3500_KG')
    setLayout(({ revision }) => ({ modes: deriveAxleModes(form.getValues('wheels')), revision: revision + 1 }))
  }, [form])
  const reshape = useCallback(() => {
    setLayout(({ revision }) => ({ modes: deriveAxleModes(form.getValues('wheels')), revision: revision + 1 }))
  }, [form])
  return { ...layout, applyPrefill, reshape }
}

function MeasurementBody({ form, positions, onToggleSpare, onLayout, modes, revision, needsSeason, locked, pending, onPhoto, mediaUrls, collapseDetails, question }: AxlesProps & {
  question: ReactNode
  onToggleSpare: (checked: boolean) => void
  /** Set when the number of wheels is chosen here. */
  onLayout?: (positions: WheelPosition[]) => void
  needsSeason: boolean
  locked: boolean
  pending: boolean
  revision: number
}) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <fieldset disabled={locked} className="min-w-0 space-y-4">
        <WeightClassField form={form} />
        {needsSeason && <SeasonField form={form} />}
        {onLayout
          ? <WheelCountChoice positions={positions} onChange={onLayout} />
          : <SpareWheelToggle hasSpare={positions.includes('SPARE')} onToggle={onToggleSpare} />}
        <MeasurementAxles key={revision} form={form} positions={positions} modes={modes} onPhoto={onPhoto} mediaUrls={mediaUrls} collapseDetails={collapseDetails} />
      </fieldset>
      {question}
      <FormStatusMessages pending={pending} error={form.formState.errors.root?.message} pendingText={t('tyreReport.pendingPhoto')} />
    </>
  )
}

/**
 * The form as parts, so a dialog can render the literal `<form>` itself: `DialogContent` pins the footer only when
 * the form is its direct child and the `DialogFooter` a direct child of that form.
 */
export function useTyreMeasurementForm(props: Props) {
  const { onSave, onStateChange, initial, season, submitLabel, onPhoto } = props
  const { disabled, pendingMediaIds, mediaUrls } = withDefaults(props)
  const { t } = useTranslation('workshop')
  const formRef = useRef<HTMLFormElement>(null)
  const [defaults] = useState(() => getInitialFormValues(initial, season, props.suggestedSeason, props.wheelLayout))
  const form = useForm<TyreMeasurementValues>({ defaultValues: defaults })
  const { modes, revision, applyPrefill, reshape } = useAxleLayout(form, defaults.wheels)
  const wheelSelection = useWheelSelection({ form, initial, choosesCount: Boolean(props.wheelLayout), onChanged: reshape })
  const { uploading, capturePhoto } = usePhotoCapture(form, onPhoto)
  const pending = hasPendingPhoto(form, pendingMediaIds)
  const saving = form.formState.isSubmitting

  useFormStateSync(onStateChange, form.formState.isDirty, saving || uploading)
  const requestFocus = useErrorFocus(formRef, saving)
  const { save, seasonQuestion } = useMeasurementSubmit({ form, formRef, seasonRecord: props.seasonRecord, busy: disabled || uploading || pending, onSave, requestFocus })

  const body = (
    <MeasurementBody question={seasonQuestion} {...wheelSelection} form={form} modes={modes} revision={revision} needsSeason={!season && !props.seasonAskedElsewhere} pending={pending}
      locked={disabled || saving || uploading} onPhoto={capturePhoto} mediaUrls={mediaUrls} collapseDetails={props.collapseDetails} />
  )
  const footer = renderSaveFooter({ form, pending, disabled: disabled || uploading, submitLabel, submitBlockedReason: props.submitBlockedReason, hideDiscard: props.hideDiscard, t })
  const formProps = {
    ref: formRef, noValidate: true, onSubmit: save, onKeyDown: handleEnterKey,
    className: 'min-w-0 space-y-4 [&_input]:scroll-mb-24 [&_select]:scroll-mb-24',
  }
  return { formProps, body, footer, form, applyPrefill }
}

export function TyreMeasurementForm({ header, children, ...props }: Props & { header?: ReactNode; children?: ReactNode }) {
  const { formProps, body, footer, form } = useTyreMeasurementForm(props)
  useDropRemovedPhotos(form, props.removedMediaIds)
  return <form {...formProps}>{header}{children}{body}{footer}</form>
}
