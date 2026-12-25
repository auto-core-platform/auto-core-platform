import { useTranslation } from 'react-i18next'
import type { LegalEntityRecord } from '@/api/site-admin'
import { StatusBadge } from '@/components/status/StatusBadge'
import { ReadinessBadge } from '../readiness-badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'
import { formatMissingField } from './missing-field-labels'

export function LegalEntitiesList({
  entities,
  selectedEntityId,
  isUpdating,
  onSelect,
  onToggleActive,
}: {
  entities: LegalEntityRecord[]
  selectedEntityId: string | null
  isUpdating: boolean
  onSelect: (id: string) => void
  onToggleActive: (id: string, isActive: boolean) => void
}) {
  const { t } = useTranslation('settings')
  const isMobile = useIsMobile()
  const renderReadiness = (entity: LegalEntityRecord) => (
    <ReadinessBadge
      isReady={entity.seller_readiness.is_ready}
      readyLabel={t('legalEntities.table.readyBadge')}
      incompleteLabel={t('legalEntities.table.incompleteBadge', {
        count: entity.seller_readiness.missing_fields.length,
      })}
      missingList={entity.seller_readiness.missing_fields
        .map((field) => formatMissingField(field, entity.country_iso, t))
        .join(', ')}
    />
  )
  const renderActive = (entity: LegalEntityRecord) => (
    <StatusBadge status={entity.is_active ? 'ACTIVE' : 'INACTIVE'} />
  )

  if (isMobile) {
    return (
      <ul className="divide-y rounded-lg border bg-card shadow-sm">
        {entities.map((entity) => (
          <li
            key={entity.id}
            className={cn(
              'flex items-start justify-between gap-3 p-3',
              entity.id === selectedEntityId && 'bg-muted/50',
            )}
          >
            <button
              type="button"
              aria-pressed={entity.id === selectedEntityId}
              onClick={() => onSelect(entity.id)}
              className="min-h-11 min-w-0 flex-1 space-y-1 text-left"
            >
              <span className="block break-words font-medium">{entity.name}</span>
              <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span>{entity.country_iso}</span>
                <span className="inline-flex items-center gap-1">
                  <span>{t('legalEntities.table.readiness')}</span>
                  {renderReadiness(entity)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span>{t('legalEntities.table.status')}</span>
                  {renderActive(entity)}
                </span>
              </span>
            </button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              disabled={isUpdating}
              onClick={() => onToggleActive(entity.id, entity.is_active)}
            >
              {entity.is_active
                ? t('legalEntities.table.deactivate')
                : t('legalEntities.table.reactivate')}
            </Button>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <div className="rounded-lg border bg-card shadow-sm">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('legalEntities.table.name')}</TableHead>
            <TableHead>{t('legalEntities.table.country')}</TableHead>
            <TableHead>{t('legalEntities.table.readiness')}</TableHead>
            <TableHead>{t('legalEntities.table.status')}</TableHead>
            <TableHead className="text-right">{t('legalEntities.table.actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entities.map((entity) => (
            <TableRow
              key={entity.id}
              data-state={entity.id === selectedEntityId ? 'selected' : undefined}
              className={entity.id === selectedEntityId ? 'bg-muted/50' : undefined}
              onClick={() => onSelect(entity.id)}
            >
              <TableCell className="font-medium">{entity.name}</TableCell>
              <TableCell>{entity.country_iso}</TableCell>
              <TableCell>{renderReadiness(entity)}</TableCell>
              <TableCell>{renderActive(entity)}</TableCell>
              <TableCell className="text-right">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isUpdating}
                  onClick={(event) => {
                    event.stopPropagation()
                    onToggleActive(entity.id, entity.is_active)
                  }}
                >
                  {entity.is_active
                    ? t('legalEntities.table.deactivate')
                    : t('legalEntities.table.reactivate')}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
