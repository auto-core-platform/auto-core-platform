import { Loader2, ScanLine, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { noticeTone } from '@/components/status/tones'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { needsUser, useLineEntries, type PartScan } from './line-entries-context'

const SCAN_ACTION = { none: 'asPart', choose: 'show', failed: 'retry', unsaved: 'retry', locked: 'retry' } as const

interface PartScanListProps {
  taskId: string
  /** Puts the scan into the entry field; without it the task takes no lines now. */
  onTake?: (scan: PartScan) => void
}

function ScanRow({ scan, onTake }: { scan: PartScan; onTake?: (scan: PartScan) => void }) {
  const { t } = useTranslation('workshop')
  const { retry, drop } = useLineEntries()
  const { state, text } = scan
  if (state === 'searching') {
    return (
      <li tabIndex={-1} data-open-scan="" className="flex min-h-9 items-center gap-2 px-2 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        {t('taskLineEditor.scan.searching', { text })}
      </li>
    )
  }
  const action = SCAN_ACTION[state]
  const label = action === 'retry' ? t('taskLineEditor.searchRetry') : t(`taskLineEditor.scan.${action}`)
  return (
    <li
      tabIndex={-1}
      data-open-scan=""
      className="flex min-h-11 flex-wrap items-center gap-2 rounded-sm px-2 focus:outline-none focus:ring-2 focus:ring-ring"
    >
      <span className={cn('min-w-0 [overflow-wrap:anywhere]', state === 'failed' || state === 'unsaved' ? 'text-destructive' : 'text-warning')}>
        {t(`taskLineEditor.scan.${state}`, { text })}
      </span>
      {onTake && (
        <Button
          type="button"
          variant="outline"
          className="h-11 pointer-fine:h-9"
          data-action-exempt="ui-state"
          aria-label={`${label}: ${text}`}
          onClick={() => (action === 'retry' ? retry(scan) : onTake(scan))}
        >
          {label}
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-11 pointer-fine:size-9"
        data-action-exempt="ui-state"
        aria-label={t('taskLineEditor.scan.dismiss', { text })}
        onClick={() => drop(scan.id)}
      >
        <X className="size-4" aria-hidden="true" />
      </Button>
    </li>
  )
}

/** The scans of a task that are not on it yet. */
export function PartScanList({ taskId, onTake }: PartScanListProps) {
  const { t } = useTranslation('workshop')
  const scans = useLineEntries().scans.filter((scan) => scan.taskId === taskId && !scan.inField)
  if (scans.length === 0) return null
  return (
    <ul aria-label={t('taskLineEditor.scan.list')} aria-live="polite" className="pb-1">
      {scans.map((scan) => <ScanRow key={scan.id} scan={scan} onTake={onTake} />)}
    </ul>
  )
}

/** On the row of a closed task: scans in it wait for the user. */
export function OpenScansMark({ taskId }: { taskId: string }) {
  const { t } = useTranslation('workshop')
  const count = useLineEntries().scans.filter((scan) => scan.taskId === taskId && needsUser(scan)).length
  if (count === 0) return null
  return (
    <Badge variant="outline" className={cn('gap-1 whitespace-nowrap align-middle text-warning', noticeTone.warning)} data-testid={`task-open-scans-${taskId}`}>
      <ScanLine className="size-3" aria-hidden="true" />
      {t('taskLineEditor.scan.open', { count })}
    </Badge>
  )
}
