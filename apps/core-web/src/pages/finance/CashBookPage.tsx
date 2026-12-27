import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { fetchRegisterEntry, useCashBook, type CashBook } from '@/api/cash-book'
import { useZeroReceipt } from '@/api/register-payments'
import { CashBookEntries, PendingApprovals, SafeHistory } from '@/components/finance/cash-book/cash-book-lists'
import { ClosingDialog } from '@/components/finance/cash-book/closing-dialog'
import { ClosingList, OpenDayNotice } from '@/components/finance/cash-book/closing-list'
import { ReportDialog } from '@/components/finance/cash-book/report-dialog'
import { MovementDialog, type MovementKind } from '@/components/finance/cash-book/movement-dialog'
import { OldPaymentDialog, OldPayoutDialog } from '@/components/finance/cash-book/old-document-dialog'
import { SafeDialog } from '@/components/finance/cash-book/safe-dialog'
import { RegisterReceiptStep } from '@/components/finance/register-payment/RegisterReceiptStep'
import { REGISTER_DIALOG_CLASS } from '@/components/finance/register-payment/RegisterPaymentDialog'
import { PageHeader } from '@/components/layout/PageHeader'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { InfoHint } from '@/components/ui/info-hint'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createCashBookActions, type CashBookActionKey } from '@/features/actions/cash-book-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'

type ReceiptPayment = Awaited<ReturnType<typeof fetchRegisterEntry>>

const MOVEMENT_KINDS: CashBookActionKey[] = ['transfer', 'expense', 'otherIncome', 'private']

/** The actions that make sense here: the zero receipt is Austrian, private money needs a private owner. */
function offeredActions(book: CashBook): CashBookActionKey[] {
  const keys: CashBookActionKey[] = []
  if (book.registerId) {
    keys.push('transfer', 'expense', 'otherIncome')
    if (book.privateAllowed) keys.push('private')
    keys.push('oldPayment', 'oldPayout')
    if (book.country === 'AT') keys.push('zeroReceipt')
  }
  if (book.usesRegister) keys.push('safeDeposit', 'safeCount')
  if (book.registerId) keys.push('closing', 'report')
  return keys
}

function Balance({ label, amount, hint }: { label: string; amount: string; hint?: string }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex items-center gap-1">
        <p className="text-sm text-muted-foreground">{label}</p>
        {hint ? <InfoHint label={label}>{hint}</InfoHint> : null}
      </div>
      <p className="text-2xl font-semibold tabular-nums">{formatCurrency(Number(amount))}</p>
    </div>
  )
}

function RegisterPicker({ book, onSelect }: { book: CashBook; onSelect: (id: string) => void }) {
  const { t } = useTranslation('finance')
  if (book.registers.length < 2) return null
  return (
    <label className="flex flex-col gap-1 text-sm sm:max-w-xs">
      {t('register.register')}
      <select
        value={book.registerId ?? ''}
        onChange={(event) => onSelect(event.target.value)}
        className="min-h-11 rounded-md border bg-background px-3 text-base md:text-sm"
      >
        {book.registers.map((register) => (
          <option key={register.id} value={register.id}>
            {register.name}
          </option>
        ))}
      </select>
    </label>
  )
}

/** The receipt of an old invoice that was just taken or paid out: printed or offered like every payment. */
function OldReceiptDialog({ siteId, payment, onClose }: { siteId: string; payment: ReceiptPayment; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const [finishable, setFinishable] = useState(false)
  return (
    <Dialog open onOpenChange={(open) => (!open && finishable ? onClose() : undefined)}>
      <DialogContent className={REGISTER_DIALOG_CLASS} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('register.receipt.title', { number: payment.number })}</DialogTitle>
        </DialogHeader>
        <RegisterReceiptStep
          siteId={siteId}
          payment={payment}
          customerEmail={null}
          onDone={onClose}
          onFinishable={() => setFinishable(true)}
        />
      </DialogContent>
    </Dialog>
  )
}

function ClosingViewDialog({
  kind,
  ...props
}: {
  kind: 'closing' | 'report'
  siteId: string
  registerId: string
  access: Access
  onClose: () => void
}) {
  return kind === 'closing' ? <ClosingDialog {...props} /> : <ReportDialog {...props} />
}

function OldDocumentDialog({
  siteId,
  book,
  kind,
  onClose,
  onBooked,
}: {
  siteId: string
  book: CashBook
  kind: 'oldPayment' | 'oldPayout'
  onClose: () => void
  onBooked: (movementId: string) => void
}) {
  const registerId = book.registerId ?? ''
  if (kind === 'oldPayment') {
    return <OldPaymentDialog siteId={siteId} registerId={registerId} onClose={onClose} onBooked={onBooked} />
  }
  const till = Number(book.registers.find((register) => register.id === registerId)?.expectedCash ?? 0)
  return <OldPayoutDialog siteId={siteId} registerId={registerId} till={till} onClose={onClose} onBooked={onBooked} />
}

function CashBookDialog({
  siteId,
  book,
  kind,
  access,
  onClose,
  onBooked,
}: {
  access: Access
  siteId: string
  book: CashBook
  kind: CashBookActionKey
  onClose: () => void
  onBooked: (movementId: string) => void
}) {
  const registerId = book.registerId ?? ''
  if (kind === 'closing' || kind === 'report') {
    return <ClosingViewDialog siteId={siteId} registerId={registerId} access={access} kind={kind} onClose={onClose} />
  }
  if (kind === 'safeDeposit' || kind === 'safeCount') {
    return <SafeDialog siteId={siteId} balance={Number(book.safeBalance)} kind={kind} onClose={onClose} />
  }
  if (kind === 'oldPayment' || kind === 'oldPayout') {
    return <OldDocumentDialog siteId={siteId} book={book} kind={kind} onClose={onClose} onBooked={onBooked} />
  }
  if (!MOVEMENT_KINDS.includes(kind)) return null
  return <MovementDialog siteId={siteId} book={book} registerId={registerId} kind={kind as MovementKind} onClose={onClose} />
}

function Balances({ book }: { book: CashBook }) {
  const { t } = useTranslation('finance')
  const register = book.registers.find((item) => item.id === book.registerId)
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {register ? <Balance label={t('cashBook.expectedCash')} amount={register.expectedCash} hint={t('cashBook.expectedHint')} /> : null}
      <Balance label={t('cashBook.safe.balance')} amount={book.safeBalance} hint={t('cashBook.safe.balanceHint')} />
    </div>
  )
}

function ActionBar({ book, access, onOpen }: { book: CashBook; access: Access; onOpen: (key: CashBookActionKey) => void }) {
  const { t } = useTranslation('finance')
  const offered = useMemo(() => offeredActions(book), [book])
  const actions = useMemo(() => createCashBookActions(t), [t])
  const definitions = useMemo(() => offered.map((key) => actions[key]), [offered, actions])
  const context = useMemo(() => ({ open: onOpen }), [onOpen])
  const record = useMemo(() => ({}), [])
  usePublishPageActions(definitions, record, context, access)
  return (
    <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
      {offered.map((key) => (
        <RegistryActionButton
          key={key}
          action={actions[key]}
          record={record}
          runContext={context}
          access={access}
          className="h-auto min-h-11 whitespace-normal"
        />
      ))}
    </div>
  )
}

/** What belongs to the chosen till; nothing without one. */
function RegisterSections({ siteId, book, access }: { siteId: string; book: CashBook; access: Access }) {
  const registerId = book.registerId
  if (!registerId) return null
  return (
    <>
      <PendingApprovals siteId={siteId} registerId={registerId} access={access} />
      <CashBookEntries
        key={registerId}
        siteId={siteId}
        registerId={registerId}
        entries={book.entries}
        nextCursor={book.entriesNextCursor ?? null}
        access={access}
      />
    </>
  )
}

function CashBookContent({ siteId, book, onSelectRegister }: { siteId: string; book: CashBook; onSelectRegister: (id: string) => void }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [open, setOpen] = useState<CashBookActionKey | null>(null)
  const [receipt, setReceipt] = useState<ReceiptPayment | null>(null)
  const showReceipt = async (movementId: string) => setReceipt(await fetchRegisterEntry(siteId, movementId))
  const zeroReceipt = useZeroReceipt(siteId)
  // The zero receipt asks for nothing, so it is created at once.
  const run = (key: CashBookActionKey) => {
    if (key !== 'zeroReceipt') return setOpen(key)
    if (zeroReceipt.isPending) return
    zeroReceipt.mutate(book.registerId ?? '', {
      onSuccess: setReceipt,
      onError: (error) => toast.error(getErrorMessage(error, t('cashBook.failed'))),
    })
  }

  if (!book.usesRegister) {
    return (
      <Empty>
        <EmptyDescription>{t('cashBook.noAcpRegister')}</EmptyDescription>
      </Empty>
    )
  }

  const registerId = book.registerId ?? ''
  return (
    <>
      <RegisterPicker book={book} onSelect={onSelectRegister} />
      {registerId ? null : <p className="text-sm text-muted-foreground">{t('register.noRegister')}</p>}
      <OpenDayNotice siteId={siteId} registerId={registerId} access={access} />
      <Balances book={book} />
      <ActionBar book={book} access={access} onOpen={run} />
      <RegisterSections siteId={siteId} book={book} access={access} />
      <ClosingList siteId={siteId} registerId={registerId} access={access} />
      <SafeHistory
        siteId={siteId}
        registerId={registerId}
        entries={book.safeEntries}
        nextCursor={book.safeEntriesNextCursor ?? null}
      />
      {open ? (
        <CashBookDialog
          access={access}
          siteId={siteId}
          book={book}
          kind={open}
          onClose={() => setOpen(null)}
          onBooked={(movementId) => void showReceipt(movementId)}
        />
      ) : null}
      {receipt ? <OldReceiptDialog siteId={siteId} payment={receipt} onClose={() => setReceipt(null)} /> : null}
    </>
  )
}

/** AUT-4490: "Kassenbuch": what is in the till and the safe, and every movement that is no invoice payment. */
export default function CashBookPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const siteId = useAuthSession().data?.activeSiteId ?? undefined
  const [registerId, setRegisterId] = useState('')
  const book = useCashBook(siteId, registerId)

  return (
    <div className="space-y-4 pb-20 sm:pb-0">
      <PageHeader
        className="mb-0"
        title={t('cashBook.title')}
        badge={<InfoHint label={t('cashBook.pageHintLabel')}>{t('cashBook.pageHint')}</InfoHint>}
      />
      {book.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(book.error, t('cashBook.failed'))}
        </p>
      ) : null}
      {siteId && book.data ? (
        <CashBookContent siteId={siteId} book={book.data} onSelectRegister={setRegisterId} />
      ) : null}
    </div>
  )
}
