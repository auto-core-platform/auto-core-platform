import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import type { WorkshopOrder } from '@/api/types'
import { buttonVariants } from '@/components/ui/button'
import { formatDateTime } from '@/lib/format'
import { mergeConflictingTexts, type OrderFieldConflict } from '../order-field-conflict'

type Priority = NonNullable<WorkshopOrder['priority']>

type Props = {
  conflict: OrderFieldConflict | undefined
  /** `value` is saved over their version; undefined keeps their version and drops the own one. */
  onResolve: (conflict: OrderFieldConflict, value: string | null | undefined) => void
}

/** Shows both versions of a field somebody else changed in the meantime; it stays until the user chooses. */
export function OrderFieldConflictDialog({ conflict, onResolve }: Props) {
  return (
    <AlertDialog open={conflict !== undefined}>
      {conflict ? <ConflictContent conflict={conflict} onResolve={onResolve} /> : null}
    </AlertDialog>
  )
}

function ConflictContent({ conflict, onResolve }: { conflict: OrderFieldConflict; onResolve: Props['onResolve'] }) {
  const { t } = useTranslation('workshop')
  const isText = conflict.field !== 'priority' && conflict.field !== 'pickupPromisedAt'
  const shown = (value: string | null) => {
    if (conflict.field === 'priority') return t(`taskList.priority.${(value ?? 'NORMAL') as Priority}`)
    if (conflict.field === 'pickupPromisedAt') return value ? formatDateTime(value) : t('orderHeader.notSet')
    return value || t('orderDetail.conflict.empty')
  }
  const versions = [
    { key: 'theirs', label: t('orderDetail.conflict.theirs'), value: shown(conflict.theirs) },
    { key: 'mine', label: t('orderDetail.conflict.mine'), value: shown(conflict.mine) },
  ]

  return (
    // Escape would drop the own version without a choice.
    <AlertDialogContent
      aria-describedby={undefined}
      className="max-h-[90dvh] overflow-y-auto"
      onEscapeKeyDown={(event) => event.preventDefault()}
      data-testid="order-field-conflict"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>
          {t('orderDetail.conflict.title', { field: t(`orderDetail.fieldLabels.${conflict.field}`) })}
        </AlertDialogTitle>
      </AlertDialogHeader>
      {versions.map((version) => (
        <section key={version.key} className="space-y-1 text-sm" data-testid={`conflict-${version.key}`}>
          <h3 className="text-muted-foreground">{version.label}</h3>
          <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-md border p-2">{version.value}</p>
        </section>
      ))}
      {/* One gap for both layouts: the built-in margins would add to it and push the buttons past the content. */}
      <AlertDialogFooter className="gap-2 sm:flex-wrap sm:space-x-0">
        <AlertDialogCancel className="mt-0 min-h-11" onClick={() => onResolve(conflict, undefined)}>
          {t('orderDetail.conflict.keepTheirs')}
        </AlertDialogCancel>
        <AlertDialogAction
          className={isText ? buttonVariants({ variant: 'outline', className: 'min-h-11 text-foreground' }) : 'min-h-11'}
          onClick={() => onResolve(conflict, conflict.mine)}
        >
          {t('orderDetail.conflict.saveMine')}
        </AlertDialogAction>
        {isText ? (
          <AlertDialogAction
            className="min-h-11"
            onClick={() =>
              onResolve(conflict, mergeConflictingTexts(conflict.base ?? '', conflict.theirs ?? '', conflict.mine ?? ''))
            }
          >
            {t('orderDetail.conflict.saveBoth')}
          </AlertDialogAction>
        ) : null}
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}
