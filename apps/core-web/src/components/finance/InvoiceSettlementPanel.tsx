import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { FiscalReceiptSummary, SettlementPaymentSummary } from '@/api/useInvoiceSettlement'
import { SettlementReceiptQr } from '@/components/finance/SettlementReceiptQr'
import { formatCurrency, formatIsoDateOnlyLocalized, formatIsoDateTimeInZone } from '@/lib/format'
import { FinanceLocaleGate } from '@/components/finance/FinanceLocaleGate'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { takesNoRegisterPayment } from './invoice-settlement-state'

function formatRksvTimestamp(
  timeSignature: number | null,
  timeZone: string,
): string | null {
  if (!timeSignature) return null
  return formatIsoDateTimeInZone(timeSignature * 1000, timeZone)
}

function SignedReceiptDetails({
  receipt,
  timeZone,
}: {
  receipt: FiscalReceiptSummary
  timeZone: string
}) {
  const { t } = useTranslation('finance')
  const outage =
    receipt.signed === false ||
    receipt.hints?.includes('Sicherheitseinrichtung ausgefallen')
  const rksvDate = formatRksvTimestamp(receipt.timeSignature, timeZone)

  return (
    <div className="space-y-3 rounded-md border p-4 text-sm text-foreground">
      <p className="font-medium">
        {t('settlement.receiptLabel', {
          number: receipt.receiptNumber ?? receipt.providerReceiptId,
        })}
      </p>
      {rksvDate ? <p>{t('settlement.rksvDate', { date: rksvDate })}</p> : null}
      {receipt.cashRegisterSerialNumber ? (
        <p>{t('settlement.registerSerial', { serial: receipt.cashRegisterSerialNumber })}</p>
      ) : null}
      {outage ? (
        <p className="font-medium text-warning">{t('settlement.securityOutage')}</p>
      ) : null}
      {receipt.qrCodeData ? <SettlementReceiptQr data={receipt.qrCodeData} /> : null}
    </div>
  )
}

function PaymentDetails({ payment }: { payment: SettlementPaymentSummary }) {
  const { t, i18n } = useTranslation('finance')
  const method =
    payment.method === 'CASH'
      ? t('settlement.methodCash')
      : payment.method === 'CARD'
        ? t('settlement.methodCard')
        : payment.method === 'BANK_TRANSFER'
          ? t('settlement.methodBank')
          : payment.method
  const head =
    payment.externalReceiptNumber && payment.externalReceiptDate
      ? t('settlement.paymentDetails', {
          method,
          number: payment.externalReceiptNumber,
          date: formatIsoDateOnlyLocalized(payment.externalReceiptDate, i18n.language),
        })
      : t('settlement.paymentDetailsNoReceipt', { method })
  const by = payment.recordedByName
    ? t('settlement.recordedBy', { name: payment.recordedByName })
    : null
  return (
    <p className="text-sm text-foreground" data-testid="settlement-payment-details">
      {[head, by].filter(Boolean).join(' · ')}
    </p>
  )
}

type Props = {
  outstanding: number
  payment: SettlementPaymentSummary | null | undefined
  rksvMode?: string
  siteTimezone?: string
}

export function InvoiceSettlementPanel(props: Props) {
  if (takesNoRegisterPayment(props.rksvMode)) {
    return null
  }

  return (
    <FinanceLocaleGate>
      <InvoiceSettlementPanelLoaded {...props} />
    </FinanceLocaleGate>
  )
}

function InvoiceSettlementPanelLoaded({
  outstanding,
  payment,
  rksvMode,
  siteTimezone = 'Europe/Vienna',
}: Props) {
  const { t } = useTranslation('finance')

  const signedReceipt = payment?.fiscalReceipts.find(
    (receipt) => receipt.state === 'SIGNED' && receipt.qrCodeData,
  )
  const openReceipt = payment?.fiscalReceipts.find(
    (receipt) => receipt.state === 'PENDING' || receipt.state === 'UNKNOWN',
  )

  const fullyPaid = Boolean(payment) && outstanding <= 0

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base font-semibold">{t('settlement.title')}</CardTitle>
        <div className="flex flex-wrap gap-2">
          {payment ? (
            <StatusBadge
              status={payment.status}
              label={t('settlement.paymentBadge', {
                status: formatStatusLabel(payment.status),
              })}
            />
          ) : null}
          {openReceipt ? (
            <StatusBadge
              status={openReceipt.state}
              label={t('settlement.receiptBadge', {
                status: formatStatusLabel(openReceipt.state),
              })}
            />
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {fullyPaid ? null : (
          <p className="text-sm text-muted-foreground">
            {outstanding > 0
              ? t('settlement.outstanding', { amount: formatCurrency(outstanding) })
              : t('settlement.nothingOutstanding')}
          </p>
        )}
        {openReceipt ? (
          <p className="text-sm text-muted-foreground">{t('settlement.openReceiptHint')}</p>
        ) : null}
        {payment ? <PaymentDetails payment={payment} /> : null}
        {rksvMode === 'REQUIRED_EXTERNAL_KASSE' && !payment?.externalReceiptNumber ? (
          <p className="text-sm text-muted-foreground">{t('settlement.externalKasseHint')}</p>
        ) : null}
        {signedReceipt ? (
          <SignedReceiptDetails receipt={signedReceipt} timeZone={siteTimezone} />
        ) : null}
      </CardContent>
    </Card>
  )
}
