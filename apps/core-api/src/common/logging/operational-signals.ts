/**
 * AUT-4264: log lines that Cloud Monitoring alerts on. The patterns live in
 * `infra/monitoring_operations_alerts.tf`; `operational-signals.spec.ts` keeps both sides matching.
 * Ids and codes only, never a recipient or message text.
 */
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * A write the client saw fail with a 5xx. The exception filter calls this with the status it sends; the
 * request log cannot be used, because it records 500 for errors the filter later answers with a 4xx.
 */
export function failedSaveSignal(failure: {
  method: string;
  statusCode: number;
  requestId: string;
  tenantId?: string;
}): string | undefined {
  if (failure.statusCode < 500 || !WRITE_METHODS.has(failure.method)) {
    return undefined;
  }
  return JSON.stringify({ type: 'save_failed', ...failure });
}

export function mailFailureSignal(failure: {
  source: 'notification_outbox' | 'e_invoice';
  id: string;
  tenantId: string;
  code: string;
}): string {
  return JSON.stringify({ type: 'mail_delivery_failed', ...failure });
}
