import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { useRefreshInvoice } from './useTransferPayments'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type RegisterPaymentOptions = components['schemas']['RegisterPaymentOptionsDto']
export type RegisterPayment = components['schemas']['RegisterPaymentDto']
export type PayRegisterPaymentInput = components['schemas']['PayRegisterPaymentDto']
export type ReceiptOffer = components['schemas']['OfferRegisterReceiptDto']
export type ReceiptFormat = components['schemas']['PrintRegisterReceiptDto']['format']
type Opened = components['schemas']['RegisterPaymentOpenedDto']
type PaymentList = components['schemas']['RegisterPaymentListDto']

export const registerPaymentKeys = {
  all: ['register-payments'] as const,
  options: (siteId: string, invoiceId: string) => ['register-payments', siteId, 'options', invoiceId] as const,
  list: (siteId: string, invoiceId: string) => ['register-payments', siteId, 'list', invoiceId] as const,
}

const path = (siteId: string) => `/api/sites/${siteId}/register-payments`

async function request(url: string, body?: unknown): Promise<Response> {
  const response = await fetchWithAuth(
    url,
    body === undefined
      ? undefined
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  )
  if (!response.ok) await throwHttpError(response, i18n.t('finance:register.failed'))
  return response
}

export function useRegisterPaymentOptions(siteId: string, invoiceId: string) {
  return useQuery<RegisterPaymentOptions>({
    queryKey: registerPaymentKeys.options(siteId, invoiceId),
    // Open balances must be the current ones every time the dialog opens.
    staleTime: 0,
    gcTime: 0,
    queryFn: async () =>
      (await request(`${path(siteId)}/options?invoiceId=${encodeURIComponent(invoiceId)}`)).json(),
  })
}

export function useRegisterPayments(siteId: string, invoiceId: string, enabled = true) {
  return useQuery<PaymentList>({
    enabled,
    queryKey: registerPaymentKeys.list(siteId, invoiceId),
    queryFn: async () => (await request(`${path(siteId)}?invoiceId=${encodeURIComponent(invoiceId)}`)).json(),
  })
}

export async function openRegisterPayment(
  siteId: string,
  registerId: string,
  body: { idempotencyKey: string; invoiceIds: string[] },
): Promise<Opened> {
  return (await request(`${path(siteId)}/registers/${registerId}`, body)).json()
}

/** AUT-4499, Austria: a signed receipt with 0.00. */
export function useZeroReceipt(siteId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...registerPaymentKeys.all, 'zero-receipt'],
    mutationFn: async (registerId: string) =>
      (
        await request(`${path(siteId)}/registers/${registerId}/zero-receipt`, { idempotencyKey: crypto.randomUUID() })
      ).json() as Promise<RegisterPayment>,
    onSettled: () => void queryClient.invalidateQueries(),
  })
}

export async function cancelRegisterPayment(siteId: string, movementId: string): Promise<void> {
  await request(`${path(siteId)}/${movementId}/cancel`, {})
}

export async function printRegisterReceipt(siteId: string, movementId: string, format: ReceiptFormat): Promise<Blob> {
  return (await request(`${path(siteId)}/${movementId}/receipt/print`, { format })).blob()
}

export async function payRegisterPayment(
  siteId: string,
  movementId: string,
  input: PayRegisterPaymentInput,
): Promise<RegisterPayment> {
  return (await request(`${path(siteId)}/${movementId}/pay`, input)).json()
}

/** After money moved: the invoice, the open items and the register entries. */
function useAfterRegisterMoney(invoiceId: string) {
  const refresh = useRefreshInvoice(invoiceId)
  const queryClient = useQueryClient()
  return () => {
    refresh()
    void queryClient.invalidateQueries({ queryKey: registerPaymentKeys.all })
  }
}

export function usePayRegisterPayment(siteId: string, invoiceId: string) {
  const done = useAfterRegisterMoney(invoiceId)
  return useMutation({
    mutationKey: [...registerPaymentKeys.all, 'pay'],
    mutationFn: ({ movementId, input }: { movementId: string; input: PayRegisterPaymentInput }) =>
      payRegisterPayment(siteId, movementId, input),
    onSettled: done,
  })
}

export function useCorrectRegisterPayment(siteId: string, invoiceId: string) {
  const done = useAfterRegisterMoney(invoiceId)
  return useMutation({
    mutationKey: [...registerPaymentKeys.all, 'correct'],
    mutationFn: async (input: { movementId: string; idempotencyKey: string; reason: string }) =>
      (
        await request(`${path(siteId)}/${input.movementId}/correct`, {
          idempotencyKey: input.idempotencyKey,
          reason: input.reason,
        })
      ).json() as Promise<RegisterPayment>,
    onSettled: done,
  })
}

export function useOfferRegisterReceipt(siteId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...registerPaymentKeys.all, 'offer'],
    mutationFn: async ({ movementId, offer }: { movementId: string; offer: ReceiptOffer }) =>
      (await request(`${path(siteId)}/${movementId}/receipt/offer`, offer)).json() as Promise<RegisterPayment>,
    onSettled: () => void queryClient.invalidateQueries({ queryKey: registerPaymentKeys.all }),
  })
}
