import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Pencil, Trash2 } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import type { VendorArticle } from '@/api/types'
import { useVendorArticleMutations } from '@/api/vendor-articles'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { canManageVendorArticles } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  createVendorArticleRowActions,
  setVendorArticlePaletteActions,
  type VendorArticleHandlers,
} from '@/features/actions/vendor-article-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { formatUnitPrice } from '@/lib/unit-price'
import { cn, formatCurrency } from '@/lib/utils'
import { EmptyRow, MissingValue, toNumber } from '../vendor-detail-tabs'
import { VendorArticleDialog } from './VendorArticleDialog'

function LastCost({ article }: { article: VendorArticle }) {
  if (article.last_cost == null) return <MissingValue />
  return (
    <>
      {formatUnitPrice(toNumber(article.last_cost))}
      {article.last_cost_at && <div className='text-xs text-muted-foreground'>{formatDate(new Date(article.last_cost_at))}</div>}
    </>
  )
}

function ArticleRow({ article, canEdit, handlers }: { article: VendorArticle; canEdit: boolean; handlers: VendorArticleHandlers }) {
  const { t } = useTranslation('finance')
  const name = article.catalog_item?.name ?? article.vendor_article_no
  return (
    <TableRow>
      <TableCell className='max-sm:hidden font-mono font-medium text-xs'>{article.vendor_article_no || <MissingValue />}</TableCell>
      <TableCell className='max-sm:whitespace-normal max-sm:break-words'>
        {article.catalog_item ? (
          <div className='flex items-center gap-2 max-sm:flex-col max-sm:items-start max-sm:gap-0'>
            <span className='font-medium max-sm:break-words'>{article.catalog_item.name}</span>
            <span className='text-xs text-muted-foreground font-mono'>({article.catalog_item.sku})</span>
            {article.vendor_article_no && <span className='text-xs font-mono sm:hidden'>{article.vendor_article_no}</span>}
          </div>
        ) : (
          <MissingValue />
        )}
      </TableCell>
      <TableCell className='text-right'>
        <LastCost article={article} />
      </TableCell>
      <TableCell className='max-sm:hidden text-right'>
        {article.last_rrp != null ? formatCurrency(toNumber(article.last_rrp)) : <MissingValue />}
      </TableCell>
      {canEdit && (
        <TableCell>
          <div className='flex justify-end gap-1 max-sm:flex-col max-sm:items-end'>
            <Button variant='ghost' size='icon' className='min-h-11 min-w-11' data-action-id={ENTITY_ACTION_IDS.vendorArticleEdit} aria-label={t('vendorArticles.editNamed', { name })} onClick={() => handlers.edit(article.id)}>
              <Pencil className='h-4 w-4' />
            </Button>
            <Button variant='ghost' size='icon' className='min-h-11 min-w-11' data-action-id={ENTITY_ACTION_IDS.vendorArticleRemove} aria-label={t('vendorArticles.removeNamed', { name })} onClick={() => handlers.remove(article.id)}>
              <Trash2 className='h-4 w-4' />
            </Button>
          </div>
        </TableCell>
      )}
    </TableRow>
  )
}

/** `undefined`: closed, `null`: a new one. `?add=article` opens a new one (from Cmd+K). */
function useArticleDialog() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [edited, setEdited] = useState<VendorArticle | null | undefined>(undefined)
  const add = searchParams.get('add') === 'article'
  const open = (value: VendorArticle | null | undefined) => {
    if (add) {
      const next = new URLSearchParams(searchParams)
      next.delete('add')
      setSearchParams(next, { replace: true })
    }
    setEdited(value)
  }
  return { edited: add ? null : edited, open }
}

/** Hands change and remove of the listed rows to Cmd+K while the tab is open. */
function useArticlePalette(vendorId: string, articles: VendorArticle[], handlers: VendorArticleHandlers) {
  const { t } = useTranslation('finance')
  const latest = useRef(handlers)
  useEffect(() => {
    latest.current = handlers
  })
  useEffect(() => {
    const rows = articles.map((article) => ({
      id: article.id,
      name: [article.catalog_item?.name, article.vendor_article_no].filter(Boolean).join(' · '),
    }))
    setVendorArticlePaletteActions({
      vendorId,
      actions: createVendorArticleRowActions(t, rows, {
        edit: (id) => latest.current.edit(id),
        remove: (id) => latest.current.remove(id),
      }),
    })
    return () => setVendorArticlePaletteActions(null)
  }, [t, vendorId, articles])
}

function RemoveArticleDialog({ vendorId, article, onClose }: { vendorId: string; article: VendorArticle; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const { remove } = useVendorArticleMutations(vendorId)
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('vendorArticles.remove')}</AlertDialogTitle>
          <AlertDialogDescription>{article.catalog_item?.name}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className='min-h-11'
            data-action-id={ENTITY_ACTION_IDS.vendorArticleRemove}
            onClick={() => remove.mutate(article.id, { onError: (error) => toast.error(getErrorMessage(error)) })}
          >
            {t('vendorArticles.removeConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const HEADINGS = ['vendorArticleNo', 'catalogItem', 'lastCost', 'lastRrp'] as const
/** On a phone the number moves under the part, and the RRP is left to wider screens. */
const PHONE_HIDDEN: ReadonlySet<string> = new Set(['vendorArticleNo', 'lastRrp'])

function ArticleTableBody({ articles, isLoading, canEdit, handlers }: {
  articles: VendorArticle[]
  isLoading: boolean
  canEdit: boolean
  handlers: VendorArticleHandlers
}) {
  const { t } = useTranslation('finance')
  const columns = canEdit ? 5 : 4
  if (isLoading) return <EmptyRow colSpan={columns}>{t('vendors.detail.loadingArticles')}</EmptyRow>
  if (articles.length === 0) {
    return <EmptyRow colSpan={columns}>{t(canEdit ? 'vendorArticles.empty' : 'vendors.detail.noVendorArticles')}</EmptyRow>
  }
  return articles.map((article) => <ArticleRow key={article.id} article={article} canEdit={canEdit} handlers={handlers} />)
}

/** AUT-3712: the supplier's parts with number and last price; goods receipts fill it, the parts clerk edits it. */
export function VendorArticlesTab({ vendorId, articles, isLoading }: { vendorId: string; articles: VendorArticle[]; isLoading: boolean }) {
  const { t } = useTranslation('finance')
  const canEdit = canManageVendorArticles(useAccess())
  const dialog = useArticleDialog()
  const [removed, setRemoved] = useState<VendorArticle | null>(null)
  const find = (id: string) => articles.find((article) => article.id === id)
  const handlers: VendorArticleHandlers = {
    edit: (id) => dialog.open(find(id)),
    remove: (id) => setRemoved(find(id) ?? null),
  }
  useArticlePalette(vendorId, articles, handlers)

  return (
    <Card>
      <CardContent className='p-0'>
        {canEdit && (
          <div className='flex justify-end p-3'>
            <Button className='min-h-11' data-action-id={ENTITY_ACTION_IDS.vendorArticleAssign} onClick={() => dialog.open(null)}>
              {t('vendorArticles.assign')}
            </Button>
          </div>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              {HEADINGS.map((key, index) => (
                <TableHead key={key} className={cn(index > 1 && 'text-right', PHONE_HIDDEN.has(key) && 'max-sm:hidden')}>
                  {t(`columns.${key}`)}
                </TableHead>
              ))}
              {canEdit && <TableHead aria-label={t('vendorArticles.actions')} />}
            </TableRow>
          </TableHeader>
          <TableBody>
            <ArticleTableBody articles={articles} isLoading={isLoading} canEdit={canEdit} handlers={handlers} />
          </TableBody>
        </Table>
      </CardContent>
      {dialog.edited !== undefined && canEdit && (
        <VendorArticleDialog vendorId={vendorId} article={dialog.edited} onClose={() => dialog.open(undefined)} />
      )}
      {removed && <RemoveArticleDialog vendorId={vendorId} article={removed} onClose={() => setRemoved(null)} />}
    </Card>
  )
}
