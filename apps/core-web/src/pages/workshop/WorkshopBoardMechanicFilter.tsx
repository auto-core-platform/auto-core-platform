import { useTranslation } from 'react-i18next'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const ALL = 'all'

/** "Mechanic" picker of the bay and status views; the mechanic view has one lane per mechanic instead. */
export function WorkshopBoardMechanicFilter({
  mechanics,
  value,
  onChange,
}: {
  mechanics: ReadonlyMap<string, string>
  value: string | null
  onChange: (mechanicId: string | null) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <Select value={value ?? ALL} onValueChange={(next) => onChange(next === ALL ? null : next)}>
      <SelectTrigger aria-label={t('board.search.mechanic')} className="w-full sm:w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{t('board.search.allMechanics')}</SelectItem>
        {[...mechanics].map(([id, name]) => (
          <SelectItem key={id} value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
