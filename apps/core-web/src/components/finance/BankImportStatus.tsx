import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ChevronDown, History } from 'lucide-react'
import {
  type BankImportAccount,
  type BankStatementImportItem,
  useBankImportAccounts,
  useBankImportHistory,
} from '@/api/useBankReconciliation'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDateTime, formatIsoDateOnly } from '@/lib/format'
import { BalanceWarning, ImportBalances } from './bank-import-balances'
import { cn } from '@/lib/utils'

export function shortIban(iban: string): string {
  return iban.length > 8 ? `${iban.slice(0, 4)}…${iban.slice(-4)}` : iban
}

function PeriodText({ item }: { item: BankStatementImportItem }) {
  const { t } = useTranslation('finance')
  if (!item.booking_from || !item.booking_to) return <>{t('bankReconciliation.imports.noEntries')}</>
  return (
    <>
      {formatIsoDateOnly(item.booking_from)} – {formatIsoDateOnly(item.booking_to)}
    </>
  )
}

function GapWarning({ account }: { account: BankImportAccount }) {
  const { t } = useTranslation('finance')
  if (account.gaps.length === 0) return null
  return (
    <Alert variant="destructive" className="mt-2 flex items-start gap-2" data-testid="bank-import-gap">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div>
        <p className="font-medium">{t('bankReconciliation.imports.gapHint')}</p>
        <ul className="mt-1">
          {account.gaps.map((gap) => (
            <li key={gap.from}>
              {gap.from === gap.to
                ? t('bankReconciliation.imports.gapSingle', { date: formatIsoDateOnly(gap.from) })
                : t('bankReconciliation.imports.gap', {
                    from: formatIsoDateOnly(gap.from),
                    to: formatIsoDateOnly(gap.to),
                  })}
            </li>
          ))}
        </ul>
      </div>
    </Alert>
  )
}

function AccountRow({ account, onOpenHistory }: { account: BankImportAccount; onOpenHistory: () => void }) {
  const { t } = useTranslation('finance')
  const last = account.last_import
  return (
    <li className="py-3 first:pt-0 last:pb-0 lg:py-1.5" data-testid="bank-import-account">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-sm lg:flex lg:flex-wrap lg:items-baseline lg:gap-x-3">
          <p className="font-medium">
            {t('bankReconciliation.imports.last')}: {shortIban(account.receiving_iban)}
          </p>
          <p className="text-muted-foreground">
            {account.booked_until
              ? t('bankReconciliation.imports.bookedUntil', { date: formatIsoDateOnly(account.booked_until) })
              : t('bankReconciliation.imports.noEntries')}
            {' · '}
            {t('bankReconciliation.imports.uploadedBy', {
              user: last.uploaded_by ?? t('bankReconciliation.imports.unknownUser'),
              date: formatDateTime(last.createdAt),
            })}
          </p>
        </div>
        <Button variant="outline" size="sm" className="min-h-11 lg:min-h-9" onClick={onOpenHistory}>
          <History className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('bankReconciliation.imports.history')}
        </Button>
      </div>
      <GapWarning account={account} />
      <BalanceWarning account={account} />
    </li>
  )
}

function ImportHistorySheet({ iban, onClose }: { iban: string | null; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const history = useBankImportHistory(iban)
  const items = history.data?.pages.flatMap((page) => page.data) ?? []
  return (
    <Sheet open={iban !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent aria-describedby={undefined} className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{t('bankReconciliation.imports.historyTitle')}</SheetTitle>
          <p className="text-sm text-muted-foreground">
            {t('bankReconciliation.imports.account', { iban: iban ? shortIban(iban) : '' })}
          </p>
        </SheetHeader>
        <div className="mt-4 space-y-3">
          {history.isLoading ? <Skeleton className="h-16 w-full" /> : null}
          {history.isError ? (
            <Alert variant="destructive">
              <p>{t('bankReconciliation.imports.loadFailed')}</p>
              <Button variant="outline" size="sm" className="mt-2 min-h-11" onClick={() => void history.refetch()}>
                {t('bankReconciliation.imports.retry')}
              </Button>
            </Alert>
          ) : null}
          {history.isSuccess && items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('bankReconciliation.imports.historyEmpty')}</p>
          ) : null}
          <ul className="space-y-3">
            {items.map((item) => (
              <li key={item.id} className="rounded-md border p-3 text-sm" data-testid="bank-import-history-item">
                <p className="font-medium">
                  <PeriodText item={item} />
                </p>
                <p className="text-muted-foreground">
                  {t('bankReconciliation.imports.entries', {
                    imported: item.imported_count,
                    duplicates: item.duplicate_count,
                  })}
                </p>
                <ImportBalances item={item} />
                {item.skipped_zero_count + item.rejected_future_count > 0 ? (
                  <p className="text-muted-foreground">
                    {t('bankReconciliation.imports.skipped', {
                      zero: item.skipped_zero_count,
                      future: item.rejected_future_count,
                    })}
                  </p>
                ) : null}
                {item.skipped_pending_count > 0 ? (
                  <p className="text-muted-foreground">
                    {t('bankReconciliation.imports.pending', { count: item.skipped_pending_count })}
                  </p>
                ) : null}
                {item.warnings.map((warning) => (
                  <p key={`${warning.entry}-${warning.bankRef}`} className="text-xs text-warning">
                    {t('bankReconciliation.imports.warningFuture', {
                      entry: warning.entry,
                      ref: warning.bankRef,
                      date: formatIsoDateOnly(warning.bookingDate),
                    })}
                  </p>
                ))}
                <p className="text-muted-foreground">
                  {t('bankReconciliation.imports.uploadedBy', {
                    user: item.uploaded_by ?? t('bankReconciliation.imports.unknownUser'),
                    date: formatDateTime(item.createdAt),
                  })}
                </p>
                <p className="truncate text-xs text-muted-foreground">{item.file_name}</p>
              </li>
            ))}
          </ul>
          {history.hasNextPage ? (
            <Button
              variant="outline"
              className="min-h-11 w-full"
              disabled={history.isFetchingNextPage}
              onClick={() => void history.fetchNextPage()}
            >
              {t('bankReconciliation.imports.loadMore')}
            </Button>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** The oldest "booked until" of all accounts: up to this day every account is covered. */
function oldestBookedUntil(accounts: readonly BankImportAccount[]): string | null {
  return accounts.flatMap((account) => account.booked_until ?? []).sort()[0] ?? null
}

function SummaryMarker({ label }: { label: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1 font-medium text-destructive">
      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
      {label}
    </span>
  )
}

/** One line for all accounts; the account rows open below it. */
function CollapsedAccounts({ accounts, children }: { accounts: readonly BankImportAccount[]; children: ReactNode }) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  const bookedUntil = oldestBookedUntil(accounts)
  return (
    <>
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-2 text-left text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        data-action-exempt="ui-state"
        data-testid="bank-import-summary"
        aria-expanded={open}
        aria-controls="bank-import-accounts"
        onClick={() => setOpen(!open)}
      >
        <span className="min-w-0 flex-1 truncate">
          {bookedUntil
            ? t('bankReconciliation.imports.summaryUntil', { date: formatIsoDateOnly(bookedUntil) })
            : t('bankReconciliation.imports.noEntries')}
          {' · '}
          {t('bankReconciliation.imports.accountCount', { count: accounts.length })}
        </span>
        {accounts.some((account) => account.gaps.length > 0) ? (
          <SummaryMarker label={t('bankReconciliation.imports.gapShort')} />
        ) : null}
        {accounts.some((account) => account.balance_issues.length > 0) ? (
          <SummaryMarker label={t('bankReconciliation.imports.balanceShort')} />
        ) : null}
        <ChevronDown className={cn('h-4 w-4 shrink-0', open && 'rotate-180')} aria-hidden="true" />
      </button>
      <div id="bank-import-accounts" className="border-t py-3" hidden={!open}>
        {children}
      </div>
    </>
  )
}

export function BankImportStatus({ collapsible = false }: { collapsible?: boolean }) {
  const { t } = useTranslation('finance')
  const accounts = useBankImportAccounts()
  const [historyIban, setHistoryIban] = useState<string | null>(null)
  const rows = accounts.data?.data ?? []
  const list = (
    <ul className="divide-y">
      {rows.map((account) => (
        <AccountRow
          key={account.receiving_iban}
          account={account}
          onOpenHistory={() => setHistoryIban(account.receiving_iban)}
        />
      ))}
    </ul>
  )

  return (
    <section
      aria-label={t('bankReconciliation.imports.title')}
      className={cn('rounded-lg border', collapsible ? 'px-3' : 'p-4 lg:py-2')}
    >
      {accounts.isLoading ? <Skeleton className="h-10 w-full" /> : null}
      {accounts.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive">
          <p role="alert">{t('bankReconciliation.imports.loadFailed')}</p>
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={() => void accounts.refetch()}>
            {t('bankReconciliation.imports.retry')}
          </Button>
        </div>
      ) : null}
      {accounts.isSuccess && accounts.data.data.length === 0 ? (
        <p className={cn('text-sm text-muted-foreground', collapsible && 'py-3')}>
          {t('bankReconciliation.imports.empty')}
        </p>
      ) : null}
      {accounts.isSuccess && rows.length > 0 ? (
        collapsible ? <CollapsedAccounts accounts={rows}>{list}</CollapsedAccounts> : list
      ) : null}
      <ImportHistorySheet iban={historyIban} onClose={() => setHistoryIban(null)} />
    </section>
  )
}
