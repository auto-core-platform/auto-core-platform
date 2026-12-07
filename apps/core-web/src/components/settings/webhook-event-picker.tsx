import { useTranslation } from 'react-i18next'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { eventTypeKey, toggleEventType } from './webhook-endpoint-form'

/** Checklist of the event catalog; no selection means "all events". */
export function WebhookEventPicker(props: {
  catalog: readonly string[]
  selected: readonly string[]
  loadFailed: boolean
  onChange: (selected: string[]) => void
}) {
  const { t } = useTranslation('settings')

  return (
    <fieldset className='space-y-1' data-testid='webhook-event-picker'>
      <legend className='mb-2 text-sm font-medium'>{t('webhooks.createDialog.events')}</legend>
      <div className='flex min-h-11 items-start gap-3 rounded-md border p-3'>
        <Checkbox
          id='webhook-events-all'
          checked={props.selected.length === 0}
          onCheckedChange={() => props.onChange([])}
        />
        <Label htmlFor='webhook-events-all' className='space-y-0.5 leading-snug'>
          <span className='block font-medium'>{t('webhooks.allEvents')}</span>
          <span className='block text-xs font-normal text-muted-foreground'>{t('webhooks.allEventsHelp')}</span>
        </Label>
      </div>
      {props.loadFailed ? (
        <p role='alert' className='text-sm text-destructive'>
          {t('webhooks.eventTypesLoadFailed')}
        </p>
      ) : null}
      {props.catalog.map((type) => (
        <div key={type} className='flex min-h-11 items-start gap-3 rounded-md border p-3'>
          <Checkbox
            id={`webhook-event-${eventTypeKey(type)}`}
            checked={props.selected.includes(type)}
            onCheckedChange={() => props.onChange(toggleEventType(props.selected, type))}
          />
          <Label htmlFor={`webhook-event-${eventTypeKey(type)}`} className='space-y-0.5 leading-snug'>
            <span className='block font-medium'>{t(`webhooks.eventTypes.${eventTypeKey(type)}.name`, { defaultValue: type })}</span>
            <span className='block text-xs font-normal text-muted-foreground'>
              {t(`webhooks.eventTypes.${eventTypeKey(type)}.description`, { defaultValue: '' })}
            </span>
            <code className='block break-all font-mono text-xs font-normal text-muted-foreground'>{type}</code>
          </Label>
        </div>
      ))}
    </fieldset>
  )
}
