import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { formatCurrency } from '@/lib/format'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type PayableAdvance = { id: string; customerName: string; remainingAmount: string }
export type AdvancePayBackRecord = { advances: PayableAdvance[] }
export type AdvancePayBackContext = { payBack: (advanceId: string, reference: string) => Promise<void> | void }

export const advancePayBackId = (advanceId: string) => `${ids.customerAdvancePayBack}.${advanceId}`

/** Pays customer credit without an invoice back (AUT-2925): one child per open credit, asking for the bank reference. */
export function createCustomerAdvancePayBackAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<AdvancePayBackRecord, AdvancePayBackContext> {
  return {
    id: ids.customerAdvancePayBack,
    kind: 'run',
    label: t('receivables.advances.payBack'),
    paletteLabel: t('receivables.advances.payBackPalette'),
    isAllowed: (access) => can(access, 'invoice.transfer.record'),
    isEnabled: (record) => record.advances.length > 0,
    children: (record) =>
      record.advances.map((advance) => {
        const amount = formatCurrency(advance.remainingAmount)
        return {
          id: advancePayBackId(advance.id),
          label: `${advance.customerName} · ${amount}`,
          confirm: {
            title: t('receivables.advances.payBackTitle'),
            description: t('receivables.advances.payBackDescription', { amount, name: advance.customerName }),
            reason: { label: t('receivables.advances.reference'), maxLength: 140, required: true },
            confirmLabel: t('receivables.advances.payBack'),
            cancelLabel: t('receivables.advances.cancel'),
          },
          run: (_record, { payBack }, input) => payBack(advance.id, input?.reason ?? ''),
        }
      }),
    run: () => undefined,
  }
}

export type OffsettableAdvance = { id: string; receivedOn: string; suggestedAmount: string }
export type AdvanceOffsetRecord = { candidates: OffsettableAdvance[] }
export type AdvanceOffsetContext = { offset: (advance: OffsettableAdvance) => Promise<void> | void }

export const advanceOffsetId = (advanceId: string) => `${ids.invoiceOffsetAdvance}.${advanceId}`

/** Offsets customer credit without an invoice against an open invoice (AUT-2925). */
export function createAdvanceOffsetAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<AdvanceOffsetRecord, AdvanceOffsetContext> {
  return {
    id: ids.invoiceOffsetAdvance,
    kind: 'run',
    label: t('receivables.advances.offset'),
    paletteLabel: t('receivables.advances.offsetPalette'),
    isAllowed: (access) => can(access, 'invoice.transfer.record'),
    isEnabled: (record) => record.candidates.length > 0,
    children: (record) =>
      record.candidates.map((advance) => {
        const amount = formatCurrency(advance.suggestedAmount)
        return {
          id: advanceOffsetId(advance.id),
          label: amount,
          confirm: {
            title: t('receivables.advances.offsetTitle'),
            description: t('receivables.advances.offsetDescription', { amount }),
            confirmLabel: t('receivables.advances.offset'),
            cancelLabel: t('receivables.advances.cancel'),
          },
          run: (_record, { offset }) => offset(advance),
        }
      }),
    run: () => undefined,
  }
}
