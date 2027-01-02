import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { useAgentActionTraceDetail } from '@/api/agent-actions'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/status/StatusBadge'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { formatDateTime } from '@/lib/format'
import {
  resolveActivityAgentName,
  resolveDecidedByLabel,
  resolveUserId,
} from '../agent-labels'
import { resolveActionLabel } from '../agent-action-label'

interface TraceAuditDetailDialogProps {
  traceId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function TraceAuditDetailDialog({
  traceId,
  open,
  onOpenChange,
}: TraceAuditDetailDialogProps) {
  const { data, isLoading, error } = useAgentActionTraceDetail(traceId ?? '')
  const { t } = useTranslation('agent')
  const { t: tSettings } = useInspectionTranslation('settings')

  useEffect(() => {
    void ensureNamespaceLoaded('agent')
    void ensureNamespaceLoaded('settings')
  }, [])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent fullScreenOnPhone className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('traceDialog.title')}</DialogTitle>
          <DialogDescription>{t('traceDialog.description')}</DialogDescription>
        </DialogHeader>

        {isLoading && (
          <div className="py-8 text-center text-sm text-muted-foreground">
            {t('common.loading')}
          </div>
        )}

        {error && (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
            {t('common.error')}
          </div>
        )}

        {data && (
          <div className="space-y-6 py-2">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">
                {t('traceDialog.actionHistory')} ({data.logs?.length ?? 0})
              </h3>
              <div className="space-y-2">
                {data.logs?.map((act) => {
                  const agentName = resolveActivityAgentName(act.agentId)
                  // A submitted proposal names its requester only when we know who that is.
                  const onBehalfOfId =
                    act.status === 'PROPOSED' && !act.onBehalfOfUserName && !act.onBehalfOfUserEmail
                      ? null
                      : resolveUserId(act.onBehalfOfUserId)

                  return (
                    <div
                      key={act.id}
                      className="rounded-lg border border-border bg-muted/50 p-3 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <span className="font-semibold text-foreground">{resolveActionLabel(t, act.actionType)}</span>
                        <div className="flex items-center gap-1.5">
                          <StatusBadge status={act.tier} />
                          <StatusBadge status={act.status} />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
                        <span>
                          {t('traceDialog.agentLabel')}:{' '}
                          <strong className="text-foreground">{agentName}</strong>
                        </span>
                        {onBehalfOfId && (
                          <span>
                            {t('traceDialog.onBehalfOf')}:{' '}
                            <strong className="text-foreground">
                              {resolveDecidedByLabel(
                                { name: act.onBehalfOfUserName, email: act.onBehalfOfUserEmail },
                                t('common.unknownUser'),
                              )}
                            </strong>
                          </span>
                        )}
                        <span>
                          {t('traceDialog.time')}: {formatDateTime(act.createdAt)}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">
                {t('traceDialog.correlatedAudit')} ({data.auditEntries?.length ?? 0})
              </h3>
              {(!data.auditEntries || data.auditEntries.length === 0) ? (
                <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  {t('traceDialog.noAudit')}
                </div>
              ) : (
                <div className="space-y-2">
                  {data.auditEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-border bg-card p-3 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <span className="min-w-0 break-words font-medium text-foreground">
                          {tSettings(`auditLogs.entityTypes.${entry.entityType}`, {
                            defaultValue: t('traceDialog.record'),
                          })}
                          {entry.entityLabel ? `: ${entry.entityLabel}` : null}
                        </span>
                        <StatusBadge status={entry.action} />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
                        <span className="min-w-0 break-all">
                          {t('traceDialog.user')}:{' '}
                          {entry.actorName ??
                            t(entry.actorUserId ? 'common.unknownUser' : 'traceDialog.systemActor')}
                        </span>
                        <span>{formatDateTime(entry.occurredAt)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('traceDialog.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
