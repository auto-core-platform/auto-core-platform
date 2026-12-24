import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { CalendarCheck, Check, CheckCircle2, Clock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { buttonVariants } from '@/components/ui/button'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { PublicBookingProfile } from '@/api/public-online-booking'
import { BookingContactFields } from './BookingContactFields'
import { BookingPhoneLink } from './BookingPhoneLink'
import { BookingPrivacyNotice } from './BookingPrivacyNotice'
import { BookingSlotPicker } from './BookingSlotPicker'
import { BookingTypePicker } from './BookingTypePicker'
import { formatDateTime } from '@/lib/format'
import { formatSlotStart } from './slot-helpers'
import { useBookingFlow } from './use-booking-flow'
import type { SlotConflict } from './booking-errors'
import { useFocusFirstError } from './use-booking-issues'

type BookingFlowProps = { slug: string; profile: PublicBookingProfile }
type Flow = ReturnType<typeof useBookingFlow>

const STEPS = ['type', 'slot', 'contact', 'confirm'] as const

/** Index of the step the customer is on; 4 once the booking is done (every step complete). */
function currentStep(flow: Flow): number {
  if (flow.stage === 'done') return STEPS.length
  if (flow.stage === 'code') return 3
  if (!flow.typeId) return 0
  if (!flow.slotStart) return 1
  return 2
}

/** Four labelled segments: Terminart, Termin, Kontakt, Bestätigen. Information only, not navigation. */
function StepProgress({ current }: { current: number }) {
  const { t } = useTranslation('workshop')
  return (
    <ol aria-label={t('publicBooking.progress.aria')} className='grid grid-cols-4 gap-2' data-testid='booking-progress'>
      {STEPS.map((step, index) => {
        const done = index < current
        const active = index === current
        return (
          <li key={step} aria-current={active ? 'step' : undefined} className='min-w-0 space-y-1.5'>
            <span
              aria-hidden='true'
              className={cn('block h-1.5 rounded-full', done || active ? 'bg-primary' : 'bg-muted')}
            />
            <span
              className={cn(
                'flex min-w-0 items-center gap-1 text-xs',
                active ? 'font-semibold text-foreground' : 'text-muted-foreground',
              )}
            >
              {done && <Check aria-hidden='true' className='h-3 w-3 shrink-0 text-primary' />}
              <span className='truncate'>{t(`publicBooking.step.${step}`)}</span>
              {done && <span className='sr-only'>{`, ${t('publicBooking.progress.done')}`}</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** A numbered step of the form, with its heading. */
function StepSection({ index, title, children }: { index: number; title: string; children: ReactNode }) {
  return (
    <section className='space-y-3'>
      <h2 className='flex items-center gap-2 text-base font-semibold'>
        <span
          aria-hidden='true'
          className='flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary'
        >
          {index}
        </span>
        {title}
      </h2>
      {children}
    </section>
  )
}

/**
 * The bottom bar stays pinned to the viewport, above the on-screen keyboard: what is chosen so far, and the primary
 * submit action. At the end of the page it sits in its natural place below the privacy notice.
 */
function BottomBar({
  busy,
  label,
  busyLabel,
  summary,
}: {
  busy: boolean
  label: string
  busyLabel: string
  summary: ReactNode
}) {
  return (
    <div className='sticky bottom-0 z-10 -mx-4 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_12px_-4px_rgb(0_0_0/0.06)] backdrop-blur-sm dark:shadow-none sm:-mx-8 sm:-mb-8 sm:rounded-b-2xl sm:bg-card/95 sm:px-8 sm:pb-4'>
      <div className='flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4'>
        <div role='status' aria-live='polite' className='min-w-0 text-sm' data-testid='booking-summary'>
          {summary}
        </div>
        <button
          type='submit'
          className={cn(buttonVariants(), 'h-11 w-full text-base sm:w-auto sm:min-w-40 sm:px-6')}
          disabled={busy}
        >
          {busy ? busyLabel : label}
        </button>
      </div>
    </div>
  )
}

/** Type and slot chosen so far, one line each; a short hint while nothing is chosen. */
function SelectionSummary({ flow, profile }: { flow: Flow; profile: PublicBookingProfile }) {
  const { t } = useTranslation('workshop')
  const type = profile.appointmentTypes.find((candidate) => candidate.id === flow.typeId)
  if (!type && !flow.slotStart) return <p className='text-muted-foreground'>{t('publicBooking.summary.empty')}</p>
  return (
    <div className='space-y-0.5'>
      {type && (
        <p className='truncate font-medium'>
          {t('publicBooking.summary.type', {
            type: type.name,
            duration: t('publicBooking.duration', { minutes: type.durationMinutes }),
          })}
        </p>
      )}
      <p className={cn('truncate', flow.slotStart ? 'text-foreground' : 'text-muted-foreground')} data-testid='booking-slot-chosen'>
        {flow.slotStart
          ? t('publicBooking.chosen', { slot: formatSlotStart(flow.slotStart, profile.timezone) })
          : t('publicBooking.summary.noSlot')}
      </p>
    </div>
  )
}

function ErrorAlert({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <Alert variant='destructive' role='alert' tabIndex={-1} data-booking-error>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

function DoneCard({ flow, profile }: { flow: Flow; profile: PublicBookingProfile }) {
  const { t } = useTranslation('workshop')
  const type = profile.appointmentTypes.find((candidate) => candidate.id === flow.typeId)
  const hold = flow.hold
  if (!hold) return null
  return (
    <section data-testid='booking-done' className='space-y-5 py-4 text-center'>
      <span className='mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary'>
        <CheckCircle2 aria-hidden='true' className='h-9 w-9' />
      </span>
      <div className='space-y-1'>
        <h2 className='text-xl font-semibold'>{t('publicBooking.done.title')}</h2>
        <p className='text-sm text-muted-foreground'>{t('publicBooking.done.pending')}</p>
      </div>
      <div className='space-y-2 rounded-xl border bg-card p-4 text-left text-sm'>
        <p className='flex items-start gap-2 font-medium'>
          <CalendarCheck aria-hidden='true' className='mt-0.5 h-4 w-4 shrink-0 text-primary' />
          <span className='min-w-0 break-words'>
            {t('publicBooking.done.slot', {
              slot: formatSlotStart(hold.slotStartAt, profile.timezone),
              type: type?.name ?? '',
            })}
          </span>
        </p>
        <p className='flex items-start gap-2 text-muted-foreground'>
          <Clock aria-hidden='true' className='mt-0.5 h-4 w-4 shrink-0' />
          <span className='min-w-0'>
            {t('publicBooking.done.holdUntil', {
              date: formatDateTime(hold.holdExpiresAt, {
                timeZone: profile.timezone,
              }),
            })}
          </span>
        </p>
      </div>
      <p className='text-sm text-muted-foreground'>{t('publicBooking.done.thanks', { name: profile.workshopName })}</p>
    </section>
  )
}

/** Says why the chosen slot is gone and brings the calendar below it into view (the submit bar is pinned). */
function SlotConflictAlert({ conflict }: { conflict: SlotConflict }) {
  const { t } = useTranslation('workshop')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'start' })
  }, [])
  return (
    <Alert ref={ref} role='alert' className='scroll-mt-12'>
      <AlertDescription>
        {conflict === 'dayFull' ? t('publicBooking.dayFull') : t('publicBooking.slotTaken')}
      </AlertDescription>
    </Alert>
  )
}

function SlotSection({ flow, profile, index }: { flow: Flow; profile: PublicBookingProfile; index: number }) {
  const { t } = useTranslation('workshop')
  return (
    <StepSection index={index} title={flow.conflict ? t('publicBooking.nextSlots') : t('publicBooking.step.slot')}>
      {flow.conflict && <SlotConflictAlert conflict={flow.conflict} />}
      <div
        role='group'
        aria-label={t('publicBooking.step.slot')}
        tabIndex={-1}
        className='space-y-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        {...fieldInvalidProps('booking-slot-error', flow.fieldErrors.slot)}
      >
        <FieldError id='booking-slot-error' message={flow.fieldErrors.slot} />
        <BookingSlotPicker
          state={flow.slots.state}
          range={flow.slots.range}
          now={flow.slots.now}
          timezone={profile.timezone}
          selected={flow.slotStart}
          onSelect={flow.chooseSlot}
          onRetry={flow.slots.retry}
        />
      </div>
    </StepSection>
  )
}

function CodeActions({ flow }: { flow: Flow }) {
  const { t } = useTranslation('workshop')
  const linkClass = cn(buttonVariants({ variant: 'link' }), 'h-auto min-h-11 justify-start px-0')
  return (
    <div className='flex flex-wrap items-center gap-x-5 gap-y-1'>
      <button type='button' className={linkClass} disabled={flow.busy || flow.resending} onClick={() => void flow.resendCode()}>
        {flow.resending ? t('publicBooking.resending') : t('publicBooking.resendCode')}
      </button>
      <button type='button' className={linkClass} disabled={flow.busy || flow.resending} onClick={flow.changeEmail}>
        {t('publicBooking.changeEmail')}
      </button>
    </div>
  )
}

function BookingStepForm({
  busy,
  attempt,
  onSubmit,
  children,
}: {
  busy: boolean
  attempt: number
  onSubmit: () => Promise<void>
  children: ReactNode
}) {
  const formRef = useFocusFirstError(attempt)
  return (
    <form
      ref={formRef}
      noValidate
      className='space-y-6'
      onSubmit={(event) => {
        event.preventDefault()
        if (busy) return
        void onSubmit()
      }}
    >
      {children}
    </form>
  )
}

function CodeStep({ flow, profile }: { flow: Flow; profile: PublicBookingProfile }) {
  const { t } = useTranslation('workshop')
  return (
    <BookingStepForm busy={flow.busy} attempt={flow.attempt} onSubmit={flow.verify}>
      <StepSection index={4} title={t('publicBooking.codeTitle')}>
        <p className='text-sm text-muted-foreground'>
          {t('publicBooking.codeSent', { email: flow.contact.email.trim() })}
        </p>
        <div className='space-y-1.5'>
          <Label htmlFor='booking-code'>{t('publicBooking.fields.code')}</Label>
          <Input
            id='booking-code'
            inputMode='numeric'
            autoComplete='one-time-code'
            autoCorrect='off'
            autoCapitalize='none'
            spellCheck={false}
            enterKeyHint='done'
            aria-required='true'
            maxLength={6}
            value={flow.code}
            onChange={(event) => flow.setCode(event.target.value.replace(/\D/g, ''))}
            className='h-14 max-w-56 bg-card aria-invalid:border-destructive text-center font-mono text-2xl tracking-[0.4em] md:text-2xl'
            {...fieldInvalidProps('booking-code-error', flow.fieldErrors.code)}
          />
          <FieldError id='booking-code-error' message={flow.fieldErrors.code} />
        </div>
        <p className='text-sm text-muted-foreground'>{t('publicBooking.codeSpamHint')}</p>
        {flow.resent && (
          <p role='status' className='text-sm text-muted-foreground' data-testid='booking-code-resent'>
            {t('publicBooking.resendDone')}
          </p>
        )}
        <CodeActions flow={flow} />
      </StepSection>
      {(flow.conflict || !flow.slotStart) && <SlotSection flow={flow} profile={profile} index={2} />}
      <ErrorAlert message={flow.error} />
      <BottomBar
        busy={flow.busy}
        label={t('publicBooking.verify')}
        busyLabel={t('publicBooking.verifying')}
        summary={<SelectionSummary flow={flow} profile={profile} />}
      />
    </BookingStepForm>
  )
}

function FormStep({ flow, profile }: { flow: Flow; profile: PublicBookingProfile }) {
  const { t } = useTranslation('workshop')
  return (
    <BookingStepForm busy={flow.busy} attempt={flow.attempt} onSubmit={flow.submit}>
      <StepSection index={1} title={t('publicBooking.step.type')}>
        <BookingTypePicker
          types={profile.appointmentTypes}
          value={flow.typeId}
          error={flow.fieldErrors.type}
          onChange={flow.chooseType}
        />
      </StepSection>
      <SlotSection flow={flow} profile={profile} index={2} />
      <StepSection index={3} title={t('publicBooking.step.contact')}>
        <BookingContactFields values={flow.contact} errors={flow.fieldErrors} onChange={flow.setContact} />
      </StepSection>
      <BookingPrivacyNotice profile={profile} />
      <ErrorAlert message={flow.error} />
      <BottomBar
        busy={flow.busy}
        label={t('publicBooking.submit')}
        busyLabel={t('publicBooking.submitting')}
        summary={<SelectionSummary flow={flow} profile={profile} />}
      />
    </BookingStepForm>
  )
}

/** Without outgoing mail the code never arrives, so the page says so instead of promising "Code sent". */
function EmailUnavailableNotice({ phone }: { phone: string | null }) {
  const { t } = useTranslation('workshop')
  const hasPhone = Boolean(phone?.trim())
  return (
    <Alert data-testid='booking-email-unavailable'>
      <AlertTitle>{t('publicBooking.emailUnavailable.title')}</AlertTitle>
      <AlertDescription>
        <p>{t('publicBooking.emailUnavailable.body')}</p>
        {hasPhone && (
          <p className='flex flex-wrap items-center gap-x-2'>
            {t('publicBooking.emailUnavailable.callUs')}
            <BookingPhoneLink phone={phone} />
          </p>
        )}
      </AlertDescription>
    </Alert>
  )
}

/** The whole customer flow of /book/<slug>: progress, the steps, the pinned summary bar, then the success screen. */
export function BookingFlow({ slug, profile }: BookingFlowProps) {
  const flow = useBookingFlow(slug, profile)
  if (!profile.emailDeliveryAvailable) return <EmailUnavailableNotice phone={profile.phone} />
  return (
    <div className='space-y-6'>
      <StepProgress current={currentStep(flow)} />
      {flow.stage === 'done' && <DoneCard flow={flow} profile={profile} />}
      {flow.stage === 'form' && <FormStep flow={flow} profile={profile} />}
      {flow.stage === 'code' && <CodeStep flow={flow} profile={profile} />}
    </div>
  )
}
