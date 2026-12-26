import * as React from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useMarkReceiptPrinted, useRegisterReceipts, type RegisterReceipt } from '@/api/cash-registers'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { SettlementReceiptQr } from '@/components/finance/SettlementReceiptQr'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

const PRINT_CSS = `
@page { size: A4; margin: 20mm; }
@media print {
  body * { visibility: hidden; }
  #register-receipt, #register-receipt * { visibility: visible; }
  #register-receipt { display: block !important; position: absolute; inset: 0 0 auto 0; width: 100%; background: Canvas; color: CanvasText; }
}
`

function ReceiptBody({ receipt }: { receipt: RegisterReceipt }) {
  const { t } = useTranslation('settings')
  const rows = [
    ['company', receipt.companyName],
    ['register', receipt.registerName],
    ['registerNumber', receipt.registerNumber ?? '–'],
    ['receiptNumber', receipt.receiptNumber],
    ['signedAt', formatDateTime(receipt.signedAt, { timeZone: 'Europe/Vienna' })],
    ['check', t(`cashRegisters.receipt.result.${receipt.check}`)],
  ] as const
  return (
    <div className="space-y-3">
      <h3 className="font-medium">{t(`cashRegisters.receipt.type.${receipt.type}`)}</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(([key, value]) => (
          <React.Fragment key={key}>
            <dt className="text-muted-foreground">{t(`cashRegisters.receipt.${key}`)}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </React.Fragment>
        ))}
      </dl>
      {receipt.qrCodeData ? <SettlementReceiptQr data={receipt.qrCodeData} /> : null}
    </div>
  )
}

function ReceiptList({ siteId, registerId }: { siteId: string; registerId: string }) {
  const { t } = useTranslation('settings')
  const { data, error, isLoading } = useRegisterReceipts(siteId, registerId, true)
  const markPrinted = useMarkReceiptPrinted(siteId, registerId)
  const canRecordPrint = can(useAccess(), 'cash_register.manage')
  const [printing, setPrinting] = React.useState<RegisterReceipt | null>(null)

  if (isLoading) return <SettingsTabLoadingState className="min-h-[120px]" />
  if (!data) {
    return <p role="alert" className="text-sm text-destructive">{getErrorMessage(error, t('cashRegisters.receipt.loadFailed'))}</p>
  }
  if (!data.length) return <p className="text-sm text-muted-foreground">{t('cashRegisters.receipt.empty')}</p>

  const print = (receipt: RegisterReceipt) => {
    // The sheet has to be in the document before the print dialog reads it.
    flushSync(() => setPrinting(receipt))
    window.print()
    if (!canRecordPrint) return
    markPrinted.mutate(receipt.id, {
      onError: (failure) => toast.error(getErrorMessage(failure, t('cashRegisters.receipt.printFailed'))),
    })
  }

  return (
    <ul className="space-y-4">
      {data.map((receipt) => (
        <li key={receipt.id} className="space-y-3 rounded-lg border p-3">
          <ReceiptBody receipt={receipt} />
          {receipt.printedAt ? (
            <p className="text-xs text-muted-foreground">
              {t('cashRegisters.receipt.printedAt', { date: formatDateTime(receipt.printedAt) })}
            </p>
          ) : null}
          <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => print(receipt)}>
            {t('cashRegisters.receipt.print')}
          </Button>
        </li>
      ))}
      {printing
        ? createPortal(
            <>
              <style>{PRINT_CSS}</style>
              <div id="register-receipt" className="hidden" data-testid="register-receipt-print">
                <ReceiptBody receipt={printing} />
              </div>
            </>,
            document.body,
          )
        : null}
    </ul>
  )
}

/** Start and final receipt of an Austrian register, with their print (AUT-4498). */
export function RegisterReceiptsDialog({ siteId, registerId, registerName }: { siteId: string; registerId: string; registerName: string }) {
  const { t } = useTranslation('settings')
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="max-sm:min-h-11">{t('cashRegisters.receipt.open')}</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('cashRegisters.receipt.title', { name: registerName })}</DialogTitle>
        </DialogHeader>
        <ReceiptList siteId={siteId} registerId={registerId} />
      </DialogContent>
    </Dialog>
  )
}
