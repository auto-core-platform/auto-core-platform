/**
 * AUT-4264: log lines that Cloud Monitoring alerts on. The patterns live in
 * `infra/monitoring_operations_alerts.tf`; `operational-signals.spec.ts` keeps both sides matching.
 * Ids and codes only, never a recipient or message text.
 */
export function mailFailureSignal(failure: {
  source: 'notification_outbox' | 'e_invoice';
  id: string;
  tenantId: string;
  code: string;
}): string {
  return JSON.stringify({ type: 'mail_delivery_failed', ...failure });
}
