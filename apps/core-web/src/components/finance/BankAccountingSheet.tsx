import { useCallback, useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Download, FileSpreadsheet, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  type BankExportBatch,
  downloadBankExportBatch,
  useBankExportBatches,
  useCreateBankExport,
} from '@/api/useBankAccounting'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  type BankImportAccount,
  type BankTransactionSummary,
  useBankImportAccounts,
} from '@/api/useBankReconciliation'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { shortIban } from '@/components/finance/BankImportStatus'
import { BankFollowUpSection } from '@/components/finance/bank-follow-up-section'
import { getErrorMessage, getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

type EntityAccount = { legalEntityId: string; label: string }

/** One entry per legal entity; an entity with several accounts lists them together. */
function groupByEntity(accounts: BankImportAccount[]): EntityAccount[] {
  const byEntity = new Map<string, string[]>()
  for (const account of accounts) {
    const ibans = byEntity.get(account.legal_entity_id) ?? []
    ibans.push(shortIban(account.receiving_iban))
    byEntity.set(account.legal_entity_id, ibans)
  }
  return [...byEntity].map(([legalEntityId, ibans]) => ({ legalEntityId, label: ibans.join(', ') }))
}

/** Allocations and reversals of a batch; a part with zero entries is left out. */
function batchCounts(batch: BankExportBatch, t: TFunction<'finance'>): string {
  return [
    batch.allocation_count > 0 ? t('bankReconciliation.accounting.batchAllocations', { count: batch.allocation_count }) : null,
    batch.reversal_count > 0 ? t('bankReconciliation.accounting.batchReversals', { count: batch.reversal_count }) : null,
  ]
    .filter(Boolean)
    .join(', ')
}

function BatchRow({ batch }: { batch: BankExportBatch }) {
  const { t } = useTranslation('finance')
  const [busy, setBusy] = useState(false)
  const download = async () => {
    setBusy(true)
    try {
      await downloadBankExportBatch(batch)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('bankReconciliation.accounting.downloadFailed')))
    } finally {
      setBusy(false)
    }
  }
  return (
    <li className="flex items-center justify-between gap-2 py-2 text-sm" data-testid="bank-export-batch">
      <div className="min-w-0">
        <p className="font-medium">{t('bankReconciliation.accounting.batch', { number: batch.sequence })}</p>
        <p className="text-muted-foreground">{batchCounts(batch, t)}</p>
        <p className="truncate text-xs text-muted-foreground">
          {[batch.created_by, formatDateTime(batch.createdAt)].filter(Boolean).join(' · ')}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="min-h-11 shrink-0 sm:min-h-9"
        disabled={busy}
        aria-label={t('bankReconciliation.accounting.downloadAria', { number: batch.sequence })}
        onClick={() => void download()}
      >
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" aria-hidden="true" />}
        {t('bankReconciliation.accounting.download')}
      </Button>
    </li>
  )
}

function EntityExport({ account, enabled }: { account: EntityAccount; enabled: boolean }) {
  const { t } = useTranslation('finance')
  const batches = useBankExportBatches(account.legalEntityId, enabled)
  const create = useCreateBankExport()
  const items = batches.data?.pages.flatMap((page) => page.data) ?? []

  const createExport = async () => {
    let batch: BankExportBatch
    try {
      batch = await create.mutateAsync(account.legalEntityId)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('bankReconciliation.accounting.exportFailed')))
      return
    }
    toast.success(t('bankReconciliation.accounting.exported', { number: batch.sequence }))
    try {
      await downloadBankExportBatch(batch)
    } catch (error: unknown) {
      // The batch exists; only the file is missing, so point to the history instead of a second export.
      toast.error(getErrorMessage(error, t('bankReconciliation.accounting.downloadFailed')))
    }
  }

  return (
    <section className="space-y-2 rounded-md border p-3" data-testid="bank-export-entity">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{t('bankReconciliation.accounting.account', { iban: account.label })}</h3>
        <Button className="min-h-11 sm:min-h-9" disabled={create.isPending} onClick={() => void createExport()}>
          {create.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {t('bankReconciliation.accounting.export')}
        </Button>
      </div>
      {batches.isLoading ? <Skeleton className="h-12 w-full" /> : null}
      {batches.isError ? (
        <Alert variant="destructive">
          {getPermissionAwareErrorMessage(batches.error, t('bankReconciliation.accounting.loadFailed'))}
        </Alert>
      ) : null}
      {batches.isSuccess && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('bankReconciliation.accounting.historyEmpty')}</p>
      ) : null}
      <ul className="divide-y">
        {items.map((batch) => (
          <BatchRow key={batch.id} batch={batch} />
        ))}
      </ul>
      {batches.hasNextPage ? (
        <Button
          variant="outline"
          className="min-h-11 w-full sm:min-h-9"
          disabled={batches.isFetchingNextPage}
          onClick={() => void batches.fetchNextPage()}
        >
          {t('bankReconciliation.accounting.loadMore')}
        </Button>
      ) : null}
    </section>
  )
}

function ExportSection({ open }: { open: boolean }) {
  const { t } = useTranslation('finance')
  const accounts = useBankImportAccounts()
  const entities = useMemo(() => groupByEntity(accounts.data?.data ?? []), [accounts.data])
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold">{t('bankReconciliation.accounting.exportHeading')}</h2>
        <InfoHint label={t('bankReconciliation.accounting.exportHintLabel')}>
          {t('bankReconciliation.accounting.exportHint')}
        </InfoHint>
      </div>
      {accounts.isLoading ? <Skeleton className="h-16 w-full" /> : null}
      {accounts.isSuccess && entities.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('bankReconciliation.accounting.noAccounts')}</p>
      ) : null}
      {entities.map((account) => (
        <EntityExport key={account.legalEntityId} account={account} enabled={open} />
      ))}
    </div>
  )
}

export function BankAccountingSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation('finance')
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent aria-describedby={undefined} className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{t('bankReconciliation.accounting.title')}</SheetTitle>
        </SheetHeader>
        <div className="mt-4 space-y-6" data-testid="bank-accounting-sheet">
          <ExportSection open={open} />
          <BankFollowUpSection open={open} />
          <Button asChild variant="link" className="min-h-11 px-0 sm:min-h-9">
            <Link to={APP_ROUTE_PATHS.accountingExportReadiness}>{t('bankReconciliation.accounting.readinessLink')}</Link>
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** Open state of the accounting sheet; only members who manage reconciliation can open it. */
export function useBankAccountingSheet() {
  const canExport = can(useAccess(), 'bank_reconciliation.manage')
  const [requested, setOpen] = useState(false)
  const openAccounting = useCallback(() => setOpen(true), [])
  return { canExport, open: requested && canExport, setOpen, openAccounting }
}

export function BankAccountingButton({
  enabled,
  summary,
  onOpen,
}: {
  enabled: boolean
  summary: BankTransactionSummary | undefined
  onOpen: () => void
}) {
  const { t } = useTranslation('finance')
  if (!enabled) return null
  const followUpCount = summary?.followUpCount ?? 0
  return (
    <Button variant="outline" className="max-lg:min-h-11" data-action-id={ENTITY_ACTION_IDS.bankAccountingOpen} onClick={onOpen}>
      <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />
      {t('bankReconciliation.accounting.open')}
      {followUpCount > 0 ? (
        <span className="ml-1.5 tabular-nums text-muted-foreground" data-testid="bank-follow-up-count">
          ({followUpCount})
        </span>
      ) : null}
    </Button>
  )
}
