import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { LOANER_FLEET_STATES, parseFleetState, type LoanerQuickPick } from './loaner-fleet-finder'
import type { LoanerFleetFinder, LoanerFleetView } from './use-loaner-fleet-finder'

const QUICK_PICKS: LoanerQuickPick[] = ['today', 'tomorrow', 'twoDays']
const VIEWS: LoanerFleetView[] = ['list', 'week']
const ITEM_CLASS = 'h-11'

function PeriodField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className='space-y-1 max-sm:w-full'>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type='datetime-local' className='h-11' value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}

function PeriodSearch({ finder }: { finder: LoanerFleetFinder }) {
  const { t } = useTranslation('workshop')
  return (
    <div className='flex flex-wrap items-end gap-3'>
      <PeriodField id='loaner-free-from' label={t('loaner.finder.from')} value={finder.period.from} onChange={finder.setFrom} />
      <PeriodField id='loaner-free-to' label={t('loaner.finder.to')} value={finder.period.to} onChange={finder.setTo} />
      <ToggleGroup
        type='single'
        variant='outline'
        className='flex-wrap'
        value={finder.quickPick ?? ''}
        aria-label={t('loaner.finder.quickRange')}
        onValueChange={(value) => {
          const kind = QUICK_PICKS.find((candidate) => candidate === value)
          if (kind) finder.pick(kind)
        }}
      >
        {QUICK_PICKS.map((kind) => (
          <ToggleGroupItem key={kind} value={kind} className={ITEM_CLASS}>
            {t(`loaner.finder.${kind}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {finder.period.from || finder.period.to ? (
        <Button variant='ghost' className='h-11' data-action-exempt='ui-state' onClick={finder.reset}>
          {t('loaner.finder.reset')}
        </Button>
      ) : null}
    </div>
  )
}

function PeriodMessage({ finder }: { finder: LoanerFleetFinder }) {
  const { t } = useTranslation('workshop')
  if (finder.phase === 'invalid' || finder.failed) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {finder.failed ? t('loaner.availability.loadFailed') : t('loaner.availability.invalidRange')}
      </p>
    )
  }
  return finder.loading ? <p className='text-sm text-muted-foreground'>{t('loaner.availability.loading')}</p> : null
}

/** "Free from … to …" above the fleet, with the status filter and the list/week switch. */
export function LoanerFleetToolbar({ finder }: { finder: LoanerFleetFinder }) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-3'>
      <PeriodSearch finder={finder} />
      <PeriodMessage finder={finder} />
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <ToggleGroup
          type='single'
          variant='outline'
          className='flex-wrap'
          value={finder.state ?? ''}
          aria-label={t('loaner.finder.stateFilter')}
          onValueChange={(value) => finder.setState(parseFleetState(value))}
        >
          {LOANER_FLEET_STATES.map((state) => (
            <ToggleGroupItem key={state} value={state} className={ITEM_CLASS}>
              {t(`loaner.finder.state.${state}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ToggleGroup
          type='single'
          variant='outline'
          value={finder.view}
          aria-label={t('loaner.finder.view')}
          onValueChange={(value) => {
            const view = VIEWS.find((candidate) => candidate === value)
            if (view) finder.setView(view)
          }}
        >
          {VIEWS.map((view) => (
            <ToggleGroupItem key={view} value={view} className={ITEM_CLASS}>
              {t(`loaner.finder.${view}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </div>
  )
}
