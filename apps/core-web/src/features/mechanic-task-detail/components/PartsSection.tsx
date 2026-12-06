import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { MechanicTaskDetail } from '@/api/mechanic'

type PartLine = MechanicTaskDetail['lineItems'][number]

type PartsSectionProps = {
  partItems: PartLine[]
  isDone: boolean
  blockedByParts: boolean
  onRequestPart: () => void
}

export function PartsSection({ partItems, isDone, blockedByParts, onRequestPart }: PartsSectionProps) {
  const { t } = useTranslation('workshop')

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CardTitle className="text-base">{t('mechanic.taskDetail.parts.title')}</CardTitle>
            {blockedByParts && !isDone ? (
              <InfoHint label={t('mechanic.taskDetail.parts.blockedHintLabel')}>
                {t('mechanic.taskDetail.parts.blockedHint')}
              </InfoHint>
            ) : null}
          </div>
          {!isDone && (
            <Button variant="outline" className="min-h-11 gap-1" onClick={onRequestPart}>
              <Plus className="h-3.5 w-3.5" />
              {t('mechanic.taskDetail.parts.request')}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {partItems.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('mechanic.taskDetail.parts.empty')}</p>
        ) : (
          <ul className="divide-y divide-border">
            {partItems.map((lineItem) => (
              <li key={lineItem.id} className="flex items-center justify-between py-3">
                <span className="text-sm font-medium">{lineItem.description}</span>
                <div className="flex items-center gap-3 ml-4 shrink-0">
                  <span className="text-sm text-muted-foreground">
                    {t('mechanic.taskDetail.parts.qty', { qty: lineItem.qty })}
                  </span>
                  {lineItem.blocksCompletion && !isDone ? (
                    <span className="text-xs font-medium text-warning">
                      {t('mechanic.taskDetail.parts.open')}
                    </span>
                  ) : null}
                  {lineItem.partExecutionStatus && (
                    <StatusBadge
                      status={lineItem.partExecutionStatus}
                      label={t(`mechanic.taskDetail.parts.status.${lineItem.partExecutionStatus}`)}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
