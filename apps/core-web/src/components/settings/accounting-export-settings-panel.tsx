import * as React from 'react'
import { InfoHint } from '@/components/ui/info-hint'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { TFunction } from 'i18next'
import {
  AlertTriangle,
  Download,
  Eye,
  FileSpreadsheet,
  Play,
  Search,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SafeTrans } from '@/lib/i18n'
import { useSearchParams } from 'react-router-dom'
import { AssumedTaxRateNotice } from './accounting-export-assumed-tax-rate-notice'
import { AutoPreview } from './auto-preview'
import { RzlDraftFormatNotice } from './rzl-draft-format-notice'
import { LeftOutNotice, LeftOutRunDetail, generatedToastDescription } from './accounting-export-left-out'
import { ExportBackToReadinessLink } from './export-back-to-readiness-link'
import { readAccountingExportScope } from '@/pages/finance/accounting-export-links'
import { toast } from 'sonner'

import {
  type AccountingExportPreviewResponseDto,
  type AccountingExportSummaryDto,
  downloadAccountingExportCsv,
  useAccountingExportDetail,
  useAccountingExports,
  useGenerateAccountingExport,
  usePreviewAccountingExport,
} from '@/api/useAccountingExports'
import type { components } from '@/api/generated/openapi'
import { useAccountingProfile, useLegalEntities } from '@/api/site-admin'
import { useTenantMembers } from '@/api/tenant-members'
import { SettingsSectionHeading, SettingsSubsectionIntro } from '@/components/settings/SettingsSectionHeading'
import {
  SettingsIconActionButton,
  SettingsTabLoadingState,
} from '@/components/settings/settings-tab-shared'
import { LegalEntityAccountingProfileForm } from '@/components/settings/LegalEntitiesSettingsTab'
import { DataTable } from '@/components/data-table/DataTable'
import { StatusBadge } from '@/components/status/StatusBadge'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DateField } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import {
  exportPeriodIssue,
  generateBlockReason,
  type ExportPeriodIssue,
  type GenerateBlockReason,
} from './accounting-export-period-issue'
import { useFinanceSettings } from '@/api/useFinance'
import { PeriodQuickSelect } from '@/components/period-quick-select'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { DocumentSaveStatus } from '@/hooks/useDebouncedAutoSave'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { formatCurrency, formatDateTime, formatIsoDateOnly, formatNumber, formatPercent } from '@/lib/format'
import { guardDateSave } from '@/components/ui/date-guard'

function truncateHash(value: string, visible = 10): string {
  if (value.length <= visible * 2 + 3) return value
  return `${value.slice(0, visible)}…${value.slice(-visible)}`
}

type AccountingExportBlockerDto =
  components['schemas']['AccountingExportBlockerDto']

function getBlockerSettingsTab(blocker: AccountingExportBlockerDto): string | null {
  switch (blocker.code) {
    case 'EXPORT_PERIOD_NOT_CLOSED':
      return 'finance'
    case 'ACCOUNTING_MAPPING_INCOMPLETE':
    case 'PURCHASE_EXPORT_TAX_KEY_MISSING':
    case 'PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING':
    case 'TRADE_IN_ACCOUNT_MISSING':
    case 'EXPORT_PROFILE_NOT_READY':
    case 'EXPORT_PROFILE_DISABLED':
      return 'legal-entities'
    case 'EXPORT_SCOPE_INCOMPLETE':
      return 'sites'
    default:
      return null
  }
}

function getBlockerSettingsLabel(tab: string, t: TFunction<'settings'>): string {
  switch (tab) {
    case 'finance':
      return t('accountingExport.settingsLinks.finance')
    case 'legal-entities':
      return t('accountingExport.settingsLinks.legalEntities')
    case 'sites':
      return t('accountingExport.settingsLinks.sites')
    default:
      return t('accountingExport.settingsLinks.default')
  }
}

const RZL_PROFILE_CODE = 'ACP-RZL-AT-EUR-1'

/** Draft-format mark next to the export action; the preview names the profile for roles that cannot read it. */
function ExportRzlDraftMark({
  preview,
  profile,
}: {
  preview: AccountingExportPreviewResponseDto | null
  profile: { profile_code?: string | null } | undefined
}) {
  const profileCode = preview?.profileCode ?? profile?.profile_code
  if (profileCode !== RZL_PROFILE_CODE) return null
  return <RzlDraftFormatNotice testId="rzl-draft-format-notice-export" />
}

function exportSystemLabel(
  profile: { profile_code?: string | null } | undefined,
  t: TFunction<'settings'>,
): string {
  return exportTargetLabel(profile?.profile_code, t)
}

function exportTargetLabel(
  profileCode: string | null | undefined,
  t: TFunction<'settings'>,
): string {
  switch (profileCode) {
    case RZL_PROFILE_CODE:
      return t('accountingExport.overlap.systems.rzl')
    case 'ACP-BMD-AT-EUR-1':
      return t('accountingExport.overlap.systems.bmd')
    case 'ACP-DATEV-DE-EUR-1':
      return t('accountingExport.overlap.systems.datev')
    default:
      return t('accountingExport.overlap.systems.unknown')
  }
}

function formatTenantMemberDisplayName(member: {
  firstName?: string | null
  lastName?: string | null
  email: string
}): string {
  const fullName = [member.firstName, member.lastName].filter(Boolean).join(' ').trim()
  return fullName.length > 0 ? fullName : member.email
}

type AccountingExportSettingsTabProps = {
  canManageExports: boolean
  /** True for roles without legal_entity.accounting_profile.read: no profile form, no profile/member calls. */
  hideProfile?: boolean
}

/** Profile and member list need admin rights; export-only roles (ACCOUNTING) skip both calls. */
function profileEntityId(legalEntityId: string, hideProfile: boolean | undefined) {
  return hideProfile ? null : legalEntityId
}

function useExportAdminData(legalEntityId: string, hideProfile: boolean | undefined) {
  const { data: tenantMembersResponse } = useTenantMembers(
    { includeInactive: true, limit: 100 },
    { enabled: !hideProfile },
  )
  const { data: accountingProfile } = useAccountingProfile(profileEntityId(legalEntityId, hideProfile))
  return { tenantMembersResponse, accountingProfile }
}

function ExportProfileSection({
  entity,
  hidden,
  onSaveStatusChange,
}: {
  entity: React.ComponentProps<typeof LegalEntityAccountingProfileForm>['entity']
  hidden: boolean | undefined
  onSaveStatusChange: (status: DocumentSaveStatus) => void
}) {
  if (hidden) return null
  return <LegalEntityAccountingProfileForm key={entity.id} entity={entity} onSaveStatusChange={onSaveStatusChange} />
}

/** Quick select whose fiscal year start follows the backend: profile month, else tenant finance settings, else January. */
function ExportPeriodQuickSelect({
  legalEntityId,
  hideProfile,
  dateFrom,
  dateTo,
  onChange,
}: {
  legalEntityId: string
  hideProfile: boolean | undefined
  dateFrom: string
  dateTo: string
  onChange: (period: { dateFrom: string; dateTo: string }) => void
}) {
  const { data: profile } = useAccountingProfile(profileEntityId(legalEntityId, hideProfile))
  const { data: financeSettings } = useFinanceSettings()
  return (
    <PeriodQuickSelect
      period={{ dateFrom, dateTo }}
      fiscalYearStartMonth={profile?.fiscal_year_start_month ?? financeSettings?.fiscal_year_start_month}
      onChange={onChange}
    />
  )
}

const GENERATE_REASON_ID = 'export-generate-reason'

function generateReasonLabel(t: TFunction<'settings'>, reason: GenerateBlockReason): string {
  switch (reason) {
    case 'period':
      return t('accountingExport.generateReason.period')
    case 'previewFirst':
      return t('accountingExport.generateReason.previewFirst')
    case 'profileSaving':
      return t('accountingExport.generateReason.profileSaving')
    case 'profileInvalid':
      return t('accountingExport.generateReason.profileInvalid')
    default:
      return t('accountingExport.generateReason.blocked')
  }
}
/** Why the profile's save state forbids creating a file, or null. */
function profileBlockMessage(t: TFunction<'settings'>, status: DocumentSaveStatus): string | null {
  if (status === 'invalid') return t('accountingExport.generateReason.profileInvalid')
  if (status === 'saving' || status === 'error') return t('accountingExport.toast.profileSaving')
  return null
}
const DATE_TO_ERROR_ID = 'export-date-to-error'

/** From/To date fields with visible labels; a bad period is explained under "Bis" and blocks every request. */
function ExportPeriodFields({
  dateFrom,
  dateTo,
  issue,
  onDateFromChange,
  onDateToChange,
}: {
  dateFrom: string
  dateTo: string
  issue: ExportPeriodIssue | null
  onDateFromChange: (value: string) => void
  onDateToChange: (value: string) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="export-date-from" className={REQUIRED_LABEL_CLASS}>
          {t('accountingExport.filters.dateFrom')}
        </Label>
        <DateField id="export-date-from" required value={dateFrom} onChange={onDateFromChange} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="export-date-to" className={REQUIRED_LABEL_CLASS}>
          {t('accountingExport.filters.dateTo')}
        </Label>
        <DateField
          id="export-date-to"
          required
          value={dateTo}
          minDate={dateFrom || undefined}
          aria-invalid={issue ? true : undefined}
          aria-describedby={issue ? DATE_TO_ERROR_ID : undefined}
          onChange={onDateToChange}
        />
        {issue ? (
          <p id={DATE_TO_ERROR_ID} role="alert" className="text-sm text-destructive">
            {issue === 'reversed' ? t('accountingExport.period.reversed') : t('accountingExport.period.notClosed')}
          </p>
        ) : null}
      </div>
    </>
  )
}

export function AccountingExportSettingsPanel({
  canManageExports,
  hideProfile,
}: AccountingExportSettingsTabProps) {
  const { t } = useTranslation(['settings', 'common'])
  const [searchParams, setSearchParams] = useSearchParams()
  const initialScope = readAccountingExportScope(searchParams)
  const { data: legalEntities = [], isLoading: isLoadingEntities } = useLegalEntities()
  const [legalEntityId, setLegalEntityId] = React.useState(initialScope.legalEntityId)
  const { tenantMembersResponse, accountingProfile } = useExportAdminData(legalEntityId, hideProfile)
  const exportSystem = exportSystemLabel(accountingProfile, t)
  const [dateFrom, setDateFrom] = React.useState(initialScope.dateFrom)
  const [dateTo, setDateTo] = React.useState(initialScope.dateTo)
  const [preview, setPreview] = React.useState<AccountingExportPreviewResponseDto | null>(
    null,
  )
  const [previewForbidden, setPreviewForbidden] = React.useState(false)
  const [acknowledgeOverlap, setAcknowledgeOverlap] = React.useState(false)
  const [lastGeneratedId, setLastGeneratedId] = React.useState<string | null>(null)
  const [lastGeneratedSha256, setLastGeneratedSha256] = React.useState<string | null>(
    null,
  )
  const [overlapDialogOpen, setOverlapDialogOpen] = React.useState(false)
  const [selectedRunId, setSelectedRunId] = React.useState<string | null>(null)
  const [profileSaveStatus, setProfileSaveStatus] =
    React.useState<DocumentSaveStatus>('idle')
  const [isDownloading, setIsDownloading] = React.useState(false)

  const previewMutation = usePreviewAccountingExport()
  const generateMutation = useGenerateAccountingExport()

  const { queryParams, setPagination, ...tableState } = useDataTableQuery({
    defaultPageSize: 10,
  })

  const actorNameByUserId = React.useMemo(() => {
    const map = new Map<string, string>()
    for (const member of tenantMembersResponse?.data ?? []) {
      map.set(member.userId, formatTenantMemberDisplayName(member))
    }
    return map
  }, [tenantMembersResponse?.data])

  const resolveGeneratedByLabel = React.useCallback(
    (userId: string | null | undefined) => {
      if (!userId) return '—'
      return actorNameByUserId.get(userId) ?? userId
    },
    [actorNameByUserId],
  )

  const handleDownload = React.useCallback(
    async (
      exportId: string,
      expectedSha256?: string | null,
      filenameHint?: string,
    ) => {
      setIsDownloading(true)
      try {
        const { blob, filename } = await downloadAccountingExportCsv(
          exportId,
          expectedSha256 ?? undefined,
        )
        triggerBlobDownload(blob, filenameHint ?? filename)
        toast.success(t('accountingExport.toast.downloaded'), {
          description: t('accountingExport.toast.downloadedDescription'),
        })
      } catch (error: unknown) {
        if (getErrorStatus(error) === 422) {
          toast.error(t('accountingExport.toast.checksumMismatch'), {
            description: getErrorMessage(
              error,
              t('accountingExport.toast.checksumMismatchDescription'),
            ),
          })
          return
        }
        toast.error(getErrorMessage(error, t('accountingExport.toast.downloadFailed')))
      } finally {
        setIsDownloading(false)
      }
    },
    [t],
  )

  const historyQuery = useAccountingExports({
    page: queryParams.page,
    limit: queryParams.pageSize,
    search: queryParams.search,
    legalEntityId: legalEntityId || undefined,
  })

  const detailQuery = useAccountingExportDetail(selectedRunId)

  React.useEffect(() => {
    if (legalEntityId || legalEntities.length === 0) return
    const firstActive = legalEntities.find((entity) => entity.is_active)
    if (firstActive) {
      setLegalEntityId(firstActive.id)
    }
  }, [legalEntities, legalEntityId])

  const selectedEntity = React.useMemo(
    () => legalEntities.find((entity) => entity.id === legalEntityId) ?? null,
    [legalEntities, legalEntityId],
  )

  const entityNameById = React.useMemo(
    () => new Map(legalEntities.map((entity) => [entity.id, entity.name])),
    [legalEntities],
  )

  const periodIssue = exportPeriodIssue(dateFrom, dateTo)
  const periodReady = Boolean(legalEntityId && dateFrom && dateTo && !periodIssue)
  const profileSaveBlocking =
    profileSaveStatus === 'saving' || profileSaveStatus === 'error'
  const generateReason = generateBlockReason({
    periodIssue,
    hasPreview: Boolean(preview),
    canGenerate: Boolean(preview?.canGenerate),
    profileSaveBlocking,
    profileInvalid: profileSaveStatus === 'invalid',
  })
  const generateReasonText = generateReason ? generateReasonLabel(t, generateReason) : null

  const invalidatePreview = React.useCallback(() => {
    setPreview(null)
    setPreviewForbidden(false)
    setAcknowledgeOverlap(false)
  }, [])

  React.useEffect(() => {
    invalidatePreview()
  }, [dateFrom, dateTo, legalEntityId, invalidatePreview])

  React.useEffect(() => {
    if (profileSaveStatus === 'saved') {
      invalidatePreview()
    }
  }, [profileSaveStatus, invalidatePreview])

  const openSettingsTab = (tab: string) => {
    setSearchParams({ tab })
  }

  const handlePreview = async () => {
    if (!periodReady) {
      if (!periodIssue) toast.error(t('accountingExport.toast.selectPeriod'))
      return
    }

    setPreviewForbidden(false)
    try {
      const result = await previewMutation.mutateAsync({
        legalEntityId,
        dateFrom,
        dateTo,
      })
      setPreview(result)
      setAcknowledgeOverlap(false)
      if (result.overlaps.length > 0) {
        toast.message(t('accountingExport.toast.overlapDetected'))
      }
    } catch (error: unknown) {
      setPreview(null)
      if (getErrorStatus(error) === 403) {
        setPreviewForbidden(true)
        toast.error(t('accountingExport.toast.previewForbidden'))
        return
      }
      toast.error(getErrorMessage(error, t('accountingExport.toast.previewFailed')))
    }
  }

  const runGenerate = async (withOverlapAck: boolean) => {
    if (!preview || !periodReady) {
      toast.error(t('accountingExport.toast.previewFirst'))
      return
    }
    const profileBlock = profileBlockMessage(t, profileSaveStatus)
    if (profileBlock) {
      toast.error(profileBlock)
      return
    }
    if (!preview.canGenerate) {
      toast.error(t('accountingExport.toast.blocked'))
      return
    }
    if (preview.overlaps.length > 0 && !withOverlapAck && !acknowledgeOverlap) {
      setOverlapDialogOpen(true)
      return
    }

    try {
      const created = await generateMutation.mutateAsync({
        legalEntityId,
        dateFrom,
        dateTo,
        previewHash: preview.previewHash,
        profileVersion: preview.profileVersion,
        idempotencyKey: crypto.randomUUID(),
        acknowledgeOverlap: withOverlapAck || acknowledgeOverlap,
      })
      setLastGeneratedId(created.id)
      setLastGeneratedSha256(created.sha256)
      toast.success(t('accountingExport.toast.generated'), {
        description: generatedToastDescription(t, created, truncateHash(created.sha256)),
      })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('accountingExport.toast.generateFailed')))
    } finally {
      setOverlapDialogOpen(false)
    }
  }

  const historyRows = historyQuery.data?.data ?? []

  const columns = React.useMemo<ColumnDef<AccountingExportSummaryDto>[]>(
    () => [
      {
        accessorKey: 'legalEntityId',
        enableSorting: false,
        header: t('accountingExport.history.columns.legalEntity'),
        cell: ({ row }) =>
          entityNameById.get(row.original.legalEntityId) ??
          truncateHash(row.original.legalEntityId, 6),
      },
      {
        id: 'period',
        enableSorting: false,
        header: t('accountingExport.history.columns.period'),
        cell: ({ row }) =>
          `${formatIsoDateOnly(row.original.dateFrom)} → ${formatIsoDateOnly(row.original.dateTo)}`,
      },
      {
        accessorKey: 'documentCount',
        enableSorting: false,
        header: t('accountingExport.history.columns.documents'),
      },
      {
        accessorKey: 'leftOutCount',
        enableSorting: false,
        header: t('accountingExport.history.columns.leftOut'),
        cell: ({ row }) => formatNumber(row.original.leftOutCount),
      },
      {
        accessorKey: 'createdAt',
        enableSorting: false,
        header: t('accountingExport.history.columns.created'),
        cell: ({ row }) => formatDateTime(row.original.createdAt),
      },
      {
        accessorKey: 'createdByUserId',
        enableSorting: false,
        header: t('accountingExport.history.columns.generatedBy'),
        cell: ({ row }) => resolveGeneratedByLabel(row.original.createdByUserId),
      },
      {
        accessorKey: 'sha256',
        enableSorting: false,
        header: t('accountingExport.history.columns.checksum'),
        cell: ({ row }) => (
          <span className="font-mono text-xs" title={row.original.sha256}>
            {truncateHash(row.original.sha256)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={(event) => {
              event.stopPropagation()
              void handleDownload(row.original.id, row.original.sha256, row.original.filename)
            }}
          >
            <Download className="mr-1 h-3.5 w-3.5" />
            {t('accountingExport.actions.download')}
          </Button>
        ),
      },
    ],
    [entityNameById, handleDownload, resolveGeneratedByLabel, t],
  )

  if (!canManageExports) {
    return (
      <div className="rounded-lg border bg-card p-6 shadow-sm">
        <div className="flex items-start gap-3 text-foreground">
          <AlertTriangle className="mt-0.5 h-5 w-5 text-warning" />
          <SettingsSectionHeading
            title={t('accountingExport.noAccess.title')}
            description={t('accountingExport.noAccess.description')}
            descriptionClassName="mt-1 text-sm text-muted-foreground"
          />
        </div>
      </div>
    )
  }

  if (isLoadingEntities) {
    return (
      <div className="rounded-lg border bg-card p-6 shadow-sm">
        <SettingsTabLoadingState className="min-h-[240px]" />
      </div>
    )
  }

  if (legalEntities.length === 0) {
    return (
      <div className="rounded-lg border bg-card p-6 shadow-sm">
        <p className="text-sm text-muted-foreground">
          {t('accountingExport.noEntities.message')}
        </p>
        <Button
          type="button"
          variant="link"
          className="mt-2 h-auto px-0"
          onClick={() => openSettingsTab('legal-entities')}
        >
          {t('accountingExport.settingsLinks.legalEntities')}
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-lg border bg-card p-6 shadow-sm lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <SettingsSectionHeading title={t('accountingExport.header.title')} />
            <InfoHint label={t('accountingExport.header.infoAria')}>
                {t('accountingExport.header.info')}
              </InfoHint>
          </div>
          {selectedEntity ? (
            <p className="text-sm text-muted-foreground">
              {periodReady ? (
                <SafeTrans
                  t={t}
                  i18nKey="accountingExport.header.selectedPeriod"
                  values={{
                    name: selectedEntity.name,
                    from: formatIsoDateOnly(dateFrom),
                    to: formatIsoDateOnly(dateTo),
                  }}
                  components={{ name: <span className="font-medium text-foreground" /> }}
                />
              ) : (
                <SafeTrans
                  t={t}
                  i18nKey="accountingExport.header.selected"
                  values={{ name: selectedEntity.name }}
                  components={{ name: <span className="font-medium text-foreground" /> }}
                />
              )}
            </p>
          ) : null}
          <ExportRzlDraftMark preview={preview} profile={accountingProfile} />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <AutoPreview allowed={canManageExports} periodReady={periodReady} start={handlePreview} />
          <ExportBackToReadinessLink scope={{ legalEntityId, dateFrom, dateTo }} />
          <SettingsIconActionButton
            variant="outline"
            pending={previewMutation.isPending}
            idleIcon={<Search className="mr-2 h-4 w-4" />}
            label={t('accountingExport.actions.preview')}
            disabled={!periodReady}
            onClick={guardDateSave(handlePreview)}
          />
          <div className="flex flex-col items-end gap-1">
            <SettingsIconActionButton
              pending={generateMutation.isPending}
              idleIcon={<Play className="mr-2 h-4 w-4" />}
              label={t('accountingExport.actions.generate')}
              disabled={generateReason !== null || previewMutation.isPending}
              aria-describedby={disabledReasonDescribedBy(GENERATE_REASON_ID, generateReasonText)}
              onClick={guardDateSave(() => runGenerate(false))}
            />
            <DisabledReason id={GENERATE_REASON_ID} reason={generateReasonText} />
          </div>
          <SettingsIconActionButton
            variant="secondary"
            pending={isDownloading}
            idleIcon={<Download className="mr-2 h-4 w-4" />}
            label={t('accountingExport.actions.downloadLatest')}
            disabled={!lastGeneratedId}
            onClick={() => {
              if (!lastGeneratedId) return
              void handleDownload(lastGeneratedId, lastGeneratedSha256)
            }}
          />
        </div>
      </div>

      <div className="grid items-start gap-4 rounded-lg border bg-card p-6 shadow-sm md:grid-cols-3">
        <div className="md:col-span-3">
          <ExportPeriodQuickSelect
            legalEntityId={legalEntityId}
            hideProfile={hideProfile}
            dateFrom={dateFrom}
            dateTo={dateTo}
            onChange={(next) => {
              setDateFrom(next.dateFrom)
              setDateTo(next.dateTo)
            }}
          />
        </div>
        <div className="grid gap-2 md:col-span-1">
          <Label htmlFor="export-legal-entity">{t('accountingExport.filters.legalEntity')}</Label>
          <Select value={legalEntityId} onValueChange={setLegalEntityId}>
            <SelectTrigger id="export-legal-entity">
              <SelectValue placeholder={t('accountingExport.filters.selectEntity')} />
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
        <ExportPeriodFields
          dateFrom={dateFrom}
          dateTo={dateTo}
          issue={periodIssue}
          onDateFromChange={setDateFrom}
          onDateToChange={setDateTo}
        />
      </div>

      {selectedEntity ? (
        <ExportProfileSection
          entity={selectedEntity}
          hidden={hideProfile}
          onSaveStatusChange={setProfileSaveStatus}
        />
      ) : null}

      {previewForbidden ? (
        <div className="rounded-md border border-warning/30 bg-warning/10 p-4 text-sm text-warning">
          {t('accountingExport.forbidden')}
        </div>
      ) : null}

      {preview ? (
        <div className="space-y-4 rounded-lg border bg-card p-6 shadow-sm">
          <div className="flex flex-wrap items-center gap-3">
            <FileSpreadsheet className="h-5 w-5 text-muted-foreground" />
            <SettingsSubsectionIntro
              title={t('accountingExport.preview.title')}
              description={t('accountingExport.preview.summary', {
                version: preview.profileVersion,
                documents: formatNumber(preview.documentCount),
                rows: formatNumber(preview.rowCount),
              })}
              descriptionClassName="text-sm text-muted-foreground"
            />
            <StatusBadge status={preview.canGenerate ? 'ACTIVE' : 'INACTIVE'} />
          </div>

          {preview.blockers.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <p className="text-sm font-medium text-foreground">{t('accountingExport.preview.blockers')}</p>
                <InfoHint label={t('accountingExport.preview.blockersInfoAria')}>
                    {t('accountingExport.preview.blockersNote')}
                  </InfoHint>
              </div>
              <ul className="space-y-2">
                {preview.blockers.map((blocker, index) => {
                  const settingsTab = getBlockerSettingsTab(blocker)
                  return (
                    <li
                      key={`${blocker.code}-${blocker.documentId ?? 'period'}-${index}`}
                      className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                    >
                      <p>{getErrorMessage({ data: blocker })}</p>
                      {blocker.documentNumber ? (
                        <p className="mt-1 font-mono text-xs">{blocker.documentNumber}</p>
                      ) : null}
                      {settingsTab ? (
                        <Button
                          type="button"
                          variant="link"
                          className="mt-1 h-auto px-0 text-destructive"
                          onClick={() => openSettingsTab(settingsTab)}
                        >
                          {getBlockerSettingsLabel(settingsTab, t)}
                        </Button>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : null}

          <AssumedTaxRateNotice billNumbers={preview.assumedTaxRateBillNumbers} />

          <LeftOutNotice
            count={preview.leftOut.documentCount}
            gross={preview.leftOut.grossTotal}
            documents={preview.leftOut.documents}
            filename={`left-out-documents_${preview.dateFrom}_${preview.dateTo}.csv`}
            scope={{ legalEntityId, dateFrom, dateTo }}
          />

          {preview.documentCount === 0 && preview.blockers.length === 0 && preview.leftOut.documentCount === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t('accountingExport.preview.emptyPeriod')}
            </p>
          ) : null}

          {preview.totals.length > 0 ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('accountingExport.preview.columns.account')}</TableHead>
                    <TableHead>{t('accountingExport.preview.columns.taxRate')}</TableHead>
                    <TableHead>{t('accountingExport.preview.columns.net')}</TableHead>
                    <TableHead>{t('accountingExport.preview.columns.tax')}</TableHead>
                    <TableHead>{t('accountingExport.preview.columns.gross')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.totals.map((bucket) => (
                    <TableRow key={`${bucket.account}-${bucket.taxRate}`}>
                      <TableCell className="font-mono text-sm">{bucket.account}</TableCell>
                      <TableCell>{formatPercent(Number(bucket.taxRate))}</TableCell>
                      <TableCell>{formatCurrency(bucket.net)}</TableCell>
                      <TableCell>{formatCurrency(bucket.tax)}</TableCell>
                      <TableCell>{formatCurrency(bucket.gross)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}

          {preview.overlaps.length > 0 ? (
            <div className="rounded-md border border-warning/30 bg-warning/10 p-4 text-sm text-warning">
              <div className="flex items-center gap-1.5">
                <p className="font-medium">{t('accountingExport.overlap.title')}</p>
                <InfoHint label={t('accountingExport.overlap.infoAria')}>
                  {t('accountingExport.overlap.warning', { system: exportSystem })}
                </InfoHint>
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {preview.overlaps.map((overlap) => (
                  <li key={overlap.id}>
                    {t('accountingExport.overlap.item', {
                      from: formatIsoDateOnly(overlap.dateFrom),
                      to: formatIsoDateOnly(overlap.dateTo),
                      documents: formatNumber(overlap.documentCount),
                      createdAt: formatDateTime(overlap.createdAt),
                    })}{' '}
                    ·{' '}
                    <span className="font-mono text-xs">{truncateHash(overlap.fileSha256)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex items-start gap-2">
                <Checkbox
                  id="export-overlap-ack"
                  checked={acknowledgeOverlap}
                  onCheckedChange={(checked) => setAcknowledgeOverlap(checked === true)}
                />
                <Label htmlFor="export-overlap-ack" className="font-normal leading-snug">
                  {t('accountingExport.overlap.acknowledge')}
                </Label>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="rounded-lg border bg-card p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-1.5">
          <SettingsSubsectionIntro title={t('accountingExport.history.title')} />
          <InfoHint label={t('accountingExport.history.infoAria')}>
              {t('accountingExport.history.info')}
            </InfoHint>
        </div>
        <DataTable
          columns={columns}
          data={historyRows}
          isLoading={historyQuery.isLoading}
          pageCount={historyQuery.data?.meta.pageCount ?? 1}
          searchPlaceholder={t('accountingExport.history.searchPlaceholder')}
          setPagination={setPagination}
          rowBehaviour={{ onRowClick: (row) => setSelectedRunId(row.id) }}
          emptyStateMessage={t('accountingExport.history.empty')}
          {...tableState}
        />
      </div>

      <Sheet open={Boolean(selectedRunId)} onOpenChange={(open) => !open && setSelectedRunId(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{t('accountingExport.detail.title')}</SheetTitle>
            <SheetDescription className="sr-only">
              {t('accountingExport.detail.title')}
            </SheetDescription>
          </SheetHeader>
          {detailQuery.isLoading ? (
            <SettingsTabLoadingState className="py-12" />
          ) : detailQuery.data ? (
            <div className="mt-6 space-y-4 text-sm">
              <div className="grid gap-2">
                <p>
                  <span className="text-muted-foreground">{t('accountingExport.detail.runId')}</span>{' '}
                  <span className="font-mono text-xs">{detailQuery.data.id}</span>
                </p>
                <p>
                  <span className="text-muted-foreground">{t('accountingExport.detail.period')}</span>{' '}
                  {formatIsoDateOnly(detailQuery.data.dateFrom)} →{' '}
                  {formatIsoDateOnly(detailQuery.data.dateTo)}
                </p>
                <p>
                  <span className="text-muted-foreground">{t('accountingExport.detail.documentsRows')}</span>{' '}
                  {formatNumber(detailQuery.data.documentCount)} / {formatNumber(detailQuery.data.rowCount)}
                </p>
                <p>
                  <span className="text-muted-foreground">{t('accountingExport.detail.generatedBy')}</span>{' '}
                  {resolveGeneratedByLabel(detailQuery.data.createdByUserId)}
                </p>
                <p>
                  <span className="text-muted-foreground">{t('accountingExport.detail.sha256')}</span>{' '}
                  <span className="break-all font-mono text-xs">{detailQuery.data.sha256}</span>
                </p>
                <p>
                  <span className="text-muted-foreground">{t('accountingExport.detail.created')}</span>{' '}
                  {formatDateTime(detailQuery.data.createdAt)}
                </p>
              </div>
              <LeftOutRunDetail
                count={detailQuery.data.leftOutCount}
                gross={detailQuery.data.leftOutGross}
                documents={detailQuery.data.leftOutDocuments}
                filename={`left-out-documents_${detailQuery.data.dateFrom}_${detailQuery.data.dateTo}.csv`}
              />
              <Button
                type="button"
                className="w-full"
                disabled={isDownloading}
                onClick={() =>
                  void handleDownload(
                    detailQuery.data!.id,
                    detailQuery.data!.sha256,
                    detailQuery.data!.filename,
                  )
                }
              >
                <Download className="mr-2 h-4 w-4" />
                {t('accountingExport.actions.downloadCsv')}
              </Button>
            </div>
          ) : (
            <div className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
              <Eye className="h-4 w-4" />
              {t('accountingExport.detail.selectRun')}
            </div>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog open={overlapDialogOpen} onOpenChange={setOverlapDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('accountingExport.overlap.dialogTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('accountingExport.overlap.dialogDescription', { system: exportSystem })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void runGenerate(true)}>
              {t('accountingExport.actions.generateAnyway')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
