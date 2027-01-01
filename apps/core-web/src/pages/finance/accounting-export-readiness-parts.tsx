import { useId, type ReactNode } from 'react'
import { getErrorMessage } from '@/lib/error-utils'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type {
  AccountingExportBlockerCode,
  AccountingExportDocumentKind,
  AccountingExportReadinessResponse,
  AccountingExportStatusFilter,
  AccountingExportReadinessStatus,
} from '@/api/useAccountingExportReadiness'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { PeriodQuickSelect } from '@/components/period-quick-select'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { InfoHint } from '@/components/ui/info-hint'
import { formatCurrency, formatDateShort, formatDateTimeInLanguage } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useCanOpenExportProfile, useWhatToDoTexts } from './accounting-export-readiness-actions'
import { periodStateUntil, ReadinessLockActions, type PeriodState } from './accounting-export-readiness-lock'

const ALL_FILTER_VALUE = 'all'

export const FILTERABLE_REASON_CODES = (
  [
    'LEGACY_DOCUMENT_UNSUPPORTED',
    'UNSUPPORTED_EXPORT_TAX_MODE',
    'UNSUPPORTED_EXPORT_COUNTRY',
    'EXPORT_PROFILE_COUNTRY_MISMATCH',
    'ACCOUNTING_MAPPING_INCOMPLETE',
    'ROUNDING_ACCOUNT_MISSING',
    'PASS_THROUGH_ACCOUNT_MISSING',
    'NOVA_ACCOUNT_MISSING',
    'MISSING_OWNERSHIP_EVIDENCE',
    'CANCELLED_DOCUMENT',
    'INACTIVE_SITE_BLOCKED',
    'MISSING_CREDITOR_ACCOUNT',
    'MISSING_LEGAL_ENTITY',
    'EXPORT_AMOUNT_UNWRITABLE',
    'PURCHASE_PROFILE_UNSUPPORTED',
    'PURCHASE_TAX_RATE_UNSUPPORTED',
    'PURCHASE_EXPORT_TAX_KEY_MISSING',
    'PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING',
    'TRADE_IN_ACCOUNT_MISSING',
    'PURCHASE_RATED_LINE_NOT_EXPORTABLE',
    'VEHICLE_PURCHASE_NOT_LINKED',
    'CUSTOMER_PAYMENT_SOURCE_MISSING',
    'CUSTOMER_PAYMENT_ACCOUNT_MISSING',
    'CUSTOMER_OFFSET_ACCOUNT_MISSING',
  ] as AccountingExportBlockerCode[]
).filter((code) => code !== 'INACTIVE_SITE_BLOCKED')

export const DOCUMENT_KINDS: AccountingExportDocumentKind[] = ['INVOICE', 'CREDIT_NOTE', 'CREDIT_NOTE_REVERSAL', 'STOCK_ADJUSTMENT', 'PURCHASE_INVOICE', 'VENDOR_CREDIT_NOTE', 'WRITE_OFF', 'VEHICLE_PURCHASE', 'VEHICLE_PURCHASE_OFFSET',
  'VEHICLE_TRADE_IN_CORRECTION', 'VEHICLE_TRADE_IN_RETURN', 'VEHICLE_PREPARATION_COST', 'VEHICLE_COST_OF_SALE', 'CUSTOMER_PAYMENT', 'CUSTOMER_REFUND', 'CUSTOMER_OFFSET']

export const EXPORT_STATUS_FILTERS: AccountingExportStatusFilter[] = ['NOT_EXPORTED', 'EXPORTED']

type Period = { dateFrom: string; dateTo: string }

/** Select with a leading "all" entry; the empty string stands for "all". */
function AllOptionSelect<T extends string>({
  id,
  label,
  allLabel,
  value,
  options,
  optionLabel,
  onChange,
}: {
  id: string
  label: string
  allLabel: string
  value: T | ''
  options: readonly T[]
  optionLabel: (option: T) => string
  onChange: (value: T | '') => void
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value || ALL_FILTER_VALUE}
        onValueChange={(next) => onChange(next === ALL_FILTER_VALUE ? '' : (next as T))}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder={allLabel} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_FILTER_VALUE}>{allLabel}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {optionLabel(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function ReadinessFilters({
  legalEntities,
  legalEntityId,
  period,
  fiscalYearStartMonth,
  reason,
  documentKind,
  exportStatus,
  periodReversed,
  onEntityChange,
  onPeriodChange,
  onReasonChange,
  onDocumentKindChange,
  onExportStatusChange,
}: {
  legalEntities: Array<{ id: string; name: string }>
  legalEntityId: string
  period: Period
  fiscalYearStartMonth?: number
  reason: AccountingExportBlockerCode | ''
  documentKind: AccountingExportDocumentKind | ''
  exportStatus: AccountingExportStatusFilter | ''
  periodReversed: boolean
  onEntityChange: (id: string) => void
  onPeriodChange: (patch: Partial<Period>) => void
  onReasonChange: (reason: AccountingExportBlockerCode | '') => void
  onDocumentKindChange: (kind: AccountingExportDocumentKind | '') => void
  onExportStatusChange: (status: AccountingExportStatusFilter | '') => void
}) {
  const { t } = useTranslation('finance')

  return (
    <>
      <PeriodQuickSelect period={period} fiscalYearStartMonth={fiscalYearStartMonth} onChange={onPeriodChange} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 mb-6">
        <div className="space-y-1.5">
          <Label htmlFor="readiness-entity">{t('accountingExportReadiness.legalEntity')}</Label>
          <Select value={legalEntityId} onValueChange={onEntityChange} disabled={legalEntities.length === 0}>
            <SelectTrigger id="readiness-entity">
              <SelectValue placeholder={t('accountingExportReadiness.chooseLegalEntity')} />
            </SelectTrigger>
            <SelectContent>
              {legalEntities.map((entity) => (
                <SelectItem key={entity.id} value={entity.id}>
                  {entity.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="readiness-from">{t('accountingExportReadiness.from')}</Label>
          <DateField id="readiness-from" value={period.dateFrom} onChange={(next) => onPeriodChange({ dateFrom: next })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="readiness-to">{t('accountingExportReadiness.to')}</Label>
          <DateField
            id="readiness-to"
            value={period.dateTo}
            minDate={period.dateFrom || undefined}
            onChange={(next) => onPeriodChange({ dateTo: next })}
          />
          {periodReversed ? (
            <p id="readiness-to-error" role="alert" className="text-sm text-destructive">
              {t('accountingExportReadiness.toBeforeFrom')}
            </p>
          ) : null}
        </div>
        <AllOptionSelect
          id="readiness-reason"
          label={t('accountingExportReadiness.reasonFilter')}
          allLabel={t('accountingExportReadiness.allReasons')}
          value={reason}
          options={FILTERABLE_REASON_CODES}
          optionLabel={(code) => t(`accountingExportReadiness.blockers.${code}`)}
          onChange={onReasonChange}
        />
        <AllOptionSelect
          id="readiness-kind"
          label={t('accountingExportReadiness.documentType')}
          allLabel={t('accountingExportReadiness.allTypes')}
          value={documentKind}
          options={DOCUMENT_KINDS}
          optionLabel={(kind) => t(`accountingExportReadiness.documentKind.${kind}`)}
          onChange={onDocumentKindChange}
        />
        <AllOptionSelect
          id="readiness-export-status"
          label={t('accountingExportReadiness.exportStatus.label')}
          allLabel={t('accountingExportReadiness.exportStatus.all')}
          value={exportStatus}
          options={EXPORT_STATUS_FILTERS}
          optionLabel={(status) => t(`accountingExportReadiness.exportStatus.${status}`)}
          onChange={onExportStatusChange}
        />
      </div>
    </>
  )
}

type CardFilter = { pressed: boolean; onToggle: () => void }

/** Toggle covering the whole card, so the count and the sum are clickable too. */
function CardFilterButton({ pressed, onToggle, label, describedBy }: CardFilter & { label: string; describedBy: string }) {
  return (
    <button
      type="button"
      data-action-exempt="ui-state"
      aria-label={label}
      aria-describedby={describedBy}
      aria-pressed={pressed}
      onClick={onToggle}
      className="absolute inset-0 cursor-pointer rounded-[inherit] outline-none"
    />
  )
}

function filterCardClassName(filter: CardFilter | undefined) {
  if (!filter) return undefined
  return cn(
    'relative transition-colors hover:bg-muted/50 has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-ring',
    filter.pressed && 'border-foreground ring-1 ring-foreground',
  )
}

function SummaryCard({
  label,
  value,
  tone,
  detail,
  footer,
  filter,
}: {
  label: string
  value: string | number | undefined
  tone?: 'positive' | 'negative'
  detail?: string
  footer?: ReactNode
  /** Makes the whole card a toggle button for the list below. */
  filter?: CardFilter
}) {
  const { t } = useTranslation('finance')
  const valueId = useId()
  return (
    <Card className={filterCardClassName(filter)}>
      <CardHeader className="pb-2">
        <CardTitle className={cn('text-sm font-medium text-muted-foreground', Boolean(filter) && 'underline underline-offset-4')}>
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p
          id={valueId}
          className={cn(
            'text-lg font-semibold tabular-nums md:text-2xl',
            tone === 'positive' && 'text-success',
            tone === 'negative' && 'text-destructive',
          )}
        >
          {value ?? t('placeholders.missing', { ns: 'common' })}
        </p>
        {detail ? <p className="text-sm tabular-nums text-muted-foreground">{detail}</p> : null}
        {footer}
      </CardContent>
      {filter ? <CardFilterButton {...filter} label={label} describedBy={valueId} /> : null}
    </Card>
  )
}

/** State of the chosen period: open, in closing or locked, with the date behind it and who last changed it (AUT-4901). */
function PeriodStateCard({ response }: { response: AccountingExportReadinessResponse | undefined }) {
  const { t, i18n } = useTranslation('finance')
  if (!response) return <SummaryCard label={t('accountingExportReadiness.lockTitle')} value={undefined} />

  const { lockDate, closingDate, periodChangedAt, periodChangedByName } = response
  const day = (date: string) => formatDateShort(date, { timeZone: 'UTC' })
  const state: PeriodState = response.periodClosed ? 'locked' : periodStateUntil(response.dateTo, lockDate, closingDate)
  const openDetail = lockDate
    ? t('accountingExportReadiness.lockDateOnly', { date: day(lockDate) })
    : t('accountingExportReadiness.lockNoDate')
  const detail = {
    locked: t('accountingExportReadiness.lockUntil', { date: day(lockDate ?? response.dateTo) }),
    inClosing: t('accountingExportReadiness.monthEnd.closingUntil', { date: day(closingDate ?? response.dateTo) }),
    open: openDetail,
  }[state]

  return (
    <SummaryCard
      label={t('accountingExportReadiness.lockTitle')}
      value={t(`accountingExportReadiness.monthEnd.state.${state}`)}
      detail={detail}
      footer={
        <div className="mt-1 space-y-1 text-sm text-muted-foreground">
          {periodChangedAt ? (
            <p data-testid="period-last-change">
              {[periodChangedByName, formatDateTimeInLanguage(periodChangedAt, i18n.language)].filter(Boolean).join(', ')}
            </p>
          ) : null}
          {state === 'locked' ? null : (
            <p className="flex items-center gap-1">
              <span>{t('accountingExportReadiness.lockExportRule')}</span>
              <InfoHint label={t('accountingExportReadiness.lockHintLabel')}>{t('accountingExportReadiness.lockExportRuleHint')}</InfoHint>
            </p>
          )}
          <ReadinessLockActions legalEntityId={response.legalEntityId} lockDate={lockDate} closingDate={closingDate} shownState={state} />
        </div>
      }
    />
  )
}

export function ReadinessSummary({
  response,
  selectedStatus,
  onStatusToggle,
}: {
  response: AccountingExportReadinessResponse | undefined
  selectedStatus: AccountingExportReadinessStatus | ''
  onStatusToggle: (status: AccountingExportReadinessStatus | '') => void
}) {
  const { t } = useTranslation('finance')
  const statusFilter = (status: AccountingExportReadinessStatus) => ({
    pressed: selectedStatus === status,
    onToggle: () => onStatusToggle(selectedStatus === status ? '' : status),
  })
  const summary = response?.summary

  const grossDetail = (amount: string | undefined) =>
    amount === undefined ? undefined : t('accountingExportReadiness.grossSum', { amount: formatCurrency(amount) })

  return (
    <section aria-label={t('accountingExportReadiness.summaryRegion')} className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4 mb-6">
      <SummaryCard label={t('accountingExportReadiness.documents')} value={summary?.documentCount} />
      <SummaryCard
        label={t('accountingExportReadiness.exportable')} value={summary?.exportableCount}
        tone="positive"
        filter={statusFilter('EXPORTABLE')}
        detail={grossDetail(summary?.exportableGross)}
      />
      <SummaryCard
        label={t('accountingExportReadiness.blocked')} value={summary?.blockedCount}
        tone="negative"
        filter={statusFilter('BLOCKED')}
        detail={grossDetail(summary?.blockedGross)}
      />
      <PeriodStateCard response={response} />
    </section>
  )
}

export function ReasonChips({
  reasons,
  selectedReason,
  onToggle,
}: {
  reasons: Array<{ code: AccountingExportBlockerCode; documentCount: number }>
  selectedReason: AccountingExportBlockerCode | ''
  onToggle: (code: AccountingExportBlockerCode | '') => void
}) {
  const { t } = useTranslation('finance')
  const whatToDo = useWhatToDoTexts()
  if (reasons.length === 0) return null

  return (
    <div aria-label={t('accountingExportReadiness.blockerReasonsRegion')} className="flex flex-wrap gap-2 mb-6">
      {reasons.map((item) => {
        const selected = selectedReason === item.code
        const reasonLabel = t(`accountingExportReadiness.blockers.${item.code}`)
        return (
          <div key={item.code} className="flex items-center gap-1">
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => onToggle(selected ? '' : item.code)}
              className={cn(
                'min-h-11 rounded-md border px-3 py-1.5 text-sm transition-colors sm:min-h-0 sm:pointer-coarse:min-h-11',
                selected
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-card text-foreground hover:bg-muted/50',
              )}
            >
              {reasonLabel} <span className="tabular-nums">{item.documentCount}</span>
            </button>
            <InfoHint label={t('accountingExportReadiness.whatToDoHint', { reason: reasonLabel })}>
              {whatToDo[item.code]}
            </InfoHint>
          </div>
        )
      })}
    </div>
  )
}

type ProfileGap = AccountingExportReadinessResponse['exportProfile']['gaps'][number]

type ProfileGapField =
  | 'advisor_number'
  | 'client_number'
  | 'account_length'
  | 'default_debtor_account'
  | 'firm_number'
  | 'steuercode_vat20'
  | 'steuercode_vat13'
  | 'steuercode_vat10'
  | 'format_version'
  | 'chart'

function ReadinessProfileNotice({ response }: { response: AccountingExportReadinessResponse }) {
  const { t } = useTranslation('finance')
  const canOpenProfile = useCanOpenExportProfile()
  const { configured, canGenerate, gaps } = response.exportProfile
  if (canGenerate && gaps.length === 0) return null

  const gapLabel = (gap: ProfileGap) =>
    gap.code === 'missingField'
      ? t(`accountingExportReadiness.profileGaps.fields.${gap.field as ProfileGapField}`, {
          defaultValue: gap.field ?? '',
        })
      : t(`accountingExportReadiness.profileGaps.${gap.code}`, { count: gap.count })

  const inactive = gaps.some((gap) => gap.code === 'inactive')
  const heading = !configured
    ? t('accountingExportReadiness.exportProfileMissing')
    : inactive
      ? t('accountingExportReadiness.exportProfileDisabled')
      : t('accountingExportReadiness.exportProfileIncomplete')

  return (
    <Alert className="mb-6">
      <AlertDescription>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="font-medium">{heading}</p>
            {gaps.length > 0 ? (
              <ul className="mt-2 list-disc pl-5" data-testid="export-profile-gaps">
                {gaps.map((gap) => (
                  <li key={`${gap.code}-${gap.field ?? ''}`}>{gapLabel(gap)}</li>
                ))}
              </ul>
            ) : null}
          </div>
          {canOpenProfile ? (
            <Button variant="outline" className="min-h-11 shrink-0" asChild>
              <Link
                to={`${APP_ROUTE_PATHS.settings}/finance?subtab=accounting-export&legalEntityId=${response.legalEntityId}`}
              >
                {t('accountingExportReadiness.profileGaps.editProfile')}
              </Link>
            </Button>
          ) : (
            <p className="shrink-0 text-muted-foreground">{t('accountingExportReadiness.profileOwnerHint')}</p>
          )}
        </div>
      </AlertDescription>
    </Alert>
  )
}

/** AUT-4535: a hint only; the export works without the date of supply. */
function SupplyPeriodNotice({ legalEntityId }: { legalEntityId: string }) {
  const { t } = useTranslation('finance')
  const canOpenProfile = useCanOpenExportProfile()
  return (
    <Alert className="mb-6" data-testid="supply-period-hint">
      <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          {t('accountingExportReadiness.supplyPeriodOff.text')} {t('accountingExportReadiness.supplyPeriodOff.note')}
        </span>
        {canOpenProfile ? (
          <Link
            className="inline-flex min-h-11 items-center font-medium underline"
            to={`${APP_ROUTE_PATHS.settings}/finance?subtab=accounting-export&legalEntityId=${legalEntityId}`}
          >
            {t('accountingExportReadiness.supplyPeriodOff.link')}
          </Link>
        ) : (
          <span className="text-muted-foreground">{t('accountingExportReadiness.profileOwnerHint')}</span>
        )}
      </AlertDescription>
    </Alert>
  )
}

function ProfileCountryMismatchNotice() {
  const { t } = useTranslation('finance')
  const canOpenProfile = useCanOpenExportProfile()
  return (
    <Alert className="mb-6">
      <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{t('accountingExportReadiness.profileCountryMismatch')}</span>
        {canOpenProfile ? (
          <Link
            className="inline-flex min-h-11 items-center font-medium underline"
            to={`${APP_ROUTE_PATHS.settings}/finance?subtab=accounting-export`}
          >
            {t('accountingExportReadiness.profileCountryMismatchLink')}
          </Link>
        ) : (
          <span className="text-muted-foreground">{t('accountingExportReadiness.profileOwnerHint')}</span>
        )}
      </AlertDescription>
    </Alert>
  )
}

export function ReadinessNotices({ response }: { response: AccountingExportReadinessResponse | undefined }) {
  const { t } = useTranslation('finance')
  const allBlockers = response?.tenantWideBlockers ?? []
  const hasProfileMismatch = allBlockers.some((blocker) => blocker.code === 'EXPORT_PROFILE_COUNTRY_MISMATCH')
  const blockers = allBlockers.filter((blocker) => blocker.code !== 'EXPORT_PROFILE_COUNTRY_MISMATCH')

  return (
    <>
      {hasProfileMismatch ? <ProfileCountryMismatchNotice /> : null}
      {response && !hasProfileMismatch ? <ReadinessProfileNotice response={response} /> : null}
      {response?.exportProfile.supplyPeriodOff && !hasProfileMismatch ? (
        <SupplyPeriodNotice legalEntityId={response.legalEntityId} />
      ) : null}

      {blockers.length > 0 ? (
        <Alert className="mb-6">
          <AlertDescription>
            <p className="font-medium">{t('accountingExportReadiness.tenantWideIssue', { count: blockers.length })}</p>
            <ul className="mt-2 list-disc pl-5">
              {blockers.map((blocker, index) => (
                <li key={`${blocker.code}-${blocker.documentId ?? index}`}>{getErrorMessage({ data: blocker })}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  )
}
