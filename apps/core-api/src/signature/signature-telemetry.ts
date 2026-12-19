import { Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';

/** Per-connection metrics of the signature core (ADR-0049 §5.5). */
export type SignatureMetricName =
  | 'sync_duration'
  | 'pending_backlog'
  | 'signed_applied'
  | 'late_signatures'
  | 'integrity_alerts'
  | 'dispatch_failures';

export type SignatureAlertKind =
  'INTEGRITY_ALERT' | 'PROVIDER_REJECTED' | 'CONNECTION_PAUSED';

/**
 * Metrics and Sentry alerts for the signature core. Both carry only the connection id (a UUID), a metric name or alert
 * kind, a number and a stable code: no names, emails, folder ids, URLs or provider messages (ADR-0049 §5.5).
 * Metrics are one structured log line each (`autosign_metric`), which the log-based metrics of ADR-0015 count.
 */
@Injectable()
export class SignatureTelemetry {
  private readonly logger = new Logger(SignatureTelemetry.name);

  metric(
    name: SignatureMetricName,
    connectionId: string,
    value: number,
    code?: string,
  ): void {
    this.logger.log(
      `autosign_metric ${JSON.stringify({ metric: name, connection_id: connectionId, value, ...(code ? { code } : {}) })}`,
    );
  }

  alert(kind: SignatureAlertKind, connectionId: string, code?: string): void {
    const message = `autosign alert: ${kind}${code ? ` ${code}` : ''}`;
    this.logger.error(message);
    Sentry.captureMessage(message, {
      level: 'error',
      tags: {
        integration: 'autosign',
        alert: kind,
        connection_id: connectionId,
        ...(code ? { code } : {}),
      },
      fingerprint: ['autosign', kind, connectionId, code ?? ''],
    });
  }
}
