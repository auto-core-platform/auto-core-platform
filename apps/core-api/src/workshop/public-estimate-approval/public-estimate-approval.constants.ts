import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import type { Request } from 'express';

/** Named throttler for the public route (per IP). Its limits per route are set with @Throttle. */
export const ESTIMATE_APPROVAL_IP_THROTTLER = 'estimate-approval-ip';

/**
 * A raw token is 32 random bytes in base64url, so it is 43 characters from this alphabet. Anything else is
 * answered as not found without a database read.
 */
export const ESTIMATE_APPROVAL_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

// Express reads a backslash in a request target as a path separator, so a target can spell the route with either
// separator, in any letter case. Every request the approval controller answers has this segment in its path, before
// any `?` or `#`, because the route needs it there.
const APPROVAL_ROUTE_SEGMENT = /[\\/]estimate-approvals[\\/]/i;

/**
 * Whether a request may be the approval route. It decides whether the per-IP throttler applies, whether the approval
 * headers are set, and whether tracing skips the request. The test is a superset of the route, so each of those
 * decisions fails safe for every spelling of the target that the router accepts.
 */
export function isPublicEstimateApprovalRequest(
  request: Pick<Request, 'originalUrl' | 'url'>,
): boolean {
  const target = request.originalUrl ?? request.url ?? '';
  return APPROVAL_ROUTE_SEGMENT.test(target.split(/[?#]/, 1)[0]);
}

export const ESTIMATE_APPROVAL_THROTTLER_OPTIONS: ThrottlerOptions = {
  name: ESTIMATE_APPROVAL_IP_THROTTLER,
  limit: 120,
  ttl: 60_000,
  skipIf: (context: ExecutionContext): boolean =>
    !isPublicEstimateApprovalRequest(
      context.switchToHttp().getRequest<Request>(),
    ),
};

/** Per-token limits, applied per process (see the limiter). Windows are ten minutes. */
export const ESTIMATE_APPROVAL_TOKEN_READ_LIMIT = 60;
export const ESTIMATE_APPROVAL_TOKEN_DECISION_LIMIT = 10;
export const ESTIMATE_APPROVAL_TOKEN_QUESTION_LIMIT = 5;
export const ESTIMATE_APPROVAL_TOKEN_WINDOW_MS = 10 * 60_000;

/** Generic answers: the page never says whether a link was unknown, expired or used. German, Sie-form. */
export const ESTIMATE_APPROVAL_ERRORS = {
  notFound: {
    code: 'ESTIMATE_APPROVAL_NOT_FOUND',
    message: 'Dieser Link ist nicht gültig.',
  },
  unavailable: {
    code: 'ESTIMATE_APPROVAL_UNAVAILABLE',
    message: 'Dieser Link ist abgelaufen oder wurde bereits verwendet.',
  },
  expired: {
    code: 'ESTIMATE_APPROVAL_EXPIRED',
    message: 'Dieser Kostenvoranschlag ist abgelaufen.',
  },
  superseded: {
    code: 'ESTIMATE_APPROVAL_SUPERSEDED',
    message:
      'Dieser Kostenvoranschlag wurde durch eine neue Version ersetzt. Bitte verwenden Sie den Link in der neuen E-Mail.',
  },
  remoteOnly: {
    code: 'ESTIMATE_ORDER_REMOTE_ONLY',
    message:
      'Online kann dieser Auftrag nicht erteilt werden. Bitte rufen Sie uns an oder bringen Sie das Fahrzeug.',
  },
  withdrawalTextChanged: {
    code: 'ESTIMATE_WITHDRAWAL_TEXT_CHANGED',
    message:
      'Die Informationen zum Rücktrittsrecht haben sich geändert. Bitte lesen Sie die Seite neu und bestätigen Sie erneut.',
  },
  withdrawalPeriodEnded: {
    code: 'ESTIMATE_WITHDRAWAL_PERIOD_ENDED',
    message:
      'Die Frist für den Widerruf ist abgelaufen. Bitte rufen Sie die Werkstatt an.',
  },
  withdrawalNotAvailable: {
    code: 'ESTIMATE_WITHDRAWAL_NOT_AVAILABLE',
    message: 'Zu diesem Link gibt es keinen Auftrag zum Widerrufen.',
  },
  notDecidable: {
    code: 'ESTIMATE_NOT_DECIDABLE',
    message:
      'Dieser Kostenvoranschlag kann nicht mehr beauftragt oder abgelehnt werden.',
  },
  orderClosed: {
    code: 'ESTIMATE_ORDER_CLOSED',
    message:
      'Dieser Kostenvoranschlag ist nicht mehr gültig. Bitte wenden Sie sich an die Werkstatt.',
  },
  incomplete: {
    code: 'ESTIMATE_APPROVAL_CONFIRMATION_INCOMPLETE',
    message:
      'Bitte bestätigen Sie die Hinweise und die Erklärung und geben Sie Ihren vollständigen Namen an.',
  },
  rateLimited: {
    code: 'ESTIMATE_APPROVAL_RATE_LIMITED',
    message: 'Zu viele Anfragen. Bitte versuchen Sie es später erneut.',
  },
  questionLimit: {
    code: 'ESTIMATE_QUESTION_LIMIT_REACHED',
    message:
      'Zu diesem Kostenvoranschlag wurden schon viele Fragen gestellt. Bitte rufen Sie die Werkstatt an.',
  },
  questionEmpty: {
    code: 'ESTIMATE_QUESTION_EMPTY',
    message: 'Bitte schreiben Sie Ihre Frage.',
  },
} as const;
