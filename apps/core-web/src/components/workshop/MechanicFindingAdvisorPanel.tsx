import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusBadge } from '@/components/status/StatusBadge'
import { fetchWithAuth } from '@/api/client'
import { workshopKeys } from '@/api/workshop'
import { throwHttpError } from '@/lib/error-utils'
import type { WorkshopTask } from '@/api/types'
import { MechanicFindingLines } from '@/components/workshop/MechanicFindingLines'
import { JobMediaList, type WorkshopJobMedia } from '@/components/workshop/JobMediaList'
import { useAdoptFindingLines, type AdoptableFinding } from '@/components/workshop/useAdoptFindingLines'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { parseFindingLines } from '@/lib/mechanic-finding-lines'
import { useAccess } from '@/access/use-access'

export type WorkshopMechanicFinding = {
  proposal_id: string
  trace_id: string
  status: string
  workshop_task_id: string
  finding_text: string
  mechanic_name?: string | null
  media: Array<{ id: string; mime_type: string; caption: string | null; read_url: string }>
  summary: string | null
  proposed_line_items?: unknown[]
  created_at: string
}

type OrderMechanicFindings = { data: WorkshopMechanicFinding[]; job_media?: WorkshopJobMedia[] }

async function fetchMechanicFindings(orderId: string): Promise<OrderMechanicFindings> {
  const response = await fetchWithAuth(
    `/api/workshop/orders/${encodeURIComponent(orderId)}/mechanic-findings`,
  )
  if (!response.ok) {
    await throwHttpError(response, 'Failed to load mechanic findings')
  }
  return (await response.json()) as OrderMechanicFindings
}

/** Findings and all job photos of one order incl. signed photo URLs (tenant and site scoped by the API). */
export function useOrderMechanicFindings(orderId: string | null | undefined) {
  return useQuery({ ...orderFindingsQuery(orderId), select: (body) => body.data })
}

export function orderFindingsQuery(orderId: string | null | undefined) {
  return {
    queryKey: [...workshopKeys.detail(orderId ?? ''), 'mechanic-findings'],
    queryFn: () => fetchMechanicFindings(orderId as string),
    enabled: Boolean(orderId),
    // Someone else may have answered in the meantime, and no realtime event says so (AUT-4464).
    refetchOnMount: 'always' as const,
  }
}

type MechanicFindingAdvisorPanelProps = {
  orderId: string
  /** Tasks of the order; without them the proposed lines are shown but cannot be adopted. */
  tasks?: WorkshopTask[]
}

export function MechanicFindingAdvisorPanel({ orderId, tasks }: MechanicFindingAdvisorPanelProps) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const query = useQuery(orderFindingsQuery(orderId))

  // Open findings stand at the top of the order (OpenFindingsBanner); here are only the answered ones.
  const findings = (query.data?.data ?? []).filter((finding) => finding.status !== 'PENDING')
  const jobMedia = query.data?.job_media ?? []
  const adoptable: AdoptableFinding[] = findings.flatMap((finding) => {
    const lines = parseFindingLines(finding.proposed_line_items)
    // A declined finding stays on the order (AUT-4737), but its lines are never taken over.
    return finding.status !== 'REJECTED' && lines.length > 0 && tasks?.some((task) => task.id === finding.workshop_task_id)
      ? [{ proposalId: finding.proposal_id, taskId: finding.workshop_task_id, lines }]
      : []
  })
  const adopt = useAdoptFindingLines(orderId, tasks, adoptable)
  if (query.isError) {
    return <p role='status' className='text-sm text-destructive'>{t('mechanicFinding.loadFailed')}</p>
  }
  if (findings.length === 0 && jobMedia.length === 0) {
    return null
  }

  return (
    <Card data-testid='mechanic-finding-advisor-panel'>
      <CardHeader className='pb-3'>
        <CardTitle className='text-base'>{t('mechanicFinding.title')}</CardTitle>
        <p className='text-sm text-muted-foreground'>{t('mechanicFinding.description')}</p>
      </CardHeader>
      <CardContent className='space-y-4'>
        <JobMediaList media={jobMedia} />
        {findings.map((finding) => (
          <article
            key={finding.proposal_id}
            className='rounded-md border border-border p-4 space-y-2'
            data-testid={`mechanic-finding-${finding.proposal_id}`}
          >
            <div className='flex flex-wrap items-center gap-2'>
              <StatusBadge status={finding.status} />
              {finding.summary && (
                <span className='text-sm font-medium text-foreground'>{finding.summary}</span>
              )}
            </div>
            <p className='text-sm whitespace-pre-wrap text-foreground'>{finding.finding_text}</p>
            <FindingLinesBlock
              finding={finding}
              adoptable={adoptable.find((entry) => entry.proposalId === finding.proposal_id)}
              adopt={adopt}
              access={access}
            />
            <FindingMediaList media={finding.media} />
          </article>
        ))}
      </CardContent>
    </Card>
  )
}

type FindingLinesBlockProps = {
  finding: WorkshopMechanicFinding
  adoptable: AdoptableFinding | undefined
  adopt: ReturnType<typeof useAdoptFindingLines>
  access: ReturnType<typeof useAccess>
}

export function FindingMediaList({ media }: { media: WorkshopMechanicFinding['media'] }) {
  const { t } = useTranslation('workshop')
  if (media.length === 0) return null
  return (
    <ul className='text-xs text-muted-foreground list-disc pl-4 space-y-1'>
      {media.map((item) => (
        <li key={item.id}>
          {item.read_url ? (
            <a href={item.read_url} target='_blank' rel='noreferrer' className='text-info underline'>
              {t('mechanicFinding.openMedia', { mimeType: item.mime_type })}
            </a>
          ) : (
            item.mime_type
          )}
          {item.caption ? ` — ${item.caption}` : ''}
        </li>
      ))}
    </ul>
  )
}

/** Proposed lines of one finding and the one-click adoption into its task. */
function FindingLinesBlock({ finding, adoptable, adopt, access }: FindingLinesBlockProps) {
  const { t } = useTranslation('workshop')
  const lines = parseFindingLines(finding.proposed_line_items)
  if (lines.length === 0) return null
  const open = adoptable ? adopt.isOpen(adoptable) : false
  const reasonId = `finding-adopt-reason-${finding.proposal_id}`
  const reason = adoptable && !open ? t('mechanicFinding.lines.alreadyAdopted') : null
  const record = { proposalId: finding.proposal_id, adoptable: open }
  return (
    <div className='space-y-2'>
      <MechanicFindingLines lines={lines} testId={`mechanic-finding-lines-${finding.proposal_id}`} />
      {adoptable && (
        <div className='space-y-1'>
          <RegistryActionButton
            action={adopt.action}
            record={record}
            runContext={adopt.runContext}
            access={access}
            loading={adopt.isPending}
            variant='default'
            className='min-h-11'
            aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
            data-testid={`finding-adopt-${finding.proposal_id}`}
          />
          <DisabledReason id={reasonId} reason={reason} />
        </div>
      )}
    </div>
  )
}
