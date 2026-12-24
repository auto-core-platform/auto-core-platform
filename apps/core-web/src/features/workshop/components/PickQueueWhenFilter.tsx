import { useTranslation } from 'react-i18next'

import type { PickListWhen } from '@/api/workshop'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

const WHEN_LABEL_KEYS = {
  today: 'pick.queue.when.today',
  tomorrow: 'pick.queue.when.tomorrow',
  all: 'pick.queue.when.all',
} as const satisfies Record<PickListWhen, string>

const WHEN_VALUES = Object.keys(WHEN_LABEL_KEYS) as PickListWhen[]

/** Heute / Morgen / Alle above the pick queue (AUT-4079). */
export function PickQueueWhenFilter({ value, onChange }: { value: PickListWhen; onChange: (next: PickListWhen) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <ToggleGroup
      type='single'
      variant='outline'
      value={value}
      // Radix reports '' when the pressed item is pressed again: the filter keeps its value.
      onValueChange={(next) => next && onChange(next as PickListWhen)}
      aria-label={t('pick.queue.when.label')}
      className='justify-start'
    >
      {WHEN_VALUES.map((when) => (
        <ToggleGroupItem key={when} value={when} className='min-h-11 min-w-11 px-4'>
          {t(WHEN_LABEL_KEYS[when])}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
