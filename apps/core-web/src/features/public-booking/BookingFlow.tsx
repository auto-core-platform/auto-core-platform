import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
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

type BookingFlowProps = { slug: string; profile: PublicBookingProfile }
type Flow = ReturnType<typeof useBookingFlow>

/** The submit bar stays pinned to the bottom of the viewport, above the on-screen keyboard. */
function PinnedAction({
  busy,
  label,
  busyLabel,
  summary,
  onClick,
}: {
  busy: boolean
  label: string
  busyLabel: string
  /** Short line above the button, e.g. the chosen slot. */
  summary?: string | null
  onClick: () => void
}) {
  return (
    <div className='sticky bottom-0 -mx-4 border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]'>
      {summary && (
        <p role='status' aria-live='polite' className='mb-2 text-sm font-medium' data-testid='booking-slot-chosen'>
          {summary}
        </p>
      )}
      <button type='button' className={cn(buttonVariants(), 'w-full')} disabled={busy} onClick={onClick}>
        {busy ? busyLabel : label}
      </button>
    </div>
  )
}

function ErrorAlert({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <Alert variant='destructive' role='alert'>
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
    <Card data-testid='booking-done'>
      <CardHeader>
        <CardTitle className='text-lg'>{t('publicBooking.done.title')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-1 text-sm'>
        <p className='font-medium'>
          {t('publicBooking.done.slot', {
            slot: formatSlotStart(hold.slotStartAt, profile.timezone),
            type: type?.name ?? '',
          })}
        </p>
        <p>{t('publicBooking.done.pending')}</p>
        <p className='text-muted-foreground'>
          {t('publicBooking.done.holdUntil', {
            date: formatDateTime(hold.holdExpiresAt, {
              timeZone: profile.timezone,
            }),
          })}
        </p>
      </CardContent>
    </Card>
  )
}

function SlotSection({ flow, profile }: { flow: Flow; profile: PublicBookingProfile }) {
  const { t } = useTranslation('workshop')
  return (
    <section className='space-y-2'>
      <h2 className='text-sm font-semibold'>
        {flow.slotTaken ? t('publicBooking.nextSlots') : t('publicBooking.step.slot')}
      </h2>
      {flow.slotTaken && (
        <Alert role='alert'>
          <AlertDescription>{t('publicBooking.slotTaken')}</AlertDescription>
        </Alert>
      )}
      <BookingSlotPicker
        state={flow.slots.state}
        window={flow.slots.window}
        timezone={profile.timezone}
        selected={flow.slotStart}
        onSelect={flow.chooseSlot}
        onPage={flow.changePage}
      />
    </section>
  )
}

function CodeActions({ flow }: { flow: Flow }) {
  const { t } = useTranslation('workshop')
  const linkClass = cn(buttonVariants({ variant: 'link' }), 'h-auto min-h-11 justify-start px-0')
  return (
    <div className='flex flex-col items-start'>
      <button type='button' className={linkClass} disabled={flow.busy || flow.resending} onClick={() => void flow.resendCode()}>
        {flow.resending ? t('publicBooking.resending') : t('publicBooking.resendCode')}
      </button>
      <button type='button' className={linkClass} disabled={flow.busy || flow.resending} onClick={flow.changeEmail}>
        {t('publicBooking.changeEmail')}
      </button>
    </div>
  )
}

function CodeStep({ flow, profile }: { flow: Flow; profile: PublicBookingProfile }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <section className='space-y-2'>
        <h2 className='text-sm font-semibold'>{t('publicBooking.codeTitle')}</h2>
        <p className='text-sm text-muted-foreground'>
          {t('publicBooking.codeSent', { email: flow.contact.email.trim() })}
        </p>
        <div className='space-y-1'>
          <Label htmlFor='booking-code'>{t('publicBooking.fields.code')}</Label>
          <Input
            id='booking-code'
            inputMode='numeric'
            autoComplete='one-time-code'
            maxLength={6}
            value={flow.code}
            onChange={(event) => flow.setCode(event.target.value.replace(/\D/g, ''))}
          />
        </div>
        <p className='text-sm text-muted-foreground'>{t('publicBooking.codeSpamHint')}</p>
        {flow.resent && (
          <p role='status' className='text-sm text-muted-foreground' data-testid='booking-code-resent'>
            {t('publicBooking.resendDone')}
          </p>
        )}
        <CodeActions flow={flow} />
        {flow.slotStart && (
          <p className='text-sm font-medium'>
            {t('publicBooking.chosen', {
              slot: formatSlotStart(flow.slotStart, profile.timezone),
            })}
          </p>
        )}
      </section>
      {(flow.slotTaken || !flow.slotStart) && <SlotSection flow={flow} profile={profile} />}
      <ErrorAlert message={flow.error} />
      <PinnedAction
        busy={flow.busy}
        label={t('publicBooking.verify')}
        busyLabel={t('publicBooking.verifying')}
        onClick={() => void flow.verify()}
      />
    </>
  )
}

function FormStep({ flow, profile }: { flow: Flow; profile: PublicBookingProfile }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <section className='space-y-2'>
        <h2 className='text-sm font-semibold'>{t('publicBooking.step.type')}</h2>
        <BookingTypePicker types={profile.appointmentTypes} value={flow.typeId} onChange={flow.chooseType} />
      </section>
      <SlotSection flow={flow} profile={profile} />
      <section className='space-y-2'>
        <h2 className='text-sm font-semibold'>{t('publicBooking.step.contact')}</h2>
        <BookingContactFields values={flow.contact} onChange={flow.setContact} />
      </section>
      <BookingPrivacyNotice profile={profile} />
      <ErrorAlert message={flow.error} />
      <PinnedAction
        busy={flow.busy}
        label={t('publicBooking.submit')}
        busyLabel={t('publicBooking.submitting')}
        summary={
          flow.slotStart ? t('publicBooking.chosen', { slot: formatSlotStart(flow.slotStart, profile.timezone) }) : null
        }
        onClick={() => void flow.submit()}
      />
    </>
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

/** The whole customer flow of /book/<slug>. */
export function BookingFlow({ slug, profile }: BookingFlowProps) {
  const flow = useBookingFlow(slug, profile)
  if (!profile.emailDeliveryAvailable) return <EmailUnavailableNotice phone={profile.phone} />
  if (flow.stage === 'done') return <DoneCard flow={flow} profile={profile} />
  return (
    <div className='space-y-5'>
      {flow.stage === 'form' ? <FormStep flow={flow} profile={profile} /> : <CodeStep flow={flow} profile={profile} />}
    </div>
  )
}
