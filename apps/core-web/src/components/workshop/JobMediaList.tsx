import { useTranslation } from 'react-i18next'
import { Video } from 'lucide-react'
import { Badge } from '@/components/ui/badge'

export type WorkshopJobMedia = {
  id: string
  workshop_task_id: string
  mime_type: string
  caption: string | null
  read_url: string
  sent_as_finding: boolean
}

function Preview({ item, label }: { item: WorkshopJobMedia; label: string }) {
  if (item.mime_type.startsWith('image/') && item.read_url) {
    return <img src={item.read_url} alt={label} className='size-24 rounded-md border border-border object-cover' />
  }
  return (
    <span className='flex size-24 flex-col items-center justify-center gap-1 rounded-md border border-border bg-muted text-xs'>
      {item.mime_type.startsWith('video/') && <Video className='size-5' aria-hidden='true' />}
      {label}
    </span>
  )
}

/** AUT-4463: every photo of the job, also those the mechanic did not send as a finding. */
export function JobMediaList({ media }: { media: WorkshopJobMedia[] }) {
  const { t } = useTranslation('workshop')
  if (media.length === 0) return null
  return (
    <div className='space-y-2'>
      <p className='text-sm font-medium'>{t('mechanicFinding.media.title')}</p>
      <ul className='flex flex-wrap gap-3'>
        {media.map((item, index) => {
          const label = t('mechanicFinding.media.item', { number: index + 1 })
          return (
            <li key={item.id} className='flex w-24 flex-col items-start gap-1'>
              {item.read_url ? (
                <a href={item.read_url} target='_blank' rel='noreferrer' aria-label={label}>
                  <Preview item={item} label={label} />
                </a>
              ) : (
                <Preview item={item} label={label} />
              )}
              {!item.sent_as_finding && <Badge variant='outline'>{t('mechanicFinding.media.notSent')}</Badge>}
              {item.caption && <span className='break-words text-xs text-muted-foreground'>{item.caption}</span>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
