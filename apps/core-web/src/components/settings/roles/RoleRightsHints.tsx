import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

import { permissionLabel } from './permission-areas'

function RightNames({ ids, labelledBy }: { ids: readonly string[]; labelledBy: string }) {
  const { i18n } = useTranslation()
  return (
    <ul aria-labelledby={labelledBy} className='max-h-32 list-disc overflow-y-auto break-words pl-5 text-sm'>
      {ids.map((id) => (
        <li key={id}>{permissionLabel(id, i18n.language)}</li>
      ))}
    </ul>
  )
}

/** Names what keeps Save off: rights in the draft that the actor cannot grant. */
export function MissingRights({ ids }: { ids: readonly string[] }) {
  const { t } = useTranslation('settings')
  const titleId = useId()
  if (ids.length === 0) return null
  return (
    <div role='alert' className='space-y-1 rounded-md border border-destructive/30 p-3'>
      <p id={titleId} className='text-sm font-medium text-destructive'>
        {t('team.roles.missing')}
      </p>
      <RightNames ids={ids} labelledBy={titleId} />
    </div>
  )
}

/** Rights the template gained since the copy: offered, never added by itself. */
export function NewTemplateRights({
  ids,
  held,
  onAdd,
}: {
  ids: readonly string[]
  held: ReadonlySet<string>
  onAdd: (ids: readonly string[]) => void
}) {
  const { t } = useTranslation('settings')
  const titleId = useId()
  if (ids.length === 0) return null
  const grantable = ids.filter((id) => held.has(id))
  return (
    <section aria-labelledby={titleId} className='space-y-2 rounded-md border bg-muted/40 p-3'>
      <h3 id={titleId} className='text-sm font-medium'>
        {t('team.roles.newInTemplate.title')}
      </h3>
      <RightNames ids={ids} labelledBy={titleId} />
      {grantable.length > 0 ? (
        <Button
          type='button'
          variant='outline'
          className='min-h-11'
          data-action-exempt='ui-state'
          onClick={() => onAdd(grantable)}
        >
          {t('team.roles.newInTemplate.add')}
        </Button>
      ) : (
        <p className='text-sm text-muted-foreground'>{t('team.roles.newInTemplate.notHeld')}</p>
      )}
    </section>
  )
}
