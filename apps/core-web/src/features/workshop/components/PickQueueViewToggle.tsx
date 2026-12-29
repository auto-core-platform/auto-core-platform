import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { PickQueueView } from '../use-pick-queue-view'
import { StagedBoxList } from './StagedBoxList'

const VIEW_LABEL_KEYS = {
  open: 'pick.queue.view.open',
  staged: 'pick.queue.view.staged',
} as const satisfies Record<PickQueueView, string>

const VIEWS = Object.keys(VIEW_LABEL_KEYS) as PickQueueView[]

function PickQueueViewToggle({ value, onChange }: { value: PickQueueView; onChange: (next: PickQueueView) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <ToggleGroup
      type='single'
      variant='outline'
      value={value}
      // Radix reports '' when the pressed item is pressed again: the view stays.
      onValueChange={(next) => next && onChange(next as PickQueueView)}
      aria-label={t('pick.queue.view.label')}
      className='justify-start'
    >
      {VIEWS.map((view) => (
        <ToggleGroupItem key={view} value={view} className='min-h-11 min-w-11 px-4'>
          {t(VIEW_LABEL_KEYS[view])}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

/** The switch and what it shows: the staged boxes, else the open queue passed as children. */
export function PickQueueViews({
  view,
  onViewChange,
  children,
}: {
  view: PickQueueView
  onViewChange: (next: PickQueueView) => void
  children: ReactNode
}) {
  return (
    <>
      <PickQueueViewToggle value={view} onChange={onViewChange} />
      {view === 'staged' ? <StagedBoxList /> : children}
    </>
  )
}
