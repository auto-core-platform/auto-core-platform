import { UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  isValidTaskHmacWindow,
  issueTaskHmacWindow,
  type TaskHmacWindow,
} from '../common/services/task-hmac-window.js';

export type DocumentBrandingUploadTaskClaims = {
  assetId: string;
  tenantId: string;
};

export type SignedDocumentBrandingUploadTask =
  DocumentBrandingUploadTaskClaims & TaskHmacWindow & { signature: string };

function canonicalClaims(
  claims: DocumentBrandingUploadTaskClaims & TaskHmacWindow,
) {
  return `document-branding-asset-validation:${claims.assetId}:${claims.tenantId}:${claims.iat}:${claims.exp}`;
}

export function signDocumentBrandingUploadTask(
  claims: DocumentBrandingUploadTaskClaims,
  secret: string,
  nowMs: number = Date.now(),
): SignedDocumentBrandingUploadTask {
  const full = { ...claims, ...issueTaskHmacWindow(nowMs) };
  return {
    ...full,
    signature: createHmac('sha256', secret)
      .update(canonicalClaims(full))
      .digest('hex'),
  };
}

export function verifyDocumentBrandingUploadTask(
  payload: unknown,
  secret: string,
  nowMs: number = Date.now(),
): DocumentBrandingUploadTaskClaims {
  if (!payload || typeof payload !== 'object') {
    throw new UnauthorizedException('Invalid document branding task payload');
  }
  const record = payload as Record<string, unknown>;
  if (
    typeof record.assetId !== 'string' ||
    !record.assetId ||
    typeof record.tenantId !== 'string' ||
    !record.tenantId ||
    typeof record.signature !== 'string' ||
    !isValidTaskHmacWindow(record.iat, record.exp, nowMs)
  ) {
    throw new UnauthorizedException('Invalid document branding task payload');
  }

  const claims = { assetId: record.assetId, tenantId: record.tenantId };
  const expected = Buffer.from(
    createHmac('sha256', secret)
      .update(
        canonicalClaims({
          ...claims,
          iat: record.iat as number,
          exp: record.exp as number,
        }),
      )
      .digest('hex'),
    'hex',
  );
  const provided = Buffer.from(record.signature, 'hex');
  if (
    expected.length !== provided.length ||
    !timingSafeEqual(expected, provided)
  ) {
    throw new UnauthorizedException('Invalid document branding task signature');
  }
  return claims;
}
