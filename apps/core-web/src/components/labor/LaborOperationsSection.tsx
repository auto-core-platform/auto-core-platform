import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Pencil, Plus } from 'lucide-react'

import { flattenLaborCategories, LABOR_OPERATIONS_PAGE_SIZE, useLaborCategories, useLaborOperations, type LaborOperation } from '@/api/labor'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatCurrency, formatNumber } from '@/lib/format'
import { LaborBulkRateDialog } from './LaborBulkRateDialog'
import { LaborOperationDialog } from './LaborOperationDialog'

/** AUT-4352: the fixed price behind the time and rate, when the operation has one. */
function fixedPriceText({ fixedPriceNet }: { fixedPriceNet?: number | null }, t: TFunction<'settings'>) {
  if (typeof fixedPriceNet !== 'number') return ''
  if (fixedPriceNet === 0) return ` · ${t('labor.workValues.freeOfCharge')}`
  return ` · ${t('labor.workValues.fixedPriceValue', { price: formatCurrency(fixedPriceNet) })}`
}

export const OPERATIONS_SECTION_ID = 'operations'

/** Labor operations (code, text, AW, hourly rate): search and filter; create, edit, deactivate and bulk rate change need labor.operation.manage. */
export function LaborOperationsSection() {
  const { t } = useTranslation('settings')
  const access = useAccess()
  const canRead = can(access, 'labor.read')
  const canManage = can(access, 'labor.operation.manage')
  const [search, setSearch] = React.useState('')
  const [categoryId, setCategoryId] = React.useState('')
  const [includeInactive, setIncludeInactive] = React.useState(false)
  const [page, setPage] = React.useState(1)
  const [dialog, setDialog] = React.useState<{ operation: LaborOperation | null } | null>(null)
  const [bulkOpen, setBulkOpen] = React.useState(false)
  const sectionRef = React.useRef<HTMLDivElement>(null)
  const { data: categories } = useLaborCategories()
  const { data, isLoading, isError, refetch } = useLaborOperations({ search: search.trim(), categoryId, includeInactive, page }, canRead)

  React.useEffect(() => {
    if (window.location.hash === `#${OPERATIONS_SECTION_ID}`) {
      sectionRef.current?.scrollIntoView?.({ block: 'start' })
    }
  }, [])

  if (!canRead) return null

  const operations = data?.data ?? []
  const total = data?.meta.total ?? 0
  const lastPage = Math.max(1, Math.ceil(total / LABOR_OPERATIONS_PAGE_SIZE))
  const resetPage = <T,>(set: (value: T) => void) => (value: T) => {
    set(value)
    setPage(1)
  }

  return (
    <div id={OPERATIONS_SECTION_ID} ref={sectionRef} data-testid="labor-operations-section">
      <Card>
        <CardHeader className="flex flex-col gap-2 space-y-0 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle>{t('labor.workValues.title')}</CardTitle>
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" className="min-h-11" onClick={() => setBulkOpen(true)}>
                {t('labor.workValues.bulk.open')}
              </Button>
              <Button size="sm" className="min-h-11" onClick={() => setDialog({ operation: null })}>
                <Plus className="mr-1 h-4 w-4" aria-hidden />
                {t('labor.workValues.add')}
              </Button>
            </div>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input data-list-filter
              aria-label={t('labor.workValues.searchAria')}
              placeholder={t('labor.workValues.searchPlaceholder')}
              value={search}
              onChange={(event) => resetPage(setSearch)(event.target.value)}
            />
            <select data-list-filter
              aria-label={t('labor.workValues.category')}
              value={categoryId}
              onChange={(event) => resetPage(setCategoryId)(event.target.value)}
              className="min-h-11 rounded-md border bg-background px-3 text-base md:text-sm"
            >
              <option value="">{t('labor.workValues.allCategories')}</option>
              {flattenLaborCategories(categories).map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
            <div className="flex min-h-11 items-center gap-2">
              <Checkbox id="labor-operations-inactive" checked={includeInactive} onCheckedChange={(checked) => resetPage(setIncludeInactive)(checked === true)} />
              <Label htmlFor="labor-operations-inactive" className="whitespace-nowrap">
                {t('labor.workValues.showInactive')}
              </Label>
            </div>
          </div>
          {isError ? (
            <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
              {t('labor.workValues.toast.loadFailed')}
              <Button size="sm" variant="outline" className="min-h-11" onClick={() => void refetch()}>
                {t('labor.workValues.retry')}
              </Button>
            </div>
          ) : !isLoading && operations.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('labor.workValues.empty')}</p>
          ) : (
            <ul className="divide-y">
              {operations.map((operation) => (
                <li key={operation.id} className="flex min-h-11 items-center justify-between gap-3 py-2" data-testid="labor-operation-row">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">
                      {operation.code} · {operation.description}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {t('labor.workValues.awValue', { aw: formatNumber(operation.standardAw) })} · {formatCurrency(operation.hourlyRate)}
                      {fixedPriceText(operation, t)}
                      {operation.isActive ? '' : ` · ${t('labor.workValues.inactive')}`}
                    </div>
                  </div>
                  {canManage ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="min-h-11 min-w-11 shrink-0"
                      aria-label={t('labor.workValues.editAria', { code: operation.code })}
                      onClick={() => setDialog({ operation })}
                    >
                      <Pencil className="h-4 w-4" aria-hidden />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {total > LABOR_OPERATIONS_PAGE_SIZE ? (
            <div className="flex items-center justify-between gap-2 text-sm">
              <Button size="sm" variant="outline" className="min-h-11" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                {t('labor.workValues.prev')}
              </Button>
              <span>{t('labor.workValues.pageOf', { page, last: lastPage })}</span>
              <Button size="sm" variant="outline" className="min-h-11" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>
                {t('labor.workValues.next')}
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
      <LaborOperationDialog operation={dialog?.operation ?? null} open={dialog !== null} onClose={() => setDialog(null)} />
      <LaborBulkRateDialog
        open={bulkOpen}
        search={search.trim()}
        categoryId={categoryId}
        categoryName={flattenLaborCategories(categories).find((category) => category.id === categoryId)?.name}
        onClose={() => setBulkOpen(false)}
      />
    </div>
  )
}
