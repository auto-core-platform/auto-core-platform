import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import type { UiLanguage } from '@/lib/i18n/constants'
import { ensureMeta } from './ensure-meta'
import { DeclineReasonFields, type DeclineReasonValue } from '@/components/public-estimate/DeclineReasonFields'
import { QuestionForm } from '@/components/public-estimate/QuestionForm'
import { LinkError } from '@/components/public-estimate/LinkError'
import { WorkshopCallButton } from '@/components/public-estimate/WorkshopCallButton'
import { PageLoader } from '@/components/ui/PageLoader'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  PublicEstimateApprovalError,
  fetchPublicEstimate,
  publicTyrePhotoUrl,
} from '@/api/public-estimate-approvals'
import type { PublicEstimateDecisionResult, PublicEstimateView, PublicTyreReportView } from '@/api/public-estimate-approvals'
import { TyreReport, type TyreReportMeasurement } from '@/features/tyre-report/TyreReport'
import { formatCurrency, formatDateTimeInLanguage, formatNumber } from '@/lib/format'
import {
  OrderSummary,
  OrdererNameFields,
  RemoteOnlyNotice,
  fullName,
  isCompleteName,
  proposedName,
} from './estimate-order'
import { useEstimateDecision } from './use-estimate-decision'
import { LanguageSwitch, showPageLanguage } from './public-estimate-language'
import { PublicEstimateLegalText } from './PublicEstimateLegalText'
import { EstimateApprovedNextSteps } from './EstimateApprovedNextSteps'
import { isTerminal } from './public-estimate-recovery'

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

const formatMoney = (value: string) => formatCurrency(Number(value))
const formatQuantity = (value: string) => formatNumber(Number(value), { maximumFractionDigits: 3 })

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

function PublicLineDiscount({ percent, amount }: { percent?: string; amount?: string }) {
  const { t } = useTranslation('workshop')
  if (!amount) return null
  return (
    <p className='text-xs font-medium text-emerald-700'>
      {percent
        ? t('publicEstimateApproval.lineDiscountPercent', { percent: formatQuantity(percent), amount: formatMoney(amount) })
        : t('publicEstimateApproval.lineDiscountAmount', { amount: formatMoney(amount) })}
    </p>
  )
}

function EstimateSummary({ token, view }: { token: string; view: PublicEstimateView }) {
  // While the decision form is open, its legal text already states "kostenlos" and "Gültig bis" (AUT-1935).
  const { t } = useTranslation('workshop')
  const { document: doc, seller, customer, vehicle, order, lines, totals, tyre_report } = view
  const showGross = doc.price_display === 'GROSS'
  const lineQuantity = (line: { type: string; quantity: string; unit_price: string; is_fixed_price?: boolean }) => {
    if (line.is_fixed_price) {
      const label = Number(line.unit_price) === 0 ? 'publicEstimateApproval.lineFreeOfCharge' : 'publicEstimateApproval.lineFixedPrice'
      return `${formatQuantity(line.quantity)} (${t(label)})`
    }
    return line.type === 'LABOR'
      ? `${formatQuantity(line.quantity)} ${t('publicEstimateApproval.hoursUnit')}`
      : formatQuantity(line.quantity)
  }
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
        {order.odometer != null && order.odometer > 0 && ` · ${formatQuantity(String(order.odometer))} km`}
      </p>

      {doc.free_of_charge && view.decision && <p className='text-sm text-slate-600'>{t('publicEstimateApproval.freeOfCharge')}</p>}

      {tyreReportProps && (
        <section className='rounded-md border bg-white p-4'>
          <TyreReport measurement={tyreReportProps.measurement} mediaUrls={tyreReportProps.mediaUrls} />
        </section>
      )}

      <ul className='divide-y rounded-md border bg-white' aria-label={t('publicEstimateApproval.lineItemsAria')}>
        {lines.map((line, index) => (
          <li key={`${line.item_no}-${index}`} className='flex items-start justify-between gap-3 p-3 text-sm'>
            <div className='min-w-0'>
              <p className='break-words font-medium'>{line.description}</p>
              <p className='text-xs text-slate-500'>
                {showGross
                  ? lineQuantity(line)
                  : `${lineQuantity(line)} × ${formatMoney(line.unit_price)} ${t('publicEstimateApproval.net')}`}
              </p>
              <PublicLineDiscount percent={line.discount_percent} amount={line.discount_amount} />
            </div>
            <span className='shrink-0 tabular-nums'>{formatMoney(showGross ? line.gross : line.net)}</span>
          </li>
        ))}
      </ul>

      <dl className='space-y-1 text-sm'>
        <div className='flex justify-between gap-3'>
          <dt>{t('publicEstimateApproval.totalNet')}</dt>
          <dd className='tabular-nums'>{formatMoney(totals.total_net)}</dd>
        </div>
        <div className='flex justify-between gap-3'>
          <dt>{t('publicEstimateApproval.tax')}</dt>
          <dd className='tabular-nums'>{formatMoney(totals.total_tax)}</dd>
        </div>
        {totals.rounding_amount && (
          <div className='flex justify-between gap-3'>
            <dt>{t('publicEstimateApproval.rounding')}</dt>
            <dd className='tabular-nums'>{formatMoney(totals.rounding_amount)}</dd>
          </div>
        )}
        <div className='flex justify-between gap-3 text-base font-semibold'>
          <dt>{t('publicEstimateApproval.totalGross')}</dt>
          <dd className='tabular-nums'>{formatMoney(totals.total_gross)}</dd>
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
  state: { legalAccepted: boolean; b2cAccepted: boolean; nameComplete: boolean },
): string[] {
  const items: string[] = []
  if (!state.legalAccepted) items.push(t('publicEstimateApproval.missingLegal'))
  if (!state.b2cAccepted) items.push(t('publicEstimateApproval.missingB2c'))
  if (!state.nameComplete) items.push(t('publicEstimateApproval.missingName'))
  return items
}

/** Tells the customer what keeps the order button disabled; renders nothing once nothing is missing. */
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
  onDecided: (result: PublicEstimateDecisionResult) => void
  onTerminalError: (error: unknown) => void
  /** A failed call turned out to have an answer on record; `attempted` is what was just tapped. */
  onRecorded: (view: PublicEstimateView, attempted: 'APPROVE' | 'DECLINE') => void
}

/** The order itself: confirmations, name, statement with price and the button. */
function OrderForm({
  view,
  submitting,
  ordering,
  alert,
  onOrder,
}: {
  view: PublicEstimateView
  submitting: boolean
  ordering: boolean
  alert: ReactNode
  onOrder: (typedFullName: string) => void
}) {
  const { t } = useTranslation('workshop')
  const [legalAccepted, setLegalAccepted] = useState(false)
  const [b2cAccepted, setB2cAccepted] = useState(false)
  const [name, setName] = useState(() => proposedName(view.customer))

  // Draft wording, pending lawyer sign-off (ADR-0025 §7): the confirmation labels may change.
  const nameComplete = isCompleteName(name)
  const canApprove = legalAccepted && b2cAccepted && nameComplete && !submitting
  const missing = missingItems(t, { legalAccepted, b2cAccepted, nameComplete })

  return (
    <>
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
        <OrdererNameFields name={name} disabled={submitting} onChange={setName} />
      </div>

      {alert}

      <div className='flex flex-col gap-2'>
        <OrderSummary view={view} />
        <Button
          className='min-h-11 w-full'
          disabled={!canApprove}
          aria-describedby={missing.length > 0 ? 'approval-missing approval-order-summary' : 'approval-order-summary'}
          onClick={() => onOrder(fullName(name))}
        >
          {ordering ? <Loader2 className='mr-2 h-4 w-4 animate-spin' /> : null}
          {t('publicEstimateApproval.approve')}
        </Button>
        <MissingHint items={missing} />
      </div>
    </>
  )
}

/** Declining takes a second, confirming click, with an optional reason (AUT-3887). */
function DeclineControls({
  confirming,
  submitting,
  reason,
  onReason,
  onConfirming,
  onDecline,
}: {
  confirming: boolean
  submitting: boolean
  reason: DeclineReasonValue
  onReason: (reason: DeclineReasonValue) => void
  onConfirming: (confirming: boolean) => void
  onDecline: () => void
}) {
  const { t } = useTranslation('workshop')
  if (!confirming) {
    return (
      <Button variant='outline' className='min-h-11 w-full' disabled={submitting} onClick={() => onConfirming(true)}>
        {t('publicEstimateApproval.decline')}
      </Button>
    )
  }
  return (
    <div className='space-y-2 rounded-md border p-3'>
      <p className='text-sm'>{t('publicEstimateApproval.declineConfirm')}</p>
      <DeclineReasonFields value={reason} disabled={submitting} onChange={onReason} />
      <div className='flex flex-col gap-2 sm:flex-row'>
        <Button variant='destructive' className='min-h-11' disabled={submitting} onClick={onDecline}>
          {t('publicEstimateApproval.declineYes')}
        </Button>
        <Button variant='outline' className='min-h-11' disabled={submitting} onClick={() => onConfirming(false)}>
          {t('publicEstimateApproval.back')}
        </Button>
      </div>
    </div>
  )
}

/** Only what the customer filled in is sent. */
function declineFields({ reason, comment }: DeclineReasonValue) {
  const text = comment.trim()
  return { ...(reason ? { decline_reason: reason } : {}), ...(text ? { decline_comment: text } : {}) }
}

function DecisionForm({ token, view, onDecided, onTerminalError, onRecorded }: DecisionFormProps) {
  const { t, i18n: instance } = useTranslation('workshop')
  const legalLanguage = instance.language === 'en' ? 'en' : 'de'
  const [confirmingDecline, setConfirmingDecline] = useState(false)
  const [declineReason, setDeclineReason] = useState<DeclineReasonValue>({ reason: null, comment: '' })
  const { submit, submitting, error, refusedRemote } = useEstimateDecision({
    token,
    describeStatus: (failure) => errorMessageForStatus((failure as PublicEstimateApprovalError).status),
    onDecided,
    onTerminalError,
    onRecorded,
    onRefused: () => setConfirmingDecline(false),
  })
  const alert = error ? (
    <Alert variant='destructive'>
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  ) : null

  const order = (typedFullName: string) =>
    void submit({
      decision: 'APPROVE',
      typed_full_name: typedFullName,
      legal_blocks_accepted: true,
      b2c_declaration_accepted: true,
      legal_language: legalLanguage,
    })
  const decline = () =>
    void submit({
      decision: 'DECLINE',
      legal_blocks_accepted: false,
      b2c_declaration_accepted: false,
      legal_language: legalLanguage,
      ...declineFields(declineReason),
    })

  return (
    <section className='space-y-4' aria-label={t('publicEstimateApproval.decisionSectionAria')}>
      <PublicEstimateLegalText view={view} />

      {refusedRemote || view.online_order_available === false ? (
        <>
          <RemoteOnlyNotice seller={view.seller} />
          {alert}
        </>
      ) : (
        <OrderForm
          view={view}
          submitting={submitting}
          ordering={submitting && !confirmingDecline}
          alert={alert}
          onOrder={order}
        />
      )}

      <DeclineControls
        confirming={confirmingDecline}
        submitting={submitting}
        reason={declineReason}
        onReason={setDeclineReason}
        onConfirming={setConfirmingDecline}
        onDecline={decline}
      />
    </section>
  )
}

/** The thank-you card right after the click. */
function DecidedCard({
  token,
  view,
  result,
}: {
  token: string
  view: PublicEstimateView
  result: PublicEstimateDecisionResult
}) {
  const { t, i18n: instance } = useTranslation('workshop')
  const ordered = result.decision === 'APPROVED'
  const date = formatDateTimeInLanguage(result.decided_at, instance.language)
  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-xl'>
          {ordered ? t('publicEstimateApproval.thankYouOrdered') : t('publicEstimateApproval.thankYou')}
        </CardTitle>
      </CardHeader>
      <CardContent className='space-y-1 text-sm' role='status'>
        <p className='font-medium'>{ordered ? t('publicEstimateApproval.approved') : t('publicEstimateApproval.declined')}</p>
        <p className='text-slate-600'>
          {ordered
            ? t('publicEstimateApproval.approvedAt', { date })
            : t('publicEstimateApproval.decidedAt', { date })}
        </p>
        {result.confirmation_email && (
          <p className='break-words'>
            {t('publicEstimateApproval.confirmationSent', { email: result.confirmation_email })}
          </p>
        )}
        {ordered ? (
          <EstimateApprovedNextSteps token={token} view={view} />
        ) : (
          <WorkshopCallButton phone={view.workshop_phone ?? null} />
        )}
      </CardContent>
    </Card>
  )
}

type PageState =
  | { kind: 'loading' }
  | { kind: 'error'; error: unknown }
  | { kind: 'view'; view: PublicEstimateView; keptEarlier?: boolean }
  | { kind: 'decided'; result: PublicEstimateDecisionResult; view: PublicEstimateView }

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

/** The estimate behind a readable link: the recorded answer, or the decision and question forms. */
function OpenEstimateCard({
  token,
  view,
  keptEarlier,
  onDecided,
  onTerminalError,
  onRecorded,
}: Pick<DecisionFormProps, 'token' | 'view' | 'onDecided' | 'onTerminalError' | 'onRecorded'> & {
  keptEarlier?: boolean
}) {
  const { t } = useTranslation('workshop')
  return (
    <Card>
      <CardHeader className='space-y-1'>
        <CardTitle className='text-xl break-words'>
          {t('publicEstimateApproval.estimateTitle', { number: view.document.estimate_number })}
        </CardTitle>
        <p className='text-sm text-slate-500'>{t('publicEstimateApproval.version', { version: view.document.version })}</p>
      </CardHeader>
      <CardContent className='space-y-5'>
        {/* An approved estimate has its own call link in the next steps (AUT-3882). */}
        {view.decision?.decision !== 'APPROVED' && <WorkshopCallButton phone={view.workshop_phone ?? null} />}
        {view.decision && <RecordedDecision decision={view.decision} keptEarlier={keptEarlier} />}
        {view.decision?.decision === 'APPROVED' && <EstimateApprovedNextSteps token={token} view={view} />}
        <EstimateSummary token={token} view={view} />
        {!view.decision && (
          <>
            <DecisionForm
              token={token}
              view={view}
              onDecided={onDecided}
              onTerminalError={onTerminalError}
              onRecorded={onRecorded}
            />
            <QuestionForm
              token={token}
              describeError={describeError}
              onTerminalError={(error) => {
                if (isTerminal(error)) onTerminalError(error)
              }}
            />
          </>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * Public approval page for a sent Kostenvoranschlag. It renders outside AuthProvider and the app shell and
 * has no link into the app. The token is read once per mount, and the page refetches only after a failed decision.
 */
export function PublicEstimateApprovalPage({ token, errorLanguage }: PublicEstimateApprovalPageProps) {
  const { t } = useTranslation('workshop')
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
          <LinkError token={token} message={describeError(state.error)} />
        )}

        {state.kind === 'view' && (
          <OpenEstimateCard
            token={token}
            view={state.view}
            keptEarlier={state.keptEarlier}
            onDecided={(result) => setState({ kind: 'decided', result, view: state.view })}
            onTerminalError={(error) => setState({ kind: 'error', error })}
            onRecorded={(view, attempted) => setState(recordedState(view, attempted))}
          />
        )}

        {state.kind === 'decided' && <DecidedCard token={token} view={state.view} result={state.result} />}
      </div>
    </main>
  )
}
