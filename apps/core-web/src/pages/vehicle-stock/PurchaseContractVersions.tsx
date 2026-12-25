import { useTranslation } from 'react-i18next'

import type { PurchaseContractState } from '@/api/vehicle-purchase-contract'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import type {
  createPurchaseContractActions,
  PurchaseContractContext,
} from '@/features/actions/vehicle-purchase-contract-actions'
import { formatDate } from '@/lib/format'

/** The printed contract versions, newest first; every one stays downloadable. */
export function PurchaseContractVersions({
  purchaseId,
  state,
  actions,
  runContext,
  priceHidden,
}: {
  purchaseId: string
  state: PurchaseContractState
  actions: ReturnType<typeof createPurchaseContractActions>
  runContext: PurchaseContractContext
  priceHidden: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const latest = state.versions[0]
  if (!latest) return <p className="text-sm text-muted-foreground">{t('purchaseContract.empty')}</p>

  return (
    <>
      {!state.up_to_date ? (
        <p role="status" className="text-sm text-muted-foreground">{t('purchaseContract.outdated', { version: latest.version })}</p>
      ) : null}
      <ul className="space-y-2">
        {state.versions.map((row) => (
          <li key={row.version} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{t('purchaseContract.version', { version: row.version, date: formatDate(row.created_at) })}</span>
            {priceHidden ? null : (
              <RegistryActionButton
                action={actions.download}
                record={{ id: purchaseId, version: row.version }}
                runContext={runContext}
                access={access}
                className="min-h-11"
              />
            )}
          </li>
        ))}
      </ul>
    </>
  )
}
