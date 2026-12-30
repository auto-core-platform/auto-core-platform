import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { FiscalReceiptSummary, SettlementPaymentSummary } from '@/api/useInvoiceSettlement'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatIsoDateTimeInZone } from '@/lib/format'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { SettlementReceiptQr } from './SettlementReceiptQr'

const isOpen = ({ state }: FiscalReceiptSummary) => state === 'PENDING' || state === 'UNKNOWN'

function SignedReceipt({ receipt, timeZone }: { receipt: FiscalReceiptSummary; timeZone: string }) {
  const { t } = useTranslation('finance')
  const outage = receipt.signed === false || receipt.hints?.includes('Sicherheitseinrichtung ausgefallen')
  return (
    <div className="space-y-1">
      {outage ? <p className="font-medium text-warning">{t('settlement.securityOutage')}</p> : null}
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-primary underline-offset-4 hover:underline sm:pointer-fine:min-h-8">
          {t('settlement.receiptLabel', { number: receipt.receiptNumber ?? receipt.providerReceiptId })}
          <ChevronRight className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
        </summary>
        <div className="space-y-2 pb-1">
          {receipt.timeSignature ? <p>{t('settlement.rksvDate', { date: formatIsoDateTimeInZone(receipt.timeSignature * 1000, timeZone) })}</p> : null}
          {receipt.cashRegisterSerialNumber ? <p>{t('settlement.registerSerial', { serial: receipt.cashRegisterSerialNumber })}</p> : null}
          {receipt.qrCodeData ? <SettlementReceiptQr data={receipt.qrCodeData} /> : null}
        </div>
      </details>
    </div>
  )
}

/** The signed receipt of the latest payment, and the one whose signature is still open. */
export function SettlementReceiptDetails({ payment, timeZone = 'Europe/Vienna' }: { payment: SettlementPaymentSummary | null | undefined; timeZone?: string }) {
  const { t } = useTranslation('finance')
  const receipts = payment?.fiscalReceipts ?? []
  const signed = receipts.find((receipt) => receipt.state === 'SIGNED' && receipt.qrCodeData)
  const open = receipts.find(isOpen)
  return (
    <>
      {open ? (
        <div className="space-y-1">
          <StatusBadge status={open.state} label={t('settlement.receiptBadge', { status: formatStatusLabel(open.state) })} />
          <p className="text-xs text-muted-foreground">{t('settlement.openReceiptHint')}</p>
        </div>
      ) : null}
      {signed ? <SignedReceipt receipt={signed} timeZone={timeZone} /> : null}
    </>
  )
}
