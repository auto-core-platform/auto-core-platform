import type { TFunction } from 'i18next'
import { Wrench } from 'lucide-react'

import type { LoanerDamage } from '@/api/loaner-vehicles'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type LoanerDamageActionRecord = { id: string; loanerVehicleId: string; damages: LoanerDamage[] }

export type LoanerDamageActionContext = {
  repairLoanerDamages?: (vehicleId: string, damageIds: string[], release: boolean) => void | Promise<void>
}

export type LoanerDamageActionDefinition = EntityActionDefinition<LoanerDamageActionRecord, LoanerDamageActionContext>

export function loanerDamageRepairedActionId(damageId: string) {
  return `${ENTITY_ACTION_IDS.loanerDamageRepaired}.${damageId.replace(/[^a-zA-Z0-9]/g, '')}`
}

function damageLines(t: TFunction<'workshop'>, damages: LoanerDamage[]) {
  return damages.map((damage) => `${t(`loaner.damage.zone.${damage.zone}`)}: ${damage.note}`).join(' · ')
}

/** AUT-3996: one damage repaired (hand-over and return), or the whole damage order done and the car free again. */
export function createLoanerDamageActions(t: TFunction<'workshop'>): LoanerDamageActionDefinition[] {
  const isAllowed: LoanerDamageActionDefinition['isAllowed'] = (access) => can(access, 'loaner.vehicle.update')
  return [
    {
      id: ENTITY_ACTION_IDS.loanerDamageRepaired,
      kind: 'run',
      label: t('loaner.damage.repaired'),
      icon: Wrench,
      isAllowed,
      isEnabled: (record) => record.damages.length > 0,
      children: (record) =>
        record.damages.map((damage) => ({
          id: loanerDamageRepairedActionId(damage.id),
          label: `${t('loaner.damage.repaired')}: ${t(`loaner.damage.zone.${damage.zone}`)}`,
          confirm: { title: t('loaner.damage.repairedConfirmTitle'), description: damageLines(t, [damage]) },
          run: (_record: LoanerDamageActionRecord, context: LoanerDamageActionContext) =>
            context.repairLoanerDamages?.(record.loanerVehicleId, [damage.id], false),
        })),
      run: () => undefined,
    },
    {
      id: ENTITY_ACTION_IDS.loanerDamageRelease,
      kind: 'run',
      label: t('loaner.damage.releaseOpen'),
      paletteLabel: t('loaner.damage.releaseQuestion'),
      icon: Wrench,
      isAllowed,
      isEnabled: (record) => record.damages.length > 0,
      confirm: (record) => ({
        title: t('loaner.damage.releaseQuestion'),
        description: damageLines(t, record.damages),
        confirmLabel: t('loaner.damage.releaseConfirm'),
      }),
      run: (record, context) =>
        context.repairLoanerDamages?.(
          record.loanerVehicleId,
          record.damages.map((damage) => damage.id),
          true,
        ),
    },
  ]
}
