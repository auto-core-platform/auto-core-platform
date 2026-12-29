import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert } from '@/components/ui/alert'
import { noticeTone } from '@/components/status/tones'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface DocumentNotice {
  /** Stable key. */
  id: string
  content: ReactNode
  /** Look of the line while this notice is the first one. Default `danger`. */
  tone?: 'danger' | 'warning' | 'info'
  /** The one step that settles it, at the end of its line. */
  action?: ReactNode
}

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

function NoticesToggle({ open, others, listId, onToggle }: { open: boolean; others: number; listId: string; onToggle: () => void }) {
  const { t } = useTranslation('common')
  const closedName = others > 0 ? t('documentNotices.more', { count: others }) : t('documentNotices.details')
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="-my-1 h-7 shrink-0 px-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      data-action-exempt="ui-state"
      aria-expanded={open}
      aria-controls={listId}
      aria-label={open ? t('documentNotices.less') : closedName}
      onClick={onToggle}
    >
      {toggleText(open, others, t('documentNotices.details'))}
    </Button>
  )
}

/** Stays mounted while closed: the details own dialogs and Cmd+K actions. */
function NoticeDetails({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  if (!children) return null
  return (
    <div id={id} hidden={!open} className="mt-2 space-y-3 pb-1">
      {children}
    </div>
  )
}

/** Text and button of one notice at one height. */
function NoticeLine({ content, action }: Pick<DocumentNotice, 'content' | 'action'>) {
  if (!action) return <div>{content}</div>
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">{content}</div>
      {action}
    </div>
  )
}

/**
 * At most one line of notices under the facts of a document: the first one in the order given, the others behind "+n".
 * The caller passes only notices that apply; with none nothing renders.
 */
export function DocumentNotices({ notices, className, details, detailsEmpty = false }: DocumentNoticesProps) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const [first, ...others] = notices
  if (!first) return details ? <div hidden>{details}</div> : null
  const tone = first.tone ?? 'danger'
  const expandable = others.length > 0 || (Boolean(details) && !detailsEmpty)
  return (
    <Alert
      variant={tone === 'danger' ? 'destructive' : 'default'}
      // Each notice says itself whether it is announced.
      role={undefined}
      className={cn('py-2 text-foreground md:py-1.5', noticeTone[tone], className)}
      data-testid="document-notices"
    >
      <div className={cn('flex gap-3', open ? 'items-start' : 'items-center')}>
        <div id={details ? undefined : listId} className="min-w-0 flex-1 space-y-1.5">
          <NoticeLine content={first.content} action={first.action} />
          {open && !details ? others.map(({ id, content, action }) => <NoticeLine key={id} content={content} action={action} />) : null}
        </div>
        {expandable ? <NoticesToggle open={open} others={others.length} listId={listId} onToggle={() => setOpen((shown) => !shown)} /> : null}
      </div>
      <NoticeDetails id={listId} open={open}>{details}</NoticeDetails>
    </Alert>
  )
}
