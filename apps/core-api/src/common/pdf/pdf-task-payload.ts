import { UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import {
  isValidTaskHmacWindow,
  issueTaskHmacWindow,
  type TaskHmacWindow,
} from '../services/task-hmac-window.js';

export const PDF_TASK_KINDS = [
  'invoice',
  'workshop-order',
  'workshop-estimate',
  'credit-note',
  'vehicle-sale-kaufvertrag',
  'warranty-claim',
  'tyre-receipt',
  'e-invoice-hybrid',
  'dunning-notice',
] as const;
export type PdfTaskKind = (typeof PDF_TASK_KINDS)[number];
export const PDF_TASK_KIND_KEY = 'pdfTaskKind';

export type PdfTaskClaims = {
  kind: PdfTaskKind;
  resourceId: string;
  tenantId: string;
};

export type SignedPdfTaskPayload = PdfTaskClaims &
  TaskHmacWindow & {
    signature: string;
  };

function isPdfTaskKind(value: string): value is PdfTaskKind {
  return (PDF_TASK_KINDS as readonly string[]).includes(value);
}

function canonicalString(claims: PdfTaskClaims & TaskHmacWindow): string {
  return `${claims.kind}:${claims.resourceId}:${claims.tenantId}:${claims.iat}:${claims.exp}`;
}

function hmacSignature(
  claims: PdfTaskClaims & TaskHmacWindow,
  secret: string,
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(canonicalString(claims))
    .digest('hex');
}

function signaturesMatch(expectedHex: string, providedHex: string): boolean {
  const expected = Buffer.from(expectedHex, 'hex');
  const provided = Buffer.from(providedHex, 'hex');
  if (expected.length === 0 || expected.length !== provided.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, provided);
}

export function signPdfTaskPayload(
  claims: PdfTaskClaims,
  secret: string,
  nowMs: number = Date.now(),
): SignedPdfTaskPayload {
  const window = issueTaskHmacWindow(nowMs);
  const full = { ...claims, ...window };
  return {
    ...full,
    signature: hmacSignature(full, secret),
  };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function hasValidTaskClaims(
  record: Record<string, unknown>,
): record is PdfTaskClaims & TaskHmacWindow & { signature: string } {
  if (typeof record.kind !== 'string' || !isPdfTaskKind(record.kind)) {
    return false;
  }
  return (
    isNonEmptyString(record.resourceId) &&
    isNonEmptyString(record.tenantId) &&
    isNonEmptyString(record.signature) &&
    typeof record.iat === 'number' &&
    typeof record.exp === 'number'
  );
}

export function verifyPdfTaskPayload(
  payload: unknown,
  secret: string,
  nowMs: number = Date.now(),
): PdfTaskClaims {
  if (!payload || typeof payload !== 'object') {
    throw new UnauthorizedException('Invalid PDF task payload');
  }

  const record = payload as Record<string, unknown>;
  if (!hasValidTaskClaims(record)) {
    throw new UnauthorizedException('Invalid PDF task payload');
  }

  if (!isValidTaskHmacWindow(record.iat, record.exp, nowMs)) {
    throw new UnauthorizedException('Expired PDF task payload');
  }

  const claims: PdfTaskClaims = {
    kind: record.kind,
    resourceId: record.resourceId,
    tenantId: record.tenantId,
  };
  const expected = hmacSignature(
    { ...claims, iat: record.iat, exp: record.exp },
    secret,
  );
  if (!signaturesMatch(expected, record.signature)) {
    throw new UnauthorizedException('Invalid PDF task payload signature');
  }

  return claims;
}
