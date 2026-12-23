import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ConsentErrorState } from '@/components/customers/ConsentErrorState'
import { useIsMobile } from '@/hooks/use-mobile'
import { formatDateTime } from '@/lib/format'
import { formatStatusLabel, translateEnumWithGenericFallback } from '@/lib/i18n'
import type { CommunicationEventSummary, useCustomerCommunicationHistory } from '@/api/customer-consent'
import type { PrivacyControllerState } from '@/api/customer-privacy-declarations'
import type { ConsentLegalEntityOption } from './customer-consent-controller'
import { Textarea } from '@/components/ui/textarea'
import { ConsentPreferencesMatrix, type ConsentPreferenceRow } from './consent-preferences-matrix'
import { TimelineEventDetail, TimelineReceiptDetail, TimelineReceiptTime } from './privacy/ConsentTimelineParts'
import { buildConsentTimeline, type TimelineEntry } from './privacy/privacy-declaration-view'

export const MARKETING_PURPOSES = new Set([
  'PICKERL_REMINDER',
  'SERVICE_REMINDER',
  'REVIEW_REQUEST',
  'SEASONAL_OFFERS',
  'NEWSLETTER',
])

type HistoryEvents = ReturnType<typeof useCustomerCommunicationHistory>['data']

export function ConsentControllerSelect({
  value,
  options,
  onValueChange,
}: {
  value: string | undefined
  options: readonly ConsentLegalEntityOption[]
  onValueChange: (value: string) => void
}) {
  const { t } = useTranslation('customers')

  return (
    <div className='flex flex-col gap-1.5 sm:max-w-xs'>
      <Label htmlFor='consent-controller-select'>{t('consent.controller')}</Label>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger id='consent-controller-select' aria-label={t('consent.controller')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function PurposeSelect({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  useTranslation('enums')
  return (
    <select
      id={id}
      className='flex h-9 w-full rounded-md border border-input bg-background px-3 text-base md:text-sm'
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {Array.from(MARKETING_PURPOSES).map((purpose) => (
        <option key={purpose} value={purpose}>
          {translateEnumWithGenericFallback('consentPurpose', purpose)}
        </option>
      ))}
    </select>
  )
}

type TimelineContext = { customerId: string; state: PrivacyControllerState | undefined }

function ConsentHistoryMobileList({ timeline, context }: { timeline: TimelineEntry[]; context: TimelineContext }) {
  const { t } = useTranslation('customers')
  useTranslation('enums')

  return (
    <div data-testid='consent-history-mobile-list' className='rounded-md border border-border'>
      <div className='grid grid-cols-2 gap-x-4 border-b border-border px-3 py-2 text-xs font-medium text-muted-foreground'>
        <span>{t('consent.status')}</span>
        <span>{t('consent.recorded')}</span>
      </div>
      <ul className='divide-y divide-border'>
        {timeline.map((entry) =>
          entry.kind === 'receipt' ? (
            <li key={entry.id} className='space-y-1.5 px-3 py-2.5 text-sm'>
              <div className='text-xs text-foreground'>
                <TimelineReceiptTime receipt={entry.receipt} />
              </div>
              <TimelineReceiptDetail customerId={context.customerId} state={context.state} receipt={entry.receipt} />
            </li>
          ) : (
            <li key={entry.id} className='space-y-1.5 px-3 py-2.5 text-sm'>
              <div className='flex items-baseline justify-between gap-2'>
                <span className='font-medium text-foreground'>
                  {translateEnumWithGenericFallback('consentPurpose', entry.event.purpose)}
                </span>
                <span className='text-xs text-muted-foreground'>
                  {translateEnumWithGenericFallback('consentChannel', entry.event.channel)}
                </span>
              </div>
              <div className='grid grid-cols-2 gap-x-4 text-xs text-foreground'>
                <span>{formatStatusLabel(entry.event.status)}</span>
                <span>{formatDateTime(entry.event.recorded_at)}</span>
              </div>
              <TimelineEventDetail event={entry.event} />
            </li>
          ),
        )}
      </ul>
    </div>
  )
}

function HistoryBody({
  history,
  receipts,
  context,
  loading,
  isError,
  error,
  onRetry,
}: {
  history: HistoryEvents
  receipts: PrivacyControllerState['receipts']
  context: TimelineContext
  loading: boolean
  isError?: boolean
  error?: unknown
  onRetry?: () => void
}) {
  const { t } = useTranslation('customers')
  const { t: tCommon } = useTranslation('common')
  const isMobile = useIsMobile()
  useTranslation('enums')

  if (loading) {
    return (
      <div role='status' aria-busy='true'>
        <span className='sr-only'>{tCommon('shell.loading')}</span>
        <Skeleton className='h-4 w-full max-w-40' />
      </div>
    )
  }
  if (isError && onRetry) {
    return <ConsentErrorState error={error} onRetry={onRetry} />
  }
  const timeline = buildConsentTimeline(history ?? [], receipts)
  if (timeline.length === 0) {
    return <p className='text-sm text-muted-foreground'>{t('consent.emptyHistory')}</p>
  }

  if (isMobile) {
    return <ConsentHistoryMobileList timeline={timeline} context={context} />
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('consent.channel')}</TableHead>
          <TableHead>{t('consent.purpose')}</TableHead>
          <TableHead>{t('consent.status')}</TableHead>
          <TableHead>{t('consent.recorded')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {timeline.map((entry) =>
          entry.kind === 'receipt' ? (
            <TableRow key={entry.id}>
              <TableCell colSpan={3}>
                <TimelineReceiptDetail customerId={context.customerId} state={context.state} receipt={entry.receipt} />
              </TableCell>
              <TableCell>
                <TimelineReceiptTime receipt={entry.receipt} />
              </TableCell>
            </TableRow>
          ) : (
            <EventRow key={entry.id} event={entry.event} />
          ),
        )}
      </TableBody>
    </Table>
  )
}

function EventRow({ event }: { event: CommunicationEventSummary }) {
  return (
    <TableRow>
      <TableCell>{translateEnumWithGenericFallback('consentChannel', event.channel)}</TableCell>
      <TableCell>
        {translateEnumWithGenericFallback('consentPurpose', event.purpose)}
        <TimelineEventDetail event={event} />
      </TableCell>
      <TableCell>{formatStatusLabel(event.status)}</TableCell>
      <TableCell>{formatDateTime(event.recorded_at)}</TableCell>
    </TableRow>
  )
}

export function ConsentPreferencesContent({
  preferences,
  isError,
  error,
  onRetry,
  actions,
  sources,
}: {
  preferences: {
    revision: number
    preferences: ConsentPreferenceRow[]
  } | undefined
  isError: boolean
  error: unknown
  onRetry: () => void
  actions: React.ReactNode
  /** Source lines under the matrix ("Unterschrift (autosign)" with the link to the proof). */
  sources?: React.ReactNode
}) {
  if (isError) {
    return <ConsentErrorState error={error} onRetry={onRetry} />
  }

  const marketingRows =
    preferences?.preferences.filter((row) => MARKETING_PURPOSES.has(row.purpose)) ?? []

  return (
    <>
      {actions}
      <ConsentPreferencesMatrix rows={marketingRows} />
      {sources}
    </>
  )
}

export function ConsentHistoryCard({
  history,
  receipts = [],
  customerId,
  privacyState,
  loading,
  isError,
  error,
  onRetry,
}: {
  history: HistoryEvents
  /** Receipts of the controller's privacy declarations; merged into the ledger order. */
  receipts?: PrivacyControllerState['receipts']
  customerId: string
  privacyState?: PrivacyControllerState
  loading: boolean
  isError?: boolean
  error?: unknown
  onRetry?: () => void
}) {
  const { t } = useTranslation('customers')

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('consent.historyTitle')}</CardTitle>
      </CardHeader>
      <CardContent>
        <HistoryBody
          history={history}
          receipts={receipts}
          context={{ customerId, state: privacyState }}
          loading={loading}
          isError={isError}
          error={error}
          onRetry={onRetry}
        />
      </CardContent>
    </Card>
  )
}

type GrantDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  purpose: string
  onPurposeChange: (value: string) => void
  textSnapshot: string
  onTextSnapshotChange: (value: string) => void
  pending: boolean
  onConfirm: () => void
}

export function ConsentGrantDialog(props: GrantDialogProps) {
  const { t } = useTranslation('customers')

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('consent.grantDialogTitle')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-3'>
          <div>
            <Label htmlFor='consent-purpose'>{t('consent.purpose')}</Label>
            <PurposeSelect id='consent-purpose' value={props.purpose} onChange={props.onPurposeChange} />
          </div>
          <div>
            <Label htmlFor='consent-text'>{t('consent.textShown')}</Label>
            <Textarea
              id='consent-text'
              className='flex min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm'
              value={props.textSnapshot}
              onChange={(event) => props.onTextSnapshotChange(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button type='button' variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('consent.cancel')}
          </Button>
          <Button type='button' disabled={props.pending} onClick={props.onConfirm}>
            {t('consent.confirmGrant')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type RevokeTargetItem = { key: string; purpose: string; channel: string }

type RevokeDialogProps = Pick<GrantDialogProps, 'open' | 'onOpenChange' | 'pending' | 'onConfirm'> & {
  targets: readonly RevokeTargetItem[]
  selectedCount: number
  isSelected: (key: string) => boolean
  onToggle: (key: string) => void
}

export function ConsentRevokeDialog(props: RevokeDialogProps) {
  const { t } = useTranslation('customers')
  useTranslation('enums')
  const reason =
    props.targets.length === 0 ? t('consent.revokeNoneGranted') : props.selectedCount === 0 ? t('consent.revokeNoneSelected') : null

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('consent.revokeDialogTitle')}</DialogTitle>
        </DialogHeader>
        <ul className='space-y-1' data-testid='consent-revoke-list'>
          {props.targets.map((target) => {
            const id = `revoke-${target.purpose}-${target.channel}`
            return (
              <li key={target.key} className='flex min-h-11 items-center gap-3'>
                <Checkbox id={id} checked={props.isSelected(target.key)} onCheckedChange={() => props.onToggle(target.key)} />
                <Label htmlFor={id} className='flex-1 text-sm'>
                  {translateEnumWithGenericFallback('consentPurpose', target.purpose)}
                  {' · '}
                  {translateEnumWithGenericFallback('consentChannel', target.channel)}
                </Label>
              </li>
            )
          })}
        </ul>
        <DialogFooter className='items-end sm:items-end'>
          <Button type='button' variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('consent.cancel')}
          </Button>
          <div className='flex flex-col items-end gap-1'>
            <Button
              type='button'
              disabled={props.pending || reason !== null}
              aria-describedby={disabledReasonDescribedBy('revoke-reason', reason)}
              onClick={props.onConfirm}
            >
              {t('consent.confirmRevoke')}
            </Button>
            <DisabledReason id='revoke-reason' reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
