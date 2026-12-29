/** Outside the order's keys: a realtime refresh must not swap the amount the advisor is telling the customer. */
export const findingPhoneKeys = {
  preview: (orderId: string, proposalId: string, lineItemsVersion: number | null) =>
    ['workshop-phone-preview', orderId, proposalId, lineItemsVersion] as const,
  approve: ['workshop', 'finding', 'phone-approve'] as const,
}
