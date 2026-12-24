import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import {
  useCloseLegacyOpenItems,
  useLegacyOpenItemClosurePreview,
  type LegacyOpenItemClosureCandidate,
} from '@/api/useLegacyOpenItems'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createLegacyOpenItemsCloseAction } from '@/features/actions/legacy-open-item-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateShort } from '@/lib/format'
import { canCloseLegacyOpenItems } from '@/lib/legacy-open-items-access'
import { formatCurrency } from '@/lib/utils'

function EntityChoice({
  candidates,
  selectedId,
  onSelect,
}: {
  candidates: LegacyOpenItemClosureCandidate[]
  selectedId: string
  onSelect: (id: string) => void
}) {
  const { t } = useTranslation('finance')
  if (candidates.length < 2) {
    return <p className='text-sm font-medium'>{candidates[0]?.legal_entity_name}</p>
  }
  return (
    <fieldset>
      <legend className='text-sm font-medium'>{t('legacyOpenItems.close.legalEntity')}</legend>
      {candidates.map((candidate) => (
        <label key={candidate.legal_entity_id} className='flex min-h-11 items-center gap-2 text-sm'>
          <input
            type='radio'
            name='legacy-close-entity'
            checked={candidate.legal_entity_id === selectedId}
            onChange={() => onSelect(candidate.legal_entity_id)}
          />
          {candidate.legal_entity_name}
        </label>
      ))}
    </fieldset>
  )
}

function StockSummary({ candidate }: { candidate: LegacyOpenItemClosureCandidate }) {
  const { t } = useTranslation('finance')
  return (
    <dl className='grid grid-cols-2 gap-1 text-sm' data-testid='legacy-close-summary'>
      <dt className='text-muted-foreground'>{t('legacyOpenItems.close.count')}</dt>
      <dd className='text-right tabular-nums'>{candidate.count}</dd>
      <dt className='text-muted-foreground'>{t('legacyOpenItems.close.sum')}</dt>
      <dd className='text-right tabular-nums'>{formatCurrency(candidate.remaining_amount, 'EUR')}</dd>
      <dt className='text-muted-foreground'>{t('legacyOpenItems.close.asOf')}</dt>
      <dd className='text-right tabular-nums'>{formatDateShort(candidate.as_of)}</dd>
    </dl>
  )
}

function CloseDialog({
  candidates,
  isPending,
  isError,
  onClose,
}: {
  candidates: LegacyOpenItemClosureCandidate[]
  isPending: boolean
  isError: boolean
  onClose: () => void
}) {
  const { t } = useTranslation(['finance', 'common'])
  const [pickedId, setPickedId] = useState('')
  const close = useCloseLegacyOpenItems()
  const selected = candidates.find((candidate) => candidate.legal_entity_id === pickedId) ?? candidates[0]
  const confirm = (candidate: LegacyOpenItemClosureCandidate) =>
    close.mutate(candidate, {
      onSuccess: () => {
        toast.success(t('finance:legacyOpenItems.close.done'))
        onClose()
      },
      onError: (error) => toast.error(getErrorMessage(error, t('finance:legacyOpenItems.close.failed'))),
    })
  const emptyText = isError ? 'loadFailed' : isPending ? 'loading' : 'nothing'

  return (
    <AlertDialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('finance:legacyOpenItems.close.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(`finance:legacyOpenItems.close.${selected ? 'hint' : emptyText}`)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {selected ? (
          <>
            <EntityChoice candidates={candidates} selectedId={selected.legal_entity_id} onSelect={setPickedId} />
            <StockSummary candidate={selected} />
          </>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('common:actions.cancel')}</AlertDialogCancel>
          {selected ? (
            <Button
              variant='destructive'
              className='min-h-11'
              data-action-id={ENTITY_ACTION_IDS.legacyOpenItemsClose}
              disabled={close.isPending}
              onClick={() => confirm(selected)}
            >
              {close.isPending ? <Loader2 className='mr-2 h-4 w-4 animate-spin' aria-hidden='true' /> : null}
              {t('finance:legacyOpenItems.close.confirm')}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** "Close old items" for owner and admin: hidden without a stock, confirmed with count, sum and snapshot day. */
export function CloseLegacyStock({ access }: { access: Access }) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  const allowed = canCloseLegacyOpenItems(access)
  const preview = useLegacyOpenItemClosurePreview(allowed)
  const candidates = preview.data?.legal_entities ?? []
  const action = createLegacyOpenItemsCloseAction(t)
  const openClose = useCallback(() => setOpen(true), [])
  useActionParamOpen(ENTITY_ACTION_IDS.legacyOpenItemsClose, openClose)

  if (!allowed) return null
  return (
    <>
      <RegistryActionButton
        className='min-h-11'
        action={action}
        record={{ hasStock: candidates.length > 0 }}
        runContext={{ openClose }}
        access={access}
      />
      {open ? (
        <CloseDialog
          candidates={candidates}
          isPending={preview.isPending}
          isError={preview.isError}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}
