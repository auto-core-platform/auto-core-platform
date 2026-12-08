import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { MechanicQueueItem } from '@/api/mechanic'

export function SiblingTasksCard({ siblings }: { siblings: MechanicQueueItem[] }) {
  const { t } = useTranslation('workshop')
  if (siblings.length === 0) return null

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{t('mechanic.taskDetail.siblings.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border">
          {siblings.map((sibling) => (
            <li key={sibling.taskId}>
              <Link
                to={`/mechanic/tasks/${sibling.taskId}`}
                aria-label={`${t('mechanic.taskDetail.siblings.open')}: ${sibling.taskTitle}`}
                className="flex min-h-11 items-center justify-between gap-4 py-3 text-sm font-medium hover:underline"
              >
                <span className="min-w-0 break-words">{sibling.taskTitle}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
