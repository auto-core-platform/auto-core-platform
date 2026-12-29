import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import type { DocumentNotice } from '@/components/document/DocumentNotices'
import { CustomerCreditLine, parseCustomerCredit } from '@/components/finance/CustomerCreditNotice'
import { paymentBlocker, type InvoicePayments } from '@/components/finance/use-invoice-payments'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import type { InvoiceSiteState } from './use-invoice-site'

/** Payments are recorded at the invoice's site: says so before anyone looks for the button. */
function useSiteNotice(site: InvoiceSiteState): DocumentNotice[] {
  const { t } = useTranslation('sales')
  if (!site.isOtherSite) return []
  const name = site.siteName ?? t('invoices.detail.otherSite.unknown')
  const text = site.canSwitch ? t('invoices.detail.otherSite.switchable', { site: name }) : t('invoices.detail.otherSite.noAccess', { site: name })
  return [{ id: 'site', tone: 'info', content: <span role="status" data-testid="invoice-other-site-notice">{text}</span> }]
}

/** Why this member cannot take the money here, only while no other way is offered. */
function noPaymentReason({ manual, canOpenBank, offered }: InvoicePayments) {
  if (canOpenBank || offered.includes('transfer')) return null
  return manual === 'fiscalOff' || manual === 'adminOnly' ? manual : null
}

function usePaymentNotices(payments: InvoicePayments): DocumentNotice[] {
  const { t } = useTranslation('finance', { useSuspense: false })
  const blocker = paymentBlocker(payments)
  const reason = noPaymentReason(payments)
  return [
    ...(blocker ? [{ id: 'blocked', tone: 'warning' as const, content: t(`settlement.blocked.${blocker}`) }] : []),
    ...(reason ? [{ id: 'payment', tone: 'info' as const, content: t(`settlement.${reason}`) }] : []),
  ]
}

/** What the reader has to know before working with the invoice, the most important first. */
export function useInvoiceNotices(invoice: Invoice, { site, payments, groupsFailed }: { site: InvoiceSiteState; payments: InvoicePayments; groupsFailed: boolean }) {
  const { t } = useTranslation('sales')
  const isFinanceReady = useLazyNamespaceBundleReady(['finance']).status === 'ready'
  const siteNotices = useSiteNotice(site)
  const paymentNotices = usePaymentNotices(payments)
  const credit = invoice.customer_credit_amount
  const notices: DocumentNotice[] = [...siteNotices]
  if (isFinanceReady) {
    notices.push(...paymentNotices)
    if (parseCustomerCredit(credit) > 0) notices.push({ id: 'credit', tone: 'info', content: <CustomerCreditLine amount={credit} /> })
  }
  if (groupsFailed) notices.push({ id: 'groups', tone: 'warning', content: t('invoices.detail.taskGroupsFailed') })
  return notices
}
