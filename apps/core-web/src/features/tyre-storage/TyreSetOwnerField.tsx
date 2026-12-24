import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'

/** "Eigentümer" of the edit dialog: the current owner, and another customer when the set changes hands. */
export function TyreSetOwnerField({ currentName, value, onChange }: {
  currentName?: string
  value: Customer | null
  onChange: (customer: Customer | null) => void
}) {
  const { t } = useTranslation('inventory')
  const labelId = useId()
  return (
    <div className="space-y-2">
      <p id={labelId} className="text-sm font-medium">
        {t('tyreStorage.owner.label')}
        {currentName ? <span className="font-normal text-muted-foreground">: {currentName}</span> : null}
      </p>
      <CustomerSearch value={value} onChange={onChange} labelledBy={labelId} />
    </div>
  )
}
