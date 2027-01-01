import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

type VendorCreditRecord = {
    id: string
    /** Bill status on a bill page; absent on the supplier page. */
    status?: string
    /** Open credit notes of the supplier that can be offset against the bill. */
    openCredits?: number
}

type VendorCreditRunContext = { open: () => void }

/** "Gutschrift erfassen" (supplier and bill) and "Gutschrift verrechnen" (bill): page button and Cmd+K; "Kostenart ändern" per credit (Cmd+K: below). */
export function createVendorCreditNoteActions(t: TFunction<'finance'>) {
    const record: EntityActionDefinition<VendorCreditRecord, VendorCreditRunContext> = {
        id: ENTITY_ACTION_IDS.vendorCreditNoteRecord,
        kind: 'dialog',
        label: t('vendorCredit.record'),
        isAllowed: (access) => can(access, 'purchase.invoice.create'),
        isEnabled: (row) => row.status === undefined || row.status === 'POSTED' || row.status === 'PAID',
        run: (_row, context) => context.open(),
    }
    const offset: EntityActionDefinition<VendorCreditRecord, VendorCreditRunContext> = {
        id: ENTITY_ACTION_IDS.vendorCreditNoteOffset,
        kind: 'dialog',
        label: t('vendorCredit.offset.title'),
        isAllowed: (access) => can(access, 'purchase.invoice.pay'),
        isEnabled: (row) => row.status === 'POSTED' && (row.openCredits ?? 0) > 0,
        run: (_row, context) => context.open(),
    }
    const costType: EntityActionDefinition<VendorCreditRecord, VendorCreditRunContext> = {
        id: ENTITY_ACTION_IDS.vendorCreditNoteCostType,
        kind: 'dialog',
        label: t('vendorCredit.costType.change'),
        isAllowed: (access) => can(access, 'purchase.invoice.update'),
        isEnabled: () => true,
        run: (_row, context) => context.open(),
    }
    return { record, offset, costType }
}

type CreditTarget = { id: string; credit_number: string }

/** "Kostenart ändern" in Cmd+K: lists the credits on the page. The child ids extend the id of the row button. */
export function createCreditCostTypeListAction<T extends CreditTarget>(
    t: TFunction<'finance'>,
    credits: readonly T[],
): EntityActionDefinition<object, { edit: (credit: T) => void }> {
    const { id, label, isAllowed } = createVendorCreditNoteActions(t).costType
    return {
        id,
        kind: 'dialog',
        label,
        isAllowed,
        isEnabled: () => credits.length > 0,
        whenUnavailable: 'hide',
        children: credits.map((credit) => ({
            id: `${id}.${sanitizeActionIdSegment(credit.id)}`,
            label: t('vendorCredit.offsetRow', { number: credit.credit_number }),
            run: (_record, context) => context.edit(credit),
        })),
        run: () => {},
    }
}
