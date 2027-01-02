import { describe, expect, it } from 'vitest';
import {
  signDocumentBrandingExtractionTask,
  verifyDocumentBrandingExtractionTask,
} from '../../document-branding/document-branding-extraction-task.js';
import {
  signDocumentBrandingUploadTask,
  verifyDocumentBrandingUploadTask,
} from '../../document-branding/document-branding-upload-task.js';
import {
  signDomainEventConsumerTaskPayload,
  verifyDomainEventConsumerTaskPayload,
} from '../../domain-event-consumer/domain-event-consumer-task.payload.js';
import {
  signImportPurgeTaskPayload,
  verifyImportPurgeTaskPayload,
} from '../../import/import-purge-task.payload.js';
import {
  signImportTaskPayload,
  verifyImportTaskPayload,
} from '../../import/import-task.payload.js';
import {
  signNotificationTaskPayload,
  verifyNotificationTaskPayload,
} from '../../notifications/notification-task.payload.js';
import {
  signSignatureDispatchTask,
  verifySignatureDispatchTask,
} from '../../signature/signature-dispatch-task.js';
import {
  signPdfTaskPayload,
  verifyPdfTaskPayload,
} from '../pdf/pdf-task-payload.js';
import {
  isValidTaskHmacWindow,
  issueTaskHmacWindow,
  taskDispatchMs,
} from './task-hmac-window.js';

const SECRET = 'task-window-secret';
const NOW = Date.UTC(2026, 11, 31, 12);
const NOW_SEC = NOW / 1000;
const HOUR_MS = 3_600_000;

describe('task window (S17)', () => {
  it.each([
    ['at the start', NOW_SEC, NOW_SEC + 3600, true],
    [
      'at the end of the tolerance after expiry',
      NOW_SEC - 3660,
      NOW_SEC - 60,
      true,
    ],
    ['one second past that tolerance', NOW_SEC - 3661, NOW_SEC - 61, false],
    [
      'at the end of the tolerance before the start',
      NOW_SEC + 60,
      NOW_SEC + 3660,
      true,
    ],
    ['one second before that tolerance', NOW_SEC + 61, NOW_SEC + 3661, false],
    ['with the end before the start', NOW_SEC, NOW_SEC - 1, false],
    ['with an empty window', NOW_SEC, NOW_SEC, false],
    ['with a fraction', NOW_SEC + 0.5, NOW_SEC + 3600, false],
    ['with text', String(NOW_SEC), String(NOW_SEC + 3600), false],
    ['without a window', undefined, undefined, false],
  ])('%s', (_case, iat, exp, valid) => {
    expect(isValidTaskHmacWindow(iat, exp, NOW)).toBe(valid);
  });

  it('starts at the planned start of a delayed task, so its last retry keeps the full lifetime', () => {
    const window = issueTaskHmacWindow(taskDispatchMs(3600, NOW));

    expect(
      isValidTaskHmacWindow(window.iat, window.exp, NOW + 2 * HOUR_MS),
    ).toBe(true);
    expect(taskDispatchMs(undefined, NOW)).toBe(NOW);
  });
});

type Signed = { iat: number; exp: number; signature: string };
type Kind = [
  name: string,
  sign: (nowMs: number) => Signed,
  verify: (payload: Signed, nowMs: number) => unknown,
];

/** Binds the claims and the secret, so every payload kind runs through the same cases. */
function kind<Claims, Payload extends Signed>(
  name: string,
  claims: Claims,
  sign: (claims: Claims, secret: string, nowMs: number) => Payload,
  verify: (payload: Payload, secret: string, nowMs: number) => unknown,
): Kind {
  return [
    name,
    (nowMs) => sign(claims, SECRET, nowMs),
    (payload, nowMs) => verify(payload as Payload, SECRET, nowMs),
  ];
}

const KINDS: Kind[] = [
  kind(
    'PDF',
    { kind: 'invoice' as const, resourceId: 'r-1', tenantId: 't-1' },
    signPdfTaskPayload,
    verifyPdfTaskPayload,
  ),
  kind(
    'notification',
    { outboxId: 'o-1', tenantId: 't-1' },
    signNotificationTaskPayload,
    verifyNotificationTaskPayload,
  ),
  kind(
    'domain event consumer',
    { tenantId: 't-1', consumerKey: 'c-1' },
    signDomainEventConsumerTaskPayload,
    verifyDomainEventConsumerTaskPayload,
  ),
  kind(
    'import',
    { tenantId: 't-1', jobId: 'j-1', phase: 'apply' as const },
    signImportTaskPayload,
    verifyImportTaskPayload,
  ),
  kind(
    'import purge',
    { runId: 'run-1', sequence: 0 },
    signImportPurgeTaskPayload,
    verifyImportPurgeTaskPayload,
  ),
  kind(
    'signature dispatch',
    { signatureRequestId: 's-1', tenantId: 't-1' },
    signSignatureDispatchTask,
    verifySignatureDispatchTask,
  ),
  kind(
    'branding upload',
    { assetId: 'a-1', tenantId: 't-1' },
    signDocumentBrandingUploadTask,
    verifyDocumentBrandingUploadTask,
  ),
  kind(
    'branding extraction',
    {
      extractionId: 'e-1',
      legalEntityId: 'le-1',
      tenantId: 't-1',
      expectedAttemptCount: 0,
    },
    signDocumentBrandingExtractionTask,
    verifyDocumentBrandingExtractionTask,
  ),
];

describe.each(KINDS)('%s task payload (S17)', (_name, sign, verify) => {
  const payload = sign(NOW);
  const check = (candidate: Signed, nowMs = NOW) => verify(candidate, nowMs);

  it('is accepted within its window', () => {
    expect(() => check(payload)).not.toThrow();
    expect(() => check(payload, NOW + HOUR_MS)).not.toThrow();
  });

  it('is refused once expired and long before its start', () => {
    expect(() => check(payload, NOW + HOUR_MS + 61_000)).toThrow();
    expect(() => check(payload, NOW - 61_000)).toThrow();
  });

  it.each(['iat', 'exp'] as const)(
    'is refused when %s was changed inside a valid window',
    (field) => {
      const changed = { ...payload, [field]: payload[field] + 1 };

      expect(isValidTaskHmacWindow(changed.iat, changed.exp, NOW)).toBe(true);
      expect(() => check(changed)).toThrow();
    },
  );

  it('is refused with the signature of other content', () => {
    expect(() => check({ ...payload, signature: '0'.repeat(64) })).toThrow(
      /signature/i,
    );
  });
});
