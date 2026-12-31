import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useCreateDraftInvoice, useIssueInvoice } from '@/api/invoices'
import type { CreateDraftInvoiceResponse, WorkshopOrder } from '@/api/types'
import { fetchWorkshopOrderCheckout, useWorkshopOrderCheckoutPreview, type WorkshopOrderCheckout } from '@/api/workshop-order-checkout'
import { ClientValidationError } from '@/api/api-error'
import { useVehicleHandover } from '@/components/workshop/use-vehicle-handover'
import type { IssueInvoice } from '@/components/checkout/checkout-types'
import { readIssuedInvoice } from '@/components/checkout/use-checkout'
import { canActOnReadyEmail } from '@/features/actions/action-role-predicates'
import { canHandOverVehicle } from '@/features/actions/work-order-handover-actions'
import { createWorkOrderCheckoutPayAction } from '@/features/actions/work-order-checkout-pay-action'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import type { UpcomingDiscount } from '../components/DiscountTakeoverLine'
import { mayCheckOutWorkshopOrder, workshopCheckoutOffer, type WorkshopCheckoutOffer } from '../workshop-checkout-offer'

type CreateDraft = Pick<ReturnType<typeof useCreateDraftInvoice>, 'mutateAsync'>

/** The customer's draft among those one call created; warranty and goodwill drafts stay as they are. */
function customerDraftId(created: CreateDraftInvoiceResponse): string | null {
  const invoices = created.invoices?.length ? created.invoices : [created]
  return invoices.find((invoice) => (invoice.cost_bearer ?? 'CUSTOMER') === 'CUSTOMER')?.id ?? null
}

/**
 * The customer's invoice through the existing steps (drafts, then issue). Each call reads what is there, so a
 * repeat after a failure creates nothing twice. Null: the customer gets no invoice.
 */
function useCustomerInvoice(orderId: string, createDraft: CreateDraft, blockedReason: string | null) {
  const issue = useIssueInvoice()
  const assertAllowed = () => {
    if (blockedReason) throw new ClientValidationError(blockedReason)
  }

  return async (onDraft: (invoiceId: string) => void) => {
    const fresh = await fetchWorkshopOrderCheckout(orderId)
    let invoiceId = fresh.invoice?.id ?? null
    if (!invoiceId && fresh.createsDrafts) {
      assertAllowed()
      invoiceId = customerDraftId(await createDraft.mutateAsync(orderId))
    }
    if (!invoiceId) return null
    onDraft(invoiceId)
    const current = await readIssuedInvoice(invoiceId)
    if (current.status !== 'DRAFT') return current
    assertAllowed()
    await issue.mutateAsync(invoiceId)
    return readIssuedInvoice(invoiceId)
  }
}

/** AUT-4829: the discount the next draft takes over, with the draft's total from the server. */
function upcomingDiscountOf(preview: WorkshopOrderCheckout | undefined): UpcomingDiscount | null {
  return preview?.discountTakeover ? { takeover: preview.discountTakeover, gross: preview.gross } : null
}

/** Whether the button is offered, and the snapshot the dialog opened with: the order changes while it runs. */
function useCheckoutOffer(order: WorkshopOrder, access: Access) {
  // Stock preparation has no customer to invoice.
  const relevant = order.purpose !== 'STOCK_PREP' && (order.status === 'COMPLETED' || order.status === 'INVOICED') && mayCheckOutWorkshopOrder(access)
  const preview = useWorkshopOrderCheckoutPreview(order, relevant)
  const offerOf = (data: typeof preview.data) =>
    workshopCheckoutOffer({ preview: data, access, status: order.status, handedOver: Boolean(order.vehicle_handed_over_at) })
  const [opened, setOpened] = useState<WorkshopCheckoutOffer | null>(null)

  const open = async () => {
    // Drafts, down payments and checks do not all show on the order: ask again before anything is shown.
    const fresh = offerOf((await preview.refetch()).data)
    if (fresh) setOpened(fresh)
  }

  return {
    offer: relevant ? offerOf(preview.data) : null,
    upcomingDiscount: relevant ? upcomingDiscountOf(preview.data) : null,
    opened,
    open,
    close: () => setOpened(null),
  }
}

/** "Fahrzeug übergeben" as the last step of the dialog. */
function useCheckoutHandover(order: WorkshopOrder, access: Access) {
  const { mutate } = useVehicleHandover()
  const orderStatus = order.status === 'INVOICED' ? 'INVOICED' : 'COMPLETED'
  return {
    mayHandOver:
      canActOnReadyEmail(access) &&
      canHandOverVehicle({ orderId: order.id, orderStatus, handedOverAt: order.vehicle_handed_over_at }),
    handOver: () =>
      mutate({
        orderId: order.id,
        orderStatus: order.status,
        vehicleLabel: order.vehicle.plate || formatVehicleLabel(order.vehicle),
      }),
  }
}

const LABEL_KEYS = { close: 'checkoutPay.close', collect: 'checkoutPay.collect', pay: 'checkoutPay.pay' } as const

function labelKeyOf(offer: WorkshopCheckoutOffer) {
  if (offer.mode === 'close') return LABEL_KEYS.close
  return offer.issued ? LABEL_KEYS.collect : LABEL_KEYS.pay
}

/** "Abrechnen und kassieren" of a workshop order (AUT-4738): whether it is offered and the open dialog. */
export function useWorkshopOrderCheckout(order: WorkshopOrder, createDraft: CreateDraft, invalidDiscount = false) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const { offer, upcomingDiscount, opened, open, close } = useCheckoutOffer(order, access)
  const handover = useCheckoutHandover(order, access)

  // An issued invoice is only collected: its discounts are fixed.
  const blocked = invalidDiscount && !(offer?.mode === 'pay' && offer.issued)
  const blockedReason = blocked ? t('checkoutSummary.disabledInvalidDiscount') : null
  const customerInvoice = useCustomerInvoice(order.id, createDraft, blockedReason)
  const issueInvoice: IssueInvoice = async (onDraft) => {
    const invoice = await customerInvoice(onDraft)
    if (!invoice) throw new Error(t('checkoutPay.nothingToPay'))
    return invoice
  }

  const label = offer ? t(labelKeyOf(offer)) : ''
  const action = useMemo(() => createWorkOrderCheckoutPayAction(label), [label])
  const record = useMemo(() => ({ id: order.id, invalidDiscount: blocked }), [order.id, blocked])
  const context = { run: () => void open() }
  const definitions = useMemo(() => (label ? [action] : []), [action, label])
  usePublishCurrentRecordActions('workshop_order', record, definitions, context, access, order.order_number ?? order.id)

  return {
    offered: offer !== null,
    upcomingDiscount,
    blockedReason,
    action,
    record,
    context,
    access,
    opened,
    close,
    issueInvoice,
    /** Issues what the customer gets for nothing and prepares the other drafts. */
    finishWithoutPayment: () => customerInvoice(() => undefined),
    ...handover,
  }
}

export type WorkshopOrderCheckoutStep = ReturnType<typeof useWorkshopOrderCheckout>
