import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, Plus } from 'lucide-react'

import { usePartGroups, usePartsPriceGroups, usePartsPriceLists, type PartsPriceGroup } from '@/api/parts-pricing'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDate } from '@/lib/format'
import { GroupDialog } from './GroupDialog'
import { ImportCard } from './ImportCard'
import { NamedCodeCard } from './NamedCodeCard'

const SECTION_ID = 'parts-price-groups'

/** Price groups for parts (AUT-4354): groups with their rules, part groups, price lists and the import. */
export function PartsPricingSection() {
  const { t } = useTranslation('settings')
  const canEdit = can(useAccess(), 'margin_rule.create')
  const groups = usePartsPriceGroups()
  const partGroups = usePartGroups().data ?? []
  const priceLists = usePartsPriceLists().data ?? []
  const [dialog, setDialog] = React.useState<{ group: PartsPriceGroup | null } | null>(null)
  const sectionRef = React.useRef<HTMLDivElement>(null)
  // The margin rules above load first, so scroll once the groups are there (no focus change).
  React.useEffect(() => {
    if (window.location.hash === `#${SECTION_ID}`) sectionRef.current?.scrollIntoView?.({ block: 'start' })
  }, [groups.isSuccess])

  return (
    <div id={SECTION_ID} ref={sectionRef} className="space-y-4" data-testid="parts-pricing-section">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle>{t('partsPricing.title')}</CardTitle>
          {canEdit ? (
            <Button size="sm" className="min-h-11 sm:min-h-9" onClick={() => setDialog({ group: null })}>
              <Plus className="mr-1 h-4 w-4" aria-hidden />
              {t('partsPricing.group.add')}
            </Button>
          ) : null}
        </CardHeader>
        <CardContent>
          {groups.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {t('partsPricing.loadFailed')}
            </p>
          ) : null}
          {groups.data?.length === 0 ? <p className="text-sm text-muted-foreground">{t('partsPricing.empty')}</p> : null}
          <ul className="divide-y">
            {(groups.data ?? []).map((group) => (
              <li key={group.id} className="flex min-h-11 items-center justify-between gap-3 py-2" data-testid="parts-price-group-row">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">
                    {group.code} · {group.name}
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {t('partsPricing.group.summary', { rules: group.rules.length, customers: group.customer_count })}
                    {group.is_default ? ` · ${t('partsPricing.group.isDefault')}` : ''}
                  </div>
                  {group.overlaps.length > 0 ? (
                    <div className="text-sm text-muted-foreground">
                      {t('partsPricing.group.overlaps', { count: group.overlaps.length })}
                    </div>
                  ) : null}
                </div>
                {canEdit ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11 shrink-0"
                    aria-label={t('partsPricing.group.editAria', { code: group.code })}
                    onClick={() => setDialog({ group })}
                  >
                    <Pencil className="h-4 w-4" aria-hidden />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <NamedCodeCard
          resource="parts-groups"
          title={t('partsPricing.partGroups')}
          canEdit={canEdit}
          rows={partGroups.map((row) => ({ id: row.id, label: `${row.code} · ${row.name}` }))}
        />
        <NamedCodeCard
          resource="parts-price-lists"
          title={t('partsPricing.priceLists')}
          canEdit={canEdit}
          rows={priceLists.map((row) => ({
            id: row.id,
            label: `${row.code} · ${row.name}`,
            detail: row.newest_price_date
              ? t('partsPricing.newestPrice', { date: formatDate(row.newest_price_date), count: row.price_count })
              : t('partsPricing.noPrices'),
          }))}
        />
      </div>
      {canEdit ? <ImportCard /> : null}
      {dialog ? <GroupDialog group={dialog.group} onClose={() => setDialog(null)} /> : null}
    </div>
  )
}
