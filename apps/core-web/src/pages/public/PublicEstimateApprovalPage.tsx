import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import type { UiLanguage } from '@/lib/i18n/constants'
import { ensureMeta } from './ensure-meta'
import { PageLoader } from '@/components/ui/PageLoader'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  PublicEstimateApprovalError,
  fetchPublicEstimate,
  publicTyrePhotoUrl,
  submitPublicEstimateDecision,
} from '@/api/public-estimate-approvals'
import type { PublicEstimateDecisionResult, PublicEstimateView, PublicTyreReportView } from '@/api/public-estimate-approvals'
import { TyreReport, type TyreReportMeasurement } from '@/features/tyre-report/TyreReport'
import { formatCurrency, formatDateTimeInLanguage } from '@/lib/format'
import { LanguageSwitch, showPageLanguage } from './public-estimate-language'
import { PublicEstimateLegalText } from './PublicEstimateLegalText'
import { EstimateApprovedNextSteps } from './EstimateApprovedNextSteps'
import {
  EstimateLines,
  declinedTitles,
  formatQuantity,
  selectionBlocker,
  useEstimateSelection,
  type EstimateSelectionState,
} from './PublicEstimateSelection'
import { DecisionOutcomeUnknownError, mayHaveArrived, recoverFailedDecision } from './public-estimate-recovery'

const MAX_NAME_LENGTH = 120
const MIN_NAME_LENGTH = 2

function loadErrorFallback() {
  return i18n.t('workshop:publicEstimateApproval.loadFailed')
}

function errorMessageForError(error: PublicEstimateApprovalError): string {
  return i18n.t(`workshop:publicEstimateApproval.errors.codes.${error.code ?? ''}`, {
    defaultValue: errorMessageForStatus(error.status),
  })
}

function errorMessageForStatus(status: number): string {
  return i18n.t(`workshop:publicEstimateApproval.errors.${status}`, {
    defaultValue: loadErrorFallback(),
  })
}

/** Kept as the failed call, not as text, so the message follows a language switch. A refusal of the chosen tasks says so. */
function submitErrorMessage(error: unknown): string {
  if (error instanceof DecisionOutcomeUnknownError) return i18n.t('workshop:publicEstimateApproval.noConnection')
  if (!(error instanceof PublicEstimateApprovalError) || mayHaveArrived(error)) {
    return i18n.t('workshop:publicEstimateApproval.submitFailed')
  }
  if (/^ESTIMATE_(TASK|SELECTION)_/.test(error.code ?? '')) return errorMessageForError(error)
  return error.status === 422 ? i18n.t('workshop:publicEstimateApproval.validation422') : errorMessageForStatus(error.status)
}

const formatMoney = (value: string) => formatCurrency(Number(value))

function describeError(error: unknown): string {
  if (error instanceof PublicEstimateApprovalError) {
    return errorMessageForError(error)
  }
  return loadErrorFallback()
}

function addressLine(zip: string | null, city: string | null): string {
  return [zip, city].filter(Boolean).join(' ')
}

function AddressBlock({ title, lines }: { title: string; lines: Array<string | null | undefined> }) {
  const visible = lines.filter((line): line is string => Boolean(line))
  return (
    <div className='min-w-0'>
      <h2 className='text-xs font-semibold uppercase tracking-wide text-slate-500'>{title}</h2>
      <div className='mt-1 space-y-0.5 text-sm break-words'>
        {visible.map((line, index) => (
          <p key={`${index}-${line}`}>{line}</p>
        ))}
      </div>
    </div>
  )
}

function toPublicTyreReportProps(
  token: string,
  report: PublicTyreReportView,
): { measurement: TyreReportMeasurement; mediaUrls: Record<string, string> } {
  const mediaUrls: Record<string, string> = {}
  const wheels = report.wheels.map((wheel) => {
    if (wheel.has_photo) {
      mediaUrls[wheel.position] = publicTyrePhotoUrl(token, wheel.position)
    }
    return {
      position: wheel.position,
      treadInnerMm: wheel.tread_inner_mm,
      treadMiddleMm: wheel.tread_middle_mm,
      treadOuterMm: wheel.tread_outer_mm,
      brand: wheel.brand,
      model: wheel.model,
      size: wheel.size,
      dot: wheel.dot,
      season: wheel.season,
      construction: wheel.construction,
      winterMarking: wheel.winter_marking,
      evaluation: wheel.evaluation,
    }
  })
  return {
    measurement: { worstStatus: report.worst_status, wheels },
    mediaUrls,
  }
}

function EstimateSummary({ token, view, selection }: { token: string; view: PublicEstimateView; selection: EstimateSelectionState }) {
  // While the decision form is open, its legal text already states "kostenlos" and "Gültig bis" (AUT-1935).
  const { t } = useTranslation('workshop')
  const { document: doc, seller, customer, vehicle, order, tyre_report } = view
  const { totals } = selection
  const customerName = customer.company_name || `${customer.first_name} ${customer.last_name}`.trim()
  const vehicleLine = [
    `${vehicle.make} ${vehicle.model}`.trim(),
    vehicle.year ? String(vehicle.year) : null,
    vehicle.plate ? t('publicEstimateApproval.plate', { plate: vehicle.plate }) : null,
    vehicle.vin ? t('publicEstimateApproval.vin', { vin: vehicle.vin }) : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const tyreReportProps = tyre_report ? toPublicTyreReportProps(token, tyre_report) : null

  return (
    <>
      <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
        <AddressBlock
          title={t('publicEstimateApproval.workshop')}
          lines={[
            seller.name,
            seller.address_street,
            addressLine(seller.address_zip, seller.address_city),
            seller.vat_id ? t('publicEstimateApproval.uid', { vatId: seller.vat_id }) : null,
          ]}
        />
        <AddressBlock
          title={t('publicEstimateApproval.customer')}
          lines={[
            customerName,
            customer.address_street,
            addressLine(customer.address_zip, customer.address_city),
            customer.vat_id ? t('publicEstimateApproval.uid', { vatId: customer.vat_id }) : null,
          ]}
        />
      </div>

      <p className='text-sm break-words'>
        <span className='font-medium'>{t('publicEstimateApproval.vehicle')}</span> {vehicleLine}
        {order.odometer != null && order.odometer > 0 && ` · ${formatQuantity(order.odometer)} km`}
      </p>

      {doc.free_of_charge && view.decision && <p className='text-sm text-slate-600'>{t('publicEstimateApproval.freeOfCharge')}</p>}

      {tyreReportProps && (
        <section className='rounded-md border bg-white p-4'>
          <TyreReport measurement={tyreReportProps.measurement} mediaUrls={tyreReportProps.mediaUrls} />
        </section>
      )}

      <EstimateLines view={view} selection={selection} />

      <dl className='space-y-1 text-sm'>
        <div className='flex justify-between gap-3'>
          <dt>{t('publicEstimateApproval.totalNet')}</dt>
          <dd className='tabular-nums'>{selection.nothingSelected ? '—' : formatMoney(totals.total_net)}</dd>
        </div>
        <div className='flex justify-between gap-3'>
          <dt>{t('publicEstimateApproval.tax')}</dt>
          <dd className='tabular-nums'>{selection.nothingSelected ? '—' : formatMoney(totals.total_tax)}</dd>
        </div>
        {totals.rounding_amount && (
          <div className='flex justify-between gap-3'>
            <dt>{t('publicEstimateApproval.rounding')}</dt>
            <dd className='tabular-nums'>{formatMoney(totals.rounding_amount)}</dd>
          </div>
        )}
        <div className='flex justify-between gap-3 text-base font-semibold'>
          <dt>{t('publicEstimateApproval.totalGross')}</dt>
          <dd className='tabular-nums'>{selection.nothingSelected ? '—' : formatMoney(totals.total_gross)}</dd>
        </div>
      </dl>
    </>
  )
}

/** Brings a result that replaced the form into view; the customer tapped at the bottom of the page. */
function useRevealWhen(reveal: boolean) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!reveal) return
    ref.current?.scrollIntoView?.({ block: 'start' })
    ref.current?.focus({ preventScroll: true })
  }, [reveal])
  return ref
}

/**
 * The answer this link already recorded. The estimate below stays readable; no form follows.
 * `keptEarlier` is only set when the answer was found after a failed decision.
 */
function RecordedDecision({ decision, keptEarlier }: { decision: PublicEstimateDecisionResult; keptEarlier?: boolean }) {
  const { t, i18n: instance } = useTranslation('workshop')
  const date = formatDateTimeInLanguage(decision.decided_at, instance.language)
  const ref = useRevealWhen(keptEarlier !== undefined)
  return (
    <section
      ref={ref}
      tabIndex={-1}
      className='scroll-mt-4 rounded-md border bg-slate-50 p-3 text-sm'
      role='status'
      data-testid='recorded-decision'
    >
      <p className='font-medium'>
        {decision.decision === 'APPROVED'
          ? t('publicEstimateApproval.decidedApproved', { date })
          : t('publicEstimateApproval.decidedDeclined', { date })}
      </p>
      {keptEarlier && <p>{t('publicEstimateApproval.keptEarlier')}</p>}
    </section>
  )
}

interface ConfirmRowProps {
  id: string
  checked: boolean
  disabled: boolean
  label: string
  onChange: (checked: boolean) => void
}

/** The whole row (box + text) is the tap target, at least 44px high. */
function ConfirmRow({ id, checked, disabled, label, onChange }: ConfirmRowProps) {
  return (
    <Label
      htmlFor={id}
      className='flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 font-normal leading-snug'
    >
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(value) => onChange(value === true)} />
      <span>{label}</span>
    </Label>
  )
}

function missingItems(
  t: TFunction<'workshop'>,
  state: { legalAccepted: boolean; b2cAccepted: boolean; nameLength: number; selectionMissing: string | null },
): string[] {
  const items: string[] = state.selectionMissing ? [state.selectionMissing] : []
  if (!state.legalAccepted) items.push(t('publicEstimateApproval.missingLegal'))
  if (!state.b2cAccepted) items.push(t('publicEstimateApproval.missingB2c'))
  if (state.nameLength < MIN_NAME_LENGTH) items.push(t('publicEstimateApproval.missingName'))
  return items
}

/** Tells the customer what keeps "accept" disabled; renders nothing once nothing is missing. */
function MissingHint({ items }: { items: string[] }) {
  const { t } = useTranslation('workshop')
  if (items.length === 0) return null
  return (
    <p id='approval-missing' className='text-sm text-muted-foreground' data-testid='approval-missing'>
      {t('publicEstimateApproval.missing', { items: items.join(', ') })}
    </p>
  )
}

interface DecisionFormProps {
  token: string
  view: PublicEstimateView
  selection: EstimateSelectionState
  onDecided: (result: PublicEstimateDecisionResult) => void
  onTerminalError: (error: unknown) => void
  /** A failed call turned out to have an answer on record; `attempted` is what was just tapped. */
  onRecorded: (view: PublicEstimateView, attempted: 'APPROVE' | 'DECLINE') => void
}

function DecisionForm({ token, view, selection, onDecided, onTerminalError, onRecorded }: DecisionFormProps) {
  const { t, i18n: instance } = useTranslation('workshop')
  const [legalAccepted, setLegalAccepted] = useState(false)
  const [b2cAccepted, setB2cAccepted] = useState(false)
  const [name, setName] = useState('')
  const [confirmingDecline, setConfirmingDecline] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<{ cause: unknown } | null>(null)

  const trimmedName = name.trim()
  // Draft wording, pending lawyer sign-off (ADR-0025 §7): the confirmation labels and button text may change.
  const selectionMissing = selectionBlocker(t, selection)
  const missing = missingItems(t, { legalAccepted, b2cAccepted, nameLength: trimmedName.length, selectionMissing })
  const canApprove = missing.length === 0 && !submitting

  const submit = async (decision: 'APPROVE' | 'DECLINE') => {
    setError(null)
    setSubmitting(true)
    try {
      const result = await submitPublicEstimateDecision(
        token,
        decision === 'APPROVE'
          ? {
              decision,
              typed_full_name: trimmedName,
              legal_blocks_accepted: legalAccepted,
              b2c_declaration_accepted: b2cAccepted,
              ...(selection.declinedKeys.length > 0 ? { declined_task_keys: selection.declinedKeys } : {}),
              legal_language: instance.language === 'en' ? 'en' : 'de',
            }
          : {
              decision,
              legal_blocks_accepted: false,
              b2c_declaration_accepted: false,
              legal_language: instance.language === 'en' ? 'en' : 'de',
            },
      )
      onDecided(result)
    } catch (submitError: unknown) {
      const outcome = await recoverFailedDecision(token, submitError)
      if (outcome.kind === 'recorded') return onRecorded(outcome.view, decision)
      if (outcome.kind === 'terminal') return onTerminalError(outcome.error)
      setConfirmingDecline(false)
      setError({ cause: outcome.error })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className='space-y-4' aria-label={t('publicEstimateApproval.decisionSectionAria')}>
      <PublicEstimateLegalText view={view} />

      <div className='space-y-3'>
        <ConfirmRow
          id='approval-legal'
          checked={legalAccepted}
          disabled={submitting}
          onChange={setLegalAccepted}
          label={t('publicEstimateApproval.legalAccepted')}
        />
        <ConfirmRow
          id='approval-b2c'
          checked={b2cAccepted}
          disabled={submitting}
          onChange={setB2cAccepted}
          label={t('publicEstimateApproval.b2cAccepted')}
        />
        <div className='space-y-1.5'>
          <Label htmlFor='approval-name'>{t('publicEstimateApproval.fullName')}</Label>
          <Input
            id='approval-name'
            value={name}
            maxLength={MAX_NAME_LENGTH}
            autoComplete='name'
            disabled={submitting}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
      </div>

      {error && (
        <Alert variant='destructive'>
          <AlertDescription>{submitErrorMessage(error.cause)}</AlertDescription>
        </Alert>
      )}

      <div className='flex flex-col gap-2'>
        <MissingHint items={missing} />
        <Button
          className='w-full'
          disabled={!canApprove}
          aria-describedby={missing.length > 0 ? 'approval-missing' : undefined}
          onClick={() => void submit('APPROVE')}
        >
          {submitting && !confirmingDecline ? <Loader2 className='mr-2 h-4 w-4 animate-spin' /> : null}
          {t('publicEstimateApproval.approve')}
        </Button>

        {confirmingDecline ? (
          <div className='space-y-2 rounded-md border p-3'>
            <p className='text-sm'>{t('publicEstimateApproval.declineConfirm')}</p>
            <div className='flex flex-col gap-2 sm:flex-row'>
              <Button variant='destructive' disabled={submitting} onClick={() => void submit('DECLINE')}>
                {t('publicEstimateApproval.declineYes')}
              </Button>
              <Button variant='outline' disabled={submitting} onClick={() => setConfirmingDecline(false)}>
                {t('publicEstimateApproval.back')}
              </Button>
            </div>
          </div>
        ) : (
          <Button variant='outline' className='w-full' disabled={submitting} onClick={() => setConfirmingDecline(true)}>
            {t('publicEstimateApproval.decline')}
          </Button>
        )}
      </div>
    </section>
  )
}

/** The estimate with its answer form. The chosen tasks live here, shared by the positions and the form. */
function EstimateBody({
  token,
  view,
  keptEarlier,
  onDecided,
  onTerminalError,
  onRecorded,
}: {
  token: string
  view: PublicEstimateView
  keptEarlier?: boolean
  onRecorded: DecisionFormProps['onRecorded']
  onDecided: (result: PublicEstimateDecisionResult, decidedView: PublicEstimateView, declined: string[]) => void
  onTerminalError: (error: unknown) => void
}) {
  const selection = useEstimateSelection(token, view, describeError)
  return (
    <>
      {view.decision && <RecordedDecision decision={view.decision} keptEarlier={keptEarlier} />}
      {view.decision?.decision === 'APPROVED' && <EstimateApprovedNextSteps token={token} view={view} />}
      <EstimateSummary token={token} view={view} selection={selection} />
      {!view.decision && (
        <DecisionForm
          token={token}
          view={view}
          selection={selection}
          onDecided={(result) =>
            // The next steps name the approved amount, not the sent total.
            onDecided(
              result,
              { ...view, totals: selection.totals },
              result.decision === 'APPROVED' ? declinedTitles(view, selection.declinedKeys) : [],
            )
          }
          onTerminalError={onTerminalError}
          onRecorded={onRecorded}
        />
      )}
    </>
  )
}

type PageState =
  | { kind: 'loading' }
  | { kind: 'error'; error: unknown }
  | { kind: 'view'; view: PublicEstimateView; keptEarlier?: boolean }
  | { kind: 'decided'; result: PublicEstimateDecisionResult; view: PublicEstimateView; declined: string[] }

export interface PublicEstimateApprovalPageProps {
  token: string
  /** Language of a link that shows no estimate; a loaded estimate brings the customer's own. */
  errorLanguage?: UiLanguage
}

/** Loads the estimate of the link and switches to the matching language before anything is shown. */
function useEstimatePageState(token: string, errorLanguage: UiLanguage | undefined, textsReady: boolean) {
  const [state, setState] = useState<PageState>({ kind: 'loading' })

  useEffect(() => {
    if (!textsReady) return
    const controller = new AbortController()
    const show = async (language: UiLanguage | undefined, next: PageState) => {
      if (controller.signal.aborted) return
      await showPageLanguage(language)
      if (!controller.signal.aborted) setState(next)
    }
    setState({ kind: 'loading' })
    fetchPublicEstimate(token, controller.signal).then(
      (view) => show(view.document.language, { kind: 'view', view }),
      (error: unknown) => show(errorLanguage, { kind: 'error', error }),
    )
    return () => controller.abort()
  }, [token, errorLanguage, textsReady])

  return [state, setState] as const
}

/** The recorded answer wins; says so when it differs from what was just tapped. */
function recordedState(view: PublicEstimateView, attempted: 'APPROVE' | 'DECLINE'): PageState {
  const tapped = attempted === 'APPROVE' ? 'APPROVED' : 'DECLINED'
  return { kind: 'view', view, keptEarlier: view.decision?.decision !== tapped }
}

/**
 * Public approval page for a sent Kostenvoranschlag. It renders outside AuthProvider and the app shell and
 * has no link into the app. The token is read once per mount, and the page refetches only after a failed decision.
 */
export function PublicEstimateApprovalPage({ token, errorLanguage }: PublicEstimateApprovalPageProps) {
  const { t, i18n: instance } = useTranslation('workshop')
  const [workshopLocaleReady, setWorkshopLocaleReady] = useState(() =>
    i18n.hasResourceBundle(i18n.language, 'workshop'),
  )
  const [state, setState] = useEstimatePageState(token, errorLanguage, workshopLocaleReady)

  useEffect(() => {
    if (workshopLocaleReady) return
    void ensureNamespaceLoaded('workshop').then(() => setWorkshopLocaleReady(true))
  }, [workshopLocaleReady])

  useEffect(() => {
    if (!workshopLocaleReady) return
    const previousTitle = document.title
    document.title = t('publicEstimateApproval.pageTitle')
    const removeRobots = ensureMeta('robots', 'noindex, nofollow')
    const removeReferrer = ensureMeta('referrer', 'no-referrer')
    return () => {
      document.title = previousTitle
      removeRobots()
      removeReferrer()
    }
  }, [t, workshopLocaleReady])

  if (!workshopLocaleReady) {
    return <PageLoader />
  }

  return (
    <main className='min-h-dvh bg-slate-50 px-4 py-6'>
      <div className='mx-auto w-full max-w-2xl min-w-0'>
        {state.kind !== 'loading' && <LanguageSwitch />}
        {state.kind === 'loading' && (
          <p className='flex items-center gap-2 text-sm text-slate-600' role='status'>
            <Loader2 className='h-4 w-4 animate-spin' />
            {t('publicEstimateApproval.loading')}
          </p>
        )}

        {state.kind === 'error' && (
          <Alert variant='destructive'>
            <AlertDescription>{describeError(state.error)}</AlertDescription>
          </Alert>
        )}

        {state.kind === 'view' && (
          <Card>
            <CardHeader className='space-y-1'>
              <CardTitle className='text-xl break-words'>
                {t('publicEstimateApproval.estimateTitle', { number: state.view.document.estimate_number })}
              </CardTitle>
              <p className='text-sm text-slate-500'>{t('publicEstimateApproval.version', { version: state.view.document.version })}</p>
            </CardHeader>
            <CardContent className='space-y-5'>
              {/* Remounted once an answer is on record, so the ticks and amounts come from the server again. */}
              <EstimateBody
                key={state.view.decision ? 'recorded' : 'open'}
                token={token}
                view={state.view}
                keptEarlier={state.keptEarlier}
                onDecided={(result, view, declined) => setState({ kind: 'decided', result, view, declined })}
                onTerminalError={(error) => setState({ kind: 'error', error })}
                onRecorded={(view, attempted) => setState(recordedState(view, attempted))}
              />
            </CardContent>
          </Card>
        )}

        {state.kind === 'decided' && (
          <Card>
            <CardHeader>
              <CardTitle className='text-xl'>{t('publicEstimateApproval.thankYou')}</CardTitle>
            </CardHeader>
            <CardContent className='space-y-1 text-sm' role='status'>
              <p className='font-medium'>{state.result.decision === 'APPROVED' ? t('publicEstimateApproval.approved') : t('publicEstimateApproval.declined')}</p>
              <p className='text-slate-600'>
                {state.result.decision === 'APPROVED'
                  ? t('publicEstimateApproval.approvedAt', { date: formatDateTimeInLanguage(state.result.decided_at, instance.language) })
                  : t('publicEstimateApproval.decidedAt', { date: formatDateTimeInLanguage(state.result.decided_at, instance.language) })}
              </p>
              {state.declined.length > 0 && (
                <p className='break-words'>{t('publicEstimateApproval.declinedTasks', { tasks: state.declined.join(', ') })}</p>
              )}
              {state.result.decision === 'APPROVED' && <EstimateApprovedNextSteps token={token} view={state.view} />}
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  )
}
