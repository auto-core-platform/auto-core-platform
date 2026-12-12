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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
import type { useCustomerCommunicationHistory } from '@/api/customer-consent'
import type { ConsentLegalEntityOption } from './customer-consent-controller'
import { Textarea } from '@/components/ui/textarea'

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
  return (
    <select
      id={id}
      className='flex h-9 w-full rounded-md border border-input bg-background px-3 text-base md:text-sm'
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {Array.from(MARKETING_PURPOSES).map((purpose) => (
        <option key={purpose} value={purpose}>
          {purpose}
        </option>
      ))}
    </select>
  )
}

function ConsentHistoryMobileList({ history }: { history: NonNullable<HistoryEvents> }) {
  const { t } = useTranslation('customers')
  useTranslation('enums')

  return (
    <div data-testid='consent-history-mobile-list' className='rounded-md border border-border'>
      <div className='grid grid-cols-2 gap-x-4 border-b border-border px-3 py-2 text-xs font-medium text-muted-foreground'>
        <span>{t('consent.status')}</span>
        <span>{t('consent.recorded')}</span>
      </div>
      <ul className='divide-y divide-border'>
        {history.map((event) => (
          <li key={event.id} className='space-y-1.5 px-3 py-2.5 text-sm'>
            <div className='flex items-baseline justify-between gap-2'>
              <span className='font-medium text-foreground'>
                {translateEnumWithGenericFallback('consentPurpose', event.purpose)}
              </span>
              <span className='text-xs text-muted-foreground'>
                {translateEnumWithGenericFallback('consentChannel', event.channel)}
              </span>
            </div>
            <div className='grid grid-cols-2 gap-x-4 text-xs text-foreground'>
              <span>{formatStatusLabel(event.status)}</span>
              <span>{formatDateTime(event.recorded_at)}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function HistoryBody({
  history,
  loading,
  isError,
  error,
  onRetry,
}: {
  history: HistoryEvents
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
  if (!history || history.length === 0) {
    return <p className='text-sm text-muted-foreground'>{t('consent.emptyHistory')}</p>
  }

  if (isMobile) {
    return <ConsentHistoryMobileList history={history} />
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
        {history.map((event) => (
          <TableRow key={event.id}>
            <TableCell>{translateEnumWithGenericFallback('consentChannel', event.channel)}</TableCell>
            <TableCell>{translateEnumWithGenericFallback('consentPurpose', event.purpose)}</TableCell>
            <TableCell>{formatStatusLabel(event.status)}</TableCell>
            <TableCell>{formatDateTime(event.recorded_at)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

type ConsentPreferenceRow = {
  channel: string
  purpose: string
  effective_status: string | null
  allowed: boolean
}

function ConsentPreferencesMobileList({ rows }: { rows: ConsentPreferenceRow[] }) {
  const { t } = useTranslation('customers')
  useTranslation('enums')

  return (
    <div data-testid='consent-preferences-mobile-list' className='rounded-md border border-border'>
      <div className='grid grid-cols-2 gap-x-4 border-b border-border px-3 py-2 text-xs font-medium text-muted-foreground'>
        <span>{t('consent.status')}</span>
        <span>{t('consent.allowed')}</span>
      </div>
      <ul className='divide-y divide-border'>
        {rows.map((row) => (
          <li key={`${row.channel}-${row.purpose}`} className='space-y-1.5 px-3 py-2.5 text-sm'>
            <div className='flex items-baseline justify-between gap-2'>
              <span className='font-medium text-foreground'>
                {translateEnumWithGenericFallback('consentPurpose', row.purpose)}
              </span>
              <span className='text-xs text-muted-foreground'>
                {translateEnumWithGenericFallback('consentChannel', row.channel)}
              </span>
            </div>
            <div className='grid grid-cols-2 gap-x-4 text-xs text-foreground'>
              <span>{row.effective_status ? formatStatusLabel(row.effective_status) : '—'}</span>
              <span>{row.allowed ? t('consent.yes') : t('consent.no')}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ConsentPreferencesContent({
  preferences,
  isError,
  error,
  onRetry,
  actions,
}: {
  preferences: {
    revision: number
    preferences: ConsentPreferenceRow[]
  } | undefined
  isError: boolean
  error: unknown
  onRetry: () => void
  actions: React.ReactNode
}) {
  const { t } = useTranslation('customers')
  const isMobile = useIsMobile()
  useTranslation('enums')

  if (isError) {
    return <ConsentErrorState error={error} onRetry={onRetry} />
  }

  const marketingRows =
    preferences?.preferences.filter((row) => MARKETING_PURPOSES.has(row.purpose)) ?? []

  return (
    <>
      {actions}
      {isMobile ? (
        <ConsentPreferencesMobileList rows={marketingRows} />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('consent.channel')}</TableHead>
              <TableHead>{t('consent.purpose')}</TableHead>
              <TableHead>{t('consent.status')}</TableHead>
              <TableHead>{t('consent.allowed')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {marketingRows.map((row) => (
              <TableRow key={`${row.channel}-${row.purpose}`}>
                <TableCell>{translateEnumWithGenericFallback('consentChannel', row.channel)}</TableCell>
                <TableCell>{translateEnumWithGenericFallback('consentPurpose', row.purpose)}</TableCell>
                <TableCell>{row.effective_status ? formatStatusLabel(row.effective_status) : '—'}</TableCell>
                <TableCell>{row.allowed ? t('consent.yes') : t('consent.no')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {preferences ? (
        <p className='text-xs text-muted-foreground'>
          {t('consent.revision')}: {preferences.revision}
        </p>
      ) : null}
    </>
  )
}

export function ConsentHistoryCard({
  history,
  loading,
  isError,
  error,
  onRetry,
}: {
  history: HistoryEvents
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
  textVersion: string
  onTextVersionChange: (value: string) => void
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
            <Label htmlFor='consent-text-version'>{t('consent.textVersion')}</Label>
            <Input
              id='consent-text-version'
              value={props.textVersion}
              onChange={(event) => props.onTextVersionChange(event.target.value)}
            />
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

type RevokeDialogProps = Pick<GrantDialogProps, 'open' | 'onOpenChange' | 'purpose' | 'onPurposeChange' | 'pending' | 'onConfirm'>

export function ConsentRevokeDialog(props: RevokeDialogProps) {
  const { t } = useTranslation('customers')

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('consent.revokeDialogTitle')}</DialogTitle>
        </DialogHeader>
        <div>
          <Label htmlFor='revoke-purpose'>{t('consent.purpose')}</Label>
          <PurposeSelect id='revoke-purpose' value={props.purpose} onChange={props.onPurposeChange} />
        </div>
        <DialogFooter>
          <Button type='button' variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('consent.cancel')}
          </Button>
          <Button type='button' disabled={props.pending} onClick={props.onConfirm}>
            {t('consent.confirmRevoke')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
