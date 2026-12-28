import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface DocumentNotice {
  /** Stable key. */
  id: string
  content: ReactNode
  /** Look of the line while this notice is the first one. Default `danger`. */
  tone?: 'danger' | 'warning' | 'info'
  /** The one step that settles it, at the end of the line while this notice is the first one. */
  action?: ReactNode
}

/** A red frame only for what blocks something. */
const TONES = { danger: '', warning: 'border-warning/40 bg-warning/10', info: '' }

interface DocumentNoticesProps {
  notices: readonly DocumentNotice[]
  className?: string
  /**
   * The notices in full with their actions. They replace the short lines behind the button and stay mounted while
   * closed, because they own dialogs and Cmd+K actions.
   */
  details?: ReactNode
  /** The details say nothing beyond the line right now: no button. */
  detailsEmpty?: boolean
}

/** "+2" for the notices behind the first one, "Details" for one notice that has more to say, "–" to close. */
function toggleText(open: boolean, others: number, detailsLabel: string): string {
  if (open) return '–'
  return others > 0 ? `+${others}` : detailsLabel
}

/**
 * At most one line of notices under the facts of a document: the first one in the order given, the others behind "+n".
 * The caller passes only notices that apply; with none nothing renders.
 */
export function DocumentNotices({ notices, className, details, detailsEmpty = false }: DocumentNoticesProps) {
  const { t } = useTranslation('common')
  const [open, setOpen] = useState(false)
  const listId = useId()
  if (notices.length === 0) return details ? <div hidden>{details}</div> : null
  const [first, ...others] = notices
  const expandable = others.length > 0 || (Boolean(details) && !detailsEmpty)
  const closedName = others.length > 0 ? t('documentNotices.more', { count: others.length }) : t('documentNotices.details')
  return (
    <Alert
      variant={(first.tone ?? 'danger') === 'danger' ? 'destructive' : 'default'}
      // Each notice says itself whether it is announced.
      role={undefined}
      className={cn('py-2 text-foreground md:py-1.5', TONES[first.tone ?? 'danger'], className)}
      data-testid="document-notices"
    >
      <div className="flex items-start gap-3 max-sm:flex-wrap">
        <div id={details ? undefined : listId} className="min-w-0 flex-1 space-y-1.5">
          <div>{first.content}</div>
          {open && !details ? others.map(({ id, content }) => <div key={id}>{content}</div>) : null}
        </div>
        {first.action}
        {expandable ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-my-1 h-7 shrink-0 px-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            data-action-exempt="ui-state"
            aria-expanded={open}
            aria-controls={listId}
            aria-label={open ? t('documentNotices.less') : closedName}
            onClick={() => setOpen((shown) => !shown)}
          >
            {toggleText(open, others.length, t('documentNotices.details'))}
          </Button>
        ) : null}
      </div>
      {details ? (
        <div id={listId} hidden={!open} className="mt-2 space-y-3 pb-1">
          {details}
        </div>
      ) : null}
    </Alert>
  )
}
