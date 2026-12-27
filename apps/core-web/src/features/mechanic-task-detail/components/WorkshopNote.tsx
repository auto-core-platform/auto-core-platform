import { StickyNote } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

/** AUT-3207: the note the office left for the workshop, above the customer complaint. */
export function WorkshopNote({ note }: { note: string | null | undefined }) {
  const { t } = useTranslation('workshop')
  if (!note) return null
  return (
    <Card className='border-warning' data-testid='mechanic-workshop-note'>
      <CardHeader className='pb-3'>
        <CardTitle className='flex items-center gap-2 text-base'>
          <StickyNote className='h-4 w-4 shrink-0 text-warning' aria-hidden='true' />
          {t('mechanic.taskDetail.workshopNote.title')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className='whitespace-pre-wrap break-words text-sm leading-relaxed'>{note}</p>
      </CardContent>
    </Card>
  )
}
