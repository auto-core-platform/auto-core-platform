import type { AgentActionLog } from '@/api/agent-actions'
import { RecordLink, resolveRecordPath } from './ApprovalsTab.recordLink'

const SUBJECT_KINDS = [
  ['order', 'WorkshopOrder'],
  ['customer', 'Customer'],
  ['vehicle', 'Vehicle'],
] as const

/** Order, customer and vehicle of an activity row, each linked to its record. */
export function ActivitySubject({ log }: { log: AgentActionLog }) {
  const links = SUBJECT_KINDS.flatMap(([key, entity]) => {
    const ref = log.subject?.[key]
    const href = ref ? resolveRecordPath(entity, ref.id) : null
    // With an order and a customer the row is already unique; the vehicle would only repeat it.
    const redundant = key === 'vehicle' && log.subject?.order && log.subject.customer
    return ref && href && !redundant ? [{ key, href, label: ref.label }] : []
  })
  if (links.length === 0) return <span className="text-muted-foreground">—</span>
  return (
    <div className="flex flex-col items-start" data-testid={`activity-subject-${log.id}`}>
      {links.map((link) => (
        <RecordLink key={link.key} to={link.href} testId={`activity-subject-${link.key}-${log.id}`}>
          {link.label}
        </RecordLink>
      ))}
    </div>
  )
}
