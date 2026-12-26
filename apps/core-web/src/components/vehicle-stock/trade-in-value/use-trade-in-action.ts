import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  createTradeInValueActions,
  type TradeInValueContext,
} from '@/features/actions/vehicle-sale-trade-in-value-actions'

type Name = keyof ReturnType<typeof createTradeInValueActions>

/** One control of the card: the props of its registry button, also offered in Cmd+K while it is on screen. */
export function useTradeInAction(saleId: string, name: Name, ready: boolean, run: () => void) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const action = useMemo(() => createTradeInValueActions(t)[name], [t, name])
  const record = useMemo(() => ({ id: saleId, ready }), [saleId, ready])
  const runContext = useMemo<TradeInValueContext>(() => ({ run }), [run])
  const definitions = useMemo(() => [action], [action])
  usePublishCurrentRecordActions('vehicle_sale', record, definitions, runContext, access, t('sale.title'))
  return { action, record, runContext, access }
}
