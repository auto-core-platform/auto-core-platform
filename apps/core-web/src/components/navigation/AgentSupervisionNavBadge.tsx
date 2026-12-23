import { useTranslation } from 'react-i18next'
import { useAgentSupervisionSummary } from '@/api/agent-supervision-triage'
import { Badge } from '@/components/ui/badge'

/** Open supervision entries of the active site next to the menu entry (AUT-2803). Red when one expires today, hidden at zero. */
export function AgentSupervisionNavBadge() {
  const { t } = useTranslation('nav')
  const { data } = useAgentSupervisionSummary()
  const count = data?.count ?? 0
  if (count === 0) return null
  const expiring = (data?.expires_today_count ?? 0) > 0
  return (
    <Badge
      variant={expiring ? 'destructive' : 'secondary'}
      className="ml-auto shrink-0 px-1.5 py-0 text-xs"
      aria-label={t(expiring ? 'aria.agentSupervisionOpenExpiring' : 'aria.agentSupervisionOpen', { count })}
      data-testid="agent-supervision-open-count"
      data-expiring={expiring ? 'true' : 'false'}
    >
      {count}
    </Badge>
  )
}
