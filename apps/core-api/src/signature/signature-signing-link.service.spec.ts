import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  encryptSecretEnvelope,
  secretEnvelopeContext,
} from '../common/crypto/secret-envelope.js';
import { SIGNING_URL_SECRET_CONTEXT } from './signature-connection-credentials.js';
import { SignatureSigningLinkService } from './signature-signing-link.service.js';

const KEK = Buffer.alloc(32, 7);
const URL = 'https://sign.example/s/one-time';

function envelope(): string {
  return encryptSecretEnvelope(
    URL,
    secretEnvelopeContext(SIGNING_URL_SECRET_CONTEXT, 't1', 'r1'),
    KEK,
  );
}

function setup(row: Record<string, unknown> | null) {
  const audit = {
    recordTenantMutation: vi.fn().mockResolvedValue(undefined),
  };
  const prisma = {
    signatureRequest: { findFirst: vi.fn().mockResolvedValue(row) },
  };
  const service = new SignatureSigningLinkService(
    prisma as never,
    { requireKek: () => KEK } as never,
    audit as never,
  );
  return { service, audit };
}

describe('SignatureSigningLinkService.reveal (AUT-2735)', () => {
  it('WHEN the request is open THEN the url is returned and the audit row never holds it', async () => {
    const { service, audit } = setup({
      id: 'r1',
      tenant_id: 't1',
      status: 'SENT',
      signing_url_envelope: envelope(),
    });
    await expect(service.reveal('r1', 't1', () => undefined)).resolves.toBe(
      URL,
    );
    expect(JSON.stringify(audit.recordTenantMutation.mock.calls)).not.toContain(
      'sign.example',
    );
  });

  it('WHEN the request is final or has no link THEN 409 SIGNATURE_LINK_NOT_AVAILABLE', async () => {
    const { service } = setup({
      id: 'r1',
      tenant_id: 't1',
      status: 'SIGNED',
      signing_url_envelope: null,
    });
    await expect(
      service.reveal('r1', 't1', () => undefined),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('WHEN the request is unknown THEN 404', async () => {
    const { service } = setup(null);
    await expect(
      service.reveal('r1', 't1', () => undefined),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('WHEN the caller may not act on the kind THEN the authorizer error wins', async () => {
    const { service } = setup({
      id: 'r1',
      tenant_id: 't1',
      status: 'SENT',
      signing_url_envelope: envelope(),
    });
    await expect(
      service.reveal('r1', 't1', () => {
        throw new Error('forbidden');
      }),
    ).rejects.toThrow('forbidden');
  });
});
