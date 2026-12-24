import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAgentPolicyRules, useSetAgentPolicyRule } from '@/api/agent-policy'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { InfoHint } from '@/components/ui/info-hint'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { resolveActionLabel } from '@/pages/agent/agent-action-label'
import { agentRuleChoice, groupAgentRules, type AgentRuleRow } from './agent-rules-model'
import { SettingsLoadFailedState, SettingsTabLoadingState, SettingsTabPanel } from './settings-tab-shared'

/** The action names live in the `agent` namespace, which the settings route does not load. */
function useAgentNamespace() {
  const [ready, setReady] = React.useState(() => i18n.hasResourceBundle(i18n.language, 'agent'))
  React.useEffect(() => {
    if (ready) return
    void ensureNamespaceLoaded('agent').then(() => setReady(true))
  }, [ready])
  return ready
}

/** The choice in force decides what the assistant may do, so it stands out more than the default toggle. */
const CHOICE_CLASS =
  'min-h-11 data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary data-[state=on]:hover:text-primary-foreground'

function AdjustableRuleRow({ row, canUpdate }: { row: AgentRuleRow; canUpdate: boolean }) {
  const { t } = useTranslation('settings')
  const setRule = useSetAgentPolicyRule()
  const choice = agentRuleChoice(row.rule)

  const change = (next: string) => {
    // A second tap on the active choice reports an empty value.
    if (!next) return
    setRule.mutate(
      { rule: row.rule, enabled: next === 'propose' },
      {
        onSuccess: () => toast.success(t('assistant.saved')),
        onError: (error: unknown) => toast.error(getErrorMessage(error, t('assistant.saveFailed'))),
      },
    )
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3" data-testid={`agent-rule-${row.rule.action_type}`}>
      <div className="min-w-0">
        <p className="text-sm font-medium">{row.label}</p>
        {choice === 'auto' ? <p className="text-xs text-muted-foreground">{t('assistant.auto')}</p> : null}
      </div>
      <ToggleGroup
        type="single"
        variant="outline"
        value={choice === 'auto' ? '' : choice}
        onValueChange={change}
        disabled={!canUpdate || setRule.isPending}
        aria-label={row.label}
      >
        <ToggleGroupItem value="off" className={CHOICE_CLASS}>{t('assistant.off')}</ToggleGroupItem>
        <ToggleGroupItem value="propose" className={CHOICE_CLASS}>{t('assistant.propose')}</ToggleGroupItem>
      </ToggleGroup>
    </li>
  )
}

function ManualOnlyList({ rows }: { rows: AgentRuleRow[] }) {
  const { t } = useTranslation('settings')
  if (rows.length === 0) return null
  return (
    <section className="space-y-1" data-testid="agent-rules-manual">
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-semibold">{t('assistant.manualTitle')}</h3>
        <InfoHint label={t('assistant.manualHintLabel')}>{t('assistant.manualHint')}</InfoHint>
      </div>
      <p className="text-sm text-muted-foreground">{t('assistant.manualLine')}</p>
      <ul className="divide-y">
        {rows.map((row) => (
          <li key={row.rule.action_type} className="flex items-center justify-between gap-4 py-3" data-testid={`agent-rule-${row.rule.action_type}`}>
            <p className="min-w-0 text-sm font-medium">{row.label}</p>
            <Badge variant="secondary" className="shrink-0">{t('assistant.manualTitle')}</Badge>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** "Was darf der Assistent?": one row per agent action, off or propose only (AUT-2804). */
export function AgentRulesSettingsTab() {
  const { t } = useTranslation('settings')
  const { t: tAgent } = useTranslation('agent')
  const agentReady = useAgentNamespace()
  const access = useAccess()
  const rules = useAgentPolicyRules()

  if (rules.isError) {
    return <SettingsLoadFailedState message={t('assistant.loadFailed')} onRetry={() => void rules.refetch()} />
  }
  if (!rules.data || !agentReady) return <SettingsTabLoadingState />

  const { adjustable, manualOnly } = groupAgentRules(
    rules.data.data,
    (actionType) => resolveActionLabel(tAgent, actionType),
    i18n.language,
  )

  return (
    <SettingsTabPanel>
      <div className="flex items-center gap-1.5">
        <p className="text-sm text-muted-foreground">{t('assistant.intro')}</p>
        <InfoHint label={t('assistant.introHintLabel')}>{t('assistant.introHint')}</InfoHint>
      </div>
      {adjustable.length === 0 ? (
        <Empty>
          <EmptyDescription>{t('assistant.empty')}</EmptyDescription>
        </Empty>
      ) : (
        <ul className="divide-y">
          {adjustable.map((row) => (
            <AdjustableRuleRow key={row.rule.action_type} row={row} canUpdate={can(access, 'agent.policy.update')} />
          ))}
        </ul>
      )}
      <ManualOnlyList rows={manualOnly} />
    </SettingsTabPanel>
  )
}
