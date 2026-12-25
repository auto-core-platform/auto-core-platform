import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { useOrderMechanicFindings } from '@/components/workshop/MechanicFindingAdvisorPanel'

/**
 * AUT-4464: names the mechanic findings nobody has answered yet, with their task. A hint only, never a lock.
 * Only `PENDING` is open; an answered, rejected or closed finding is not listed.
 */
export function OpenFindingsHint({ order }: { order: Pick<WorkshopOrder, 'id' | 'tasks'> }) {
  const { t } = useTranslation('workshop')
  const allowed = can(useAccess(), 'workshop.finding.read')
  const query = useOrderMechanicFindings(allowed ? order.id : null)

  // A failed refresh keeps the findings already loaded.
  if (query.isError && !query.data) {
    return (
      <p role='alert' className='text-sm text-warning' data-testid='open-findings-failed'>
        {t('openFindings.loadFailed')}
      </p>
    )
  }
  const open = (query.data ?? []).filter((finding) => finding.status === 'PENDING')
  if (open.length === 0) return null
  const taskTitle = (taskId: string) => order.tasks?.find((task) => task.id === taskId)?.title

  return (
    <section className='text-sm' data-testid='open-findings-hint'>
      <h3 className='font-medium text-warning'>{t('openFindings.heading')}</h3>
      <ul className='mt-1 list-disc space-y-0.5 pl-5'>
        {open.map((finding) => (
          <li key={finding.proposal_id} className='whitespace-pre-wrap break-words'>
            {[taskTitle(finding.workshop_task_id), finding.finding_text].filter(Boolean).join(': ')}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The same hint in the billing area, until the invoice is issued (a further draft counts as not yet issued). */
export function BillingOpenFindingsHint({
  order,
  hasIssuedInvoice,
  canIssueInvoice,
}: {
  order: Pick<WorkshopOrder, 'id' | 'tasks'>
  hasIssuedInvoice: boolean
  canIssueInvoice: boolean
}) {
  if (hasIssuedInvoice && !canIssueInvoice) return null
  return <OpenFindingsHint order={order} />
}
