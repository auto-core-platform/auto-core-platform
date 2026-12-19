import { useTranslation } from 'react-i18next'
import type { AgentProposal } from '@/api/agent-proposals'
import type { ProposalSubject, SubjectChange } from '../agent-proposal-subject'
import { RecordLink, resolveRecordPath } from './ApprovalsTab.recordLink'

const rowClassName = 'flex flex-wrap items-baseline gap-x-2 gap-y-0.5'
const labelClassName = 'text-xs text-muted-foreground'

function ChangeRow({ change, testId }: { change: SubjectChange; testId: string }) {
  const { t } = useTranslation('agent')
  return (
    <div className={rowClassName} data-testid={testId}>
      <span className={labelClassName}>{change.label}:{' '}</span>
      <span className="font-medium text-foreground">
        {change.before !== null ? (
          <>
            <span className="text-muted-foreground">{change.before}</span>
            <span aria-label={t('approvals.subject.becomes')}> → </span>
          </>
        ) : null}
        {change.after}
      </span>
      {change.warning ? <span className="text-xs text-warning">{change.warning}</span> : null}
    </div>
  )
}

/** The subject of a proposal on its card: who or what, old → new values, facts and the agent's reason. */
export function ProposalSubjectSummary({
  proposal,
  subject,
}: {
  proposal: AgentProposal
  subject: ProposalSubject | null
}) {
  const { t } = useTranslation('agent')
  if (!subject) return null
  return (
    <div className="space-y-1 text-sm" data-testid={`subject-${proposal.id}`}>
      {subject.links.map((link) => {
        const href = resolveRecordPath(link.entity, link.id)
        return (
          <div className={rowClassName} key={link.key} data-testid={`subject-${link.key}-${proposal.id}`}>
            <span className={labelClassName}>{link.label}:{' '}</span>
            <strong className="text-foreground">
              {href ? (
                <RecordLink to={href} testId={`subject-link-${link.key}-${proposal.id}`}>
                  {link.value}
                </RecordLink>
              ) : (
                link.value
              )}
            </strong>
          </div>
        )
      })}
      {subject.facts.map((fact) => (
        <div className={rowClassName} key={fact.key} data-testid={`subject-fact-${fact.key}-${proposal.id}`}>
          <span className={labelClassName}>{fact.label}:{' '}</span>
          <span className="break-words font-medium text-foreground">{fact.value}</span>
        </div>
      ))}
      {subject.changes.map((change) => (
        <ChangeRow
          key={change.field}
          change={change}
          testId={`subject-change-${change.field}-${proposal.id}`}
        />
      ))}
      {subject.reason ? (
        <div className={rowClassName} data-testid={`subject-reason-${proposal.id}`}>
          <span className={labelClassName}>{t('approvals.subject.reason')}:{' '}</span>
          <span className="break-words text-foreground">{subject.reason}</span>
        </div>
      ) : null}
    </div>
  )
}
