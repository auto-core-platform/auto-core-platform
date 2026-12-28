import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface DocumentNotice {
  /** Stable key. */
  id: string
  content: ReactNode
  /** Only informs: no red frame while it stands first. */
  neutral?: boolean
}

/**
 * At most one line of notices under the facts of a document: the first one in the order given, the others behind "+n".
 * The caller passes only notices that apply; with none nothing renders.
 */
export function DocumentNotices({ notices, className }: { notices: readonly DocumentNotice[]; className?: string }) {
  const { t } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const listId = useId()
  if (notices.length === 0) return null
  const [first, ...others] = notices
  return (
    <Alert
      variant={first.neutral ? 'default' : 'destructive'}
      // Each notice says itself whether it is announced.
      role={undefined}
      className={cn('flex items-start gap-3 py-2 text-foreground md:py-1.5', className)}
      data-testid="document-notices"
    >
      <div id={listId} className="min-w-0 flex-1 space-y-1.5">
        <div>{first.content}</div>
        {open ? others.map(({ id, content }) => <div key={id}>{content}</div>) : null}
      </div>
      {others.length > 0 ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-my-1 h-7 shrink-0 px-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          data-action-exempt="ui-state"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={open ? t('documentNotices.less') : t('documentNotices.more', { count: others.length })}
          onClick={() => setOpen((shown) => !shown)}
        >
          {open ? '–' : `+${others.length}`}
        </Button>
      ) : null}
    </Alert>
  )
}
