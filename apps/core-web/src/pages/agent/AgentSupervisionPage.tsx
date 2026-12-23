import { useEffect, useState } from 'react'
import { useVisibleSupervisionTab } from './use-supervision-tab'
import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import { AgentRulesLink } from './components/AgentRulesLink'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageLoader } from '@/components/ui/PageLoader'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'
import { cn } from '@/lib/utils'
import { ApprovalsTab } from './components/ApprovalsTab'
import { ActivityTab } from './components/ActivityTab'
import { DecisionShadowTab } from './components/DecisionShadowTab'
import { TraceAuditDetailDialog } from './components/TraceAuditDetailDialog'

// Each label stays whole. On a phone the row wraps instead of squeezing a tab until the text hits the border.
const TAB_TRIGGER_CLASS = 'max-sm:min-h-11 max-sm:shrink-0'

export default function AgentSupervisionPage() {
  const { t } = useTranslation('agent')
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null)
  const { tab: currentTab, setTab: setCurrentTab, showActivity, showDecisionShadow } = useVisibleSupervisionTab()
  const [agentLocaleReady, setAgentLocaleReady] = useState(() =>
    i18n.hasResourceBundle(i18n.language, 'agent'),
  )

  useEffect(() => {
    if (agentLocaleReady) return
    void ensureNamespaceLoaded('agent').then(() => setAgentLocaleReady(true))
  }, [agentLocaleReady])

  if (!agentLocaleReady) {
    return <PageLoader />
  }

  return (
    <div className={cn('space-y-6', PHONE_TOUCH_CONTROLS)} data-testid="agent-supervision-page">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-8">
        <div className="flex items-center gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {t('header.title')}
            </h1>
            <div className="flex items-center gap-1.5">
              <InfoHint label={t('banner.infoAria')} data-testid="agent-safety-info">
                  {t('banner.description')}
                </InfoHint>
            </div>
          </div>
        </div>
        <AgentRulesLink />
      </div>

      <Tabs
        value={currentTab}
        onValueChange={setCurrentTab}
        className="space-y-6"
      >
        <TabsList className="flex h-auto w-full max-w-lg flex-wrap justify-start gap-1 sm:h-9 sm:flex-nowrap pointer-coarse:sm:h-auto">
          <TabsTrigger value="approvals" data-testid="tab-approvals" className={TAB_TRIGGER_CLASS}>
            {t('tabs.approvals')}
          </TabsTrigger>
          {showActivity ? (
            <TabsTrigger value="activity" data-testid="tab-activity" className={TAB_TRIGGER_CLASS}>
              {t('tabs.activity')}
            </TabsTrigger>
          ) : null}
          {showDecisionShadow ? (
            <TabsTrigger value="decision-shadow" data-testid="tab-decision-shadow" className={TAB_TRIGGER_CLASS}>
              {t('tabs.decisionShadow')}
            </TabsTrigger>
          ) : null}
        </TabsList>

        <TabsContent value="approvals" className="mt-0 space-y-6 focus-visible:outline-none">
          <ApprovalsTab onSelectTraceId={(traceId) => setSelectedTraceId(traceId)} />
        </TabsContent>

        {showActivity ? (
          <TabsContent value="activity" className="mt-0 space-y-6 focus-visible:outline-none">
            <ActivityTab onSelectTraceId={(traceId) => setSelectedTraceId(traceId)} />
          </TabsContent>
        ) : null}

        {showDecisionShadow ? (
          <TabsContent value="decision-shadow" className="mt-0 space-y-6 focus-visible:outline-none">
            <DecisionShadowTab />
          </TabsContent>
        ) : null}
      </Tabs>

      <TraceAuditDetailDialog
        traceId={selectedTraceId}
        open={Boolean(selectedTraceId)}
        onOpenChange={(open) => !open && setSelectedTraceId(null)}
      />
    </div>
  )
}
