import type { TFunction } from 'i18next'

import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehicleLoanRecord = {
    id: string
    recorded: boolean
    hasLetter: boolean
    bankPaid: boolean
    papersReceived: boolean
}

export type VehicleLoanRunContext = {
    openForm: () => void
    openRemove: () => void
    receivePapers: () => void
    pickLetter: () => void
    openLetter: () => void
}

const canEdit = (access: Access) => can(access, 'vehicle_purchase.update')

/** Open financing of a car (AUT-4601): section buttons and Cmd+K share these. */
export function createVehicleLoanActions(t: TFunction<'vehicleStock'>) {
    const base = { kind: 'run' as const, isAllowed: canEdit }
    const actions: Record<'record' | 'remove' | 'papers' | 'uploadLetter' | 'openLetter', EntityActionDefinition<VehicleLoanRecord, VehicleLoanRunContext>> = {
        record: {
            ...base,
            id: ENTITY_ACTION_IDS.vehicleLoanRecord,
            label: t('loan.actions.record'),
            searchKeywords: 'ablöse finanzierung kredit bank loan financing',
            isEnabled: (loan) => !loan.recorded,
            run: (_loan, context) => context.openForm(),
        },
        remove: {
            ...base,
            id: ENTITY_ACTION_IDS.vehicleLoanRemove,
            label: t('loan.actions.remove'),
            isEnabled: (loan) => loan.recorded && !loan.bankPaid,
            run: (_loan, context) => context.openRemove(),
        },
        papers: {
            ...base,
            id: ENTITY_ACTION_IDS.vehicleLoanPapers,
            label: t('loan.actions.papers'),
            searchKeywords: 'fahrzeugpapiere typenschein brief papers',
            isEnabled: (loan) => loan.bankPaid && !loan.papersReceived,
            run: (_loan, context) => context.receivePapers(),
        },
        uploadLetter: {
            ...base,
            id: ENTITY_ACTION_IDS.vehicleLoanUploadLetter,
            label: t('loan.actions.uploadLetter'),
            isEnabled: (loan) => loan.recorded,
            run: (_loan, context) => context.pickLetter(),
        },
        openLetter: {
            ...base,
            id: ENTITY_ACTION_IDS.vehicleLoanOpenLetter,
            label: t('loan.actions.openLetter'),
            isAllowed: (access) => can(access, 'vehicle_purchase.read'),
            isEnabled: (loan) => loan.hasLetter,
            run: (_loan, context) => context.openLetter(),
        },
    }
    return actions
}
