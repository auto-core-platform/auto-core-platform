import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

const PARAM = 'inactive'

/** "Show inactive" lives in the URL, so it survives opening a part and coming back. */
export function useShowInactiveParts() {
  const [searchParams, setSearchParams] = useSearchParams()
  const set = (next: boolean) =>
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous)
        if (next) params.set(PARAM, '1')
        else params.delete(PARAM)
        params.delete('page')
        return params
      },
      { replace: true },
    )
  const value = searchParams.get(PARAM) === '1'
  /** The list request's filter, unset so it stays out of the URL and the query key. */
  const includeInactive: 'true' | undefined = value ? 'true' : undefined
  return { value, includeInactive, set }
}

export function InventoryInactiveToggle({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  const { t } = useTranslation('inventory')
  return (
    <Label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 text-sm font-normal">
      <Checkbox checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      {t('partsList.showInactive')}
    </Label>
  )
}
