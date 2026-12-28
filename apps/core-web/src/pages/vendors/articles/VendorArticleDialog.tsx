import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useInventory } from '@/api/inventory'
import type { VendorArticle } from '@/api/types'
import { useVendorArticleMutations } from '@/api/vendor-articles'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'
import { draftCost, vendorArticleDraft } from './vendor-article-draft'

interface Part {
  id: string
  name: string
  sku: string
}

function PartPicker({ part, onPick }: { part: Part | null; onPick: (part: Part | null) => void }) {
  const { t } = useTranslation('finance')
  const [search, setSearch] = useState('')
  const term = search.trim()
  const { data, isFetching } = useInventory({ search: term, pageSize: 5 }, { enabled: term.length > 0 })
  const hits = term ? (data?.data ?? []).filter((hit) => !hit.inactive) : []

  if (part) {
    return (
      <div className='flex items-center justify-between gap-2'>
        <p className='min-w-0 break-words text-sm'>
          <span className='font-medium'>{part.name}</span>
          <span className='block text-xs text-muted-foreground'>{part.sku}</span>
        </p>
        <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => onPick(null)}>
          {t('vendorArticles.changePart')}
        </Button>
      </div>
    )
  }
  return (
    <div className='space-y-2'>
      <Label htmlFor='vendor-article-part' className={REQUIRED_LABEL_CLASS}>
        {t('vendorArticles.part')}
      </Label>
      <Input
        id='vendor-article-part'
        className='min-h-11'
        aria-required
        value={search}
        placeholder={t('vendorArticles.partSearch')}
        onChange={(event) => setSearch(event.target.value)}
      />
      {term && !isFetching && hits.length === 0 ? <p className='text-sm text-muted-foreground'>{t('vendorArticles.noPart')}</p> : null}
      {hits.length > 0 && (
        <ul className='divide-y rounded-md border'>
          {hits.map((hit) => (
            <li key={hit.id}>
              <button type='button' data-action-exempt='ui-state' className='min-h-11 w-full px-3 py-2 text-left hover:bg-muted' onClick={() => onPick(hit)}>
                <span className='text-sm font-medium'>{hit.name}</span>
                <span className='block text-xs text-muted-foreground'>{hit.sku}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function VendorArticleDialog({
  vendorId,
  article,
  onClose,
}: {
  vendorId: string
  /** null: assign a new one. */
  article: VendorArticle | null
  onClose: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { create, update } = useVendorArticleMutations(vendorId)
  const [draft, setDraft] = useState(() => vendorArticleDraft(article))
  const [part, setPart] = useState<Part | null>(null)
  const cost = draftCost(draft.cost, i18n.language)
  const reason =
    !article && !part ? t('vendorArticles.choosePart') : cost === undefined ? t('vendorArticles.invalidCost') : null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (reason || cost === undefined) return
    const body = { vendorArticleNo: draft.number.trim(), lastCost: cost }
    try {
      if (article) await update.mutateAsync({ id: article.id, body })
      else if (part) await create.mutateAsync({ ...body, catalogItemId: part.id })
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent fullScreenOnPhone>
        <DialogHeader>
          <DialogTitle>{t(article ? 'vendorArticles.edit' : 'vendorArticles.assign')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className='space-y-4'>
          {article ? (
            <p className='text-sm font-medium'>{article.catalog_item?.name}</p>
          ) : (
            <PartPicker part={part} onPick={setPart} />
          )}
          <div className='space-y-1'>
            <Label htmlFor='vendor-article-number'>{t('columns.vendorArticleNo')}</Label>
            <Input id='vendor-article-number' className='min-h-11' maxLength={64} value={draft.number} onChange={(event) => setDraft({ ...draft, number: event.target.value })} />
          </div>
          <div className='space-y-1'>
            <Label htmlFor='vendor-article-cost'>{t('vendorArticles.cost')}</Label>
            <Input id='vendor-article-cost' className='min-h-11' inputMode='decimal' aria-invalid={cost === undefined || undefined} value={draft.cost} onChange={(event) => setDraft({ ...draft, cost: event.target.value })} />
          </div>
          <DialogFooter>
            <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={onClose}>
              {t('actions.cancel')}
            </Button>
            <div className='grid gap-1 sm:justify-items-end'>
              <Button type='submit' className='min-h-11' disabled={Boolean(reason) || create.isPending || update.isPending} aria-describedby={disabledReasonDescribedBy('vendor-article-reason', reason)}>
                {t('vendorArticles.save')}
              </Button>
              <DisabledReason id='vendor-article-reason' reason={reason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
