import type { TFunction } from 'i18next'
import { Download, PenLine, Save, Scale, Trash2, Upload } from 'lucide-react'

import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type TradeInValueRecord = { id: string; ready: boolean }

export type TradeInValueContext = { run: () => void }

type TradeInValueAction = EntityActionDefinition<TradeInValueRecord, TradeInValueContext>

const mayUpdate = (access: Access) => can(access, 'vehicle_sale.trade_in.update')

/** The trade-in at the handover: arrival values, a new value, its signature, taking it out (AUT-4602). */
export function createTradeInValueActions(
  t: TFunction<'vehicleStock'>,
): Record<'arrival' | 'propose' | 'sign' | 'uploadSignature' | 'takeOut' | 'statement', TradeInValueAction> {
  const action = (
    definition: Pick<TradeInValueAction, 'id' | 'label' | 'icon' | 'searchKeywords'> &
      Partial<Pick<TradeInValueAction, 'isAllowed'>>,
  ): TradeInValueAction => ({
    kind: 'run',
    isAllowed: mayUpdate,
    isEnabled: (record) => record.ready,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
    ...definition,
  })
  return {
    arrival: action({
      id: ENTITY_ACTION_IDS.vehicleSaleTradeInArrival,
      label: t('tradeInValue.arrival.save'),
      searchKeywords: 'inzahlungnahme ankunft kilometerstand zustand trade-in arrival mileage condition',
      icon: Save,
    }),
    propose: action({
      id: ENTITY_ACTION_IDS.vehicleSaleTradeInPropose,
      label: t('tradeInValue.proposal.save'),
      searchKeywords: 'inzahlungnahme neuer wert vereinbart trade-in new value',
      icon: Scale,
    }),
    sign: action({
      id: ENTITY_ACTION_IDS.vehicleSaleTradeInSign,
      label: t('tradeInValue.signature.apply'),
      searchKeywords: 'inzahlungnahme unterschrift kunde trade-in customer signature',
      icon: PenLine,
    }),
    uploadSignature: action({
      id: ENTITY_ACTION_IDS.vehicleSaleTradeInUploadSignature,
      label: t('tradeInValue.signature.upload'),
      searchKeywords: 'inzahlungnahme unterschrift pdf hochladen trade-in signed upload',
      icon: Upload,
    }),
    takeOut: {
      id: ENTITY_ACTION_IDS.vehicleSaleTradeInTakeOut,
      kind: 'run',
      label: t('tradeInValue.takeOut.action'),
      searchKeywords: 'inzahlungnahme herausnehmen trade-in take out',
      icon: Trash2,
      destructive: true,
      confirm: {
        title: t('tradeInValue.takeOut.confirmTitle'),
        description: t('tradeInValue.takeOut.confirmDescription'),
        confirmLabel: t('tradeInValue.takeOut.action'),
      },
      isAllowed: (access) => can(access, 'vehicle_sale.trade_in.remove'),
      isEnabled: (record) => record.ready,
      whenUnavailable: 'disable',
      run: (_record, { run }) => run(),
    },
    statement: action({
      id: ENTITY_ACTION_IDS.vehicleSaleTradeInStatement,
      label: t('tradeInValue.statement.download'),
      searchKeywords: 'inzahlungnahme aufstellung offener betrag pdf trade-in statement open amount',
      icon: Download,
      isAllowed: (access) => can(access, 'vehicle_sale.read'),
    }),
  }
}
