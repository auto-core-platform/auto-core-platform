import { describe, expect, it, vi, type Mock } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { SignatureRequestController } from './signature-request.controller.js';

const request = (kind: string) => ({
  id: 'r1',
  kind,
  status: 'SENT',
  last_observed_at: null,
});

function setup(
  permissions: string[],
  kind: string,
  extras: { reveal?: Mock; row?: unknown } = {},
) {
  const refreshService = {
    refresh: vi.fn(
      (
        _id: string,
        _tenant: string,
        _now: Date,
        authorize: (r: unknown) => void,
      ) => {
        authorize(request(kind));
        return Promise.resolve({ request: request(kind), refreshed: true });
      },
    ),
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('t1'),
    getAuthenticatedUser: vi.fn().mockReturnValue({ userId: 'u1' }),
  };
  const resolver = {
    resolveUser: vi
      .fn()
      .mockResolvedValue({ permissions: new Set(permissions) }),
  };
  const controller = new SignatureRequestController(
    refreshService as never,
    tenantContext as never,
    resolver as never,
    {} as never,
    {} as never,
    {} as never,
    { reveal: extras.reveal ?? vi.fn() } as never,
    {
      signatureRequest: {
        findFirst: vi.fn().mockResolvedValue(extras.row ?? null),
      },
    } as never,
  );
  return { controller };
}

describe('SignatureRequestController.refresh', () => {
  it.each([
    ['WORKSHOP_ESTIMATE', 'workshop.estimate.signature.request'],
    ['CUSTOMER_PRIVACY_DECLARATION', 'customer.privacy.signature.request'],
  ])(
    'lets a holder of the permission of kind %s refresh',
    async (kind, permission) => {
      const { controller } = setup([permission], kind);
      await expect(controller.refresh('r1')).resolves.toMatchObject({
        id: 'r1',
        refreshed: true,
      });
    },
  );

  it.each([
    ['WORKSHOP_ESTIMATE', 'customer.privacy.signature.request'],
    ['CUSTOMER_PRIVACY_DECLARATION', 'workshop.estimate.signature.request'],
  ])(
    'WHEN the member holds only the other permission THEN a %s request is 403',
    async (kind, permission) => {
      const { controller } = setup([permission], kind);
      await expect(controller.refresh('r1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    },
  );
});

describe('SignatureRequestController.signingLink (AUT-2735)', () => {
  it('WHEN the member may request signatures THEN the link service answers with the url only', async () => {
    const reveal = vi
      .fn()
      .mockImplementation(
        (_id: string, _t: string, authorize: (r: unknown) => void) => {
          authorize(request('WORKSHOP_ESTIMATE'));
          return Promise.resolve('https://sign.example/abc');
        },
      );
    const { controller } = setup(
      ['workshop.estimate.signature.request'],
      'WORKSHOP_ESTIMATE',
      { reveal },
    );
    await expect(controller.signingLink('r1')).resolves.toEqual({
      url: 'https://sign.example/abc',
    });
  });

  it('WHEN the member only reads estimates (TECH) THEN the link is 403', async () => {
    const reveal = vi
      .fn()
      .mockImplementation(
        (_id: string, _t: string, authorize: (r: unknown) => void) => {
          authorize(request('WORKSHOP_ESTIMATE'));
          return Promise.resolve('https://sign.example/abc');
        },
      );
    const { controller } = setup(
      ['workshop.estimate.read'],
      'WORKSHOP_ESTIMATE',
      {
        reveal,
      },
    );
    await expect(controller.signingLink('r1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

describe('SignatureRequestController.detail (AUT-2735)', () => {
  const row = {
    ...request('WORKSHOP_ESTIMATE'),
    channel: 'TABLET',
    created_at: new Date('2026-12-18T09:00:00.000Z'),
    signed_at: new Date('2026-12-18T09:30:00.000Z'),
    signing_client_time: null,
    document_sha256: 'a'.repeat(64),
    signed_pdf_sha256: 'b'.repeat(64),
    signing_url_envelope: 'secret-envelope',
    signed_pdf_key: 'k',
  };

  it('WHEN the member may read estimates THEN the evidence has hashes and no signing link', async () => {
    const { controller } = setup(
      ['workshop.estimate.read'],
      'WORKSHOP_ESTIMATE',
      {
        row,
      },
    );
    const detail = await controller.detail('r1');
    expect(detail.evidence).toMatchObject({
      documentSha256: 'a'.repeat(64),
      signedPdfSha256: 'b'.repeat(64),
    });
    expect(JSON.stringify(detail)).not.toContain('secret-envelope');
  });

  it('WHEN the member lacks the read permission of the kind THEN 403', async () => {
    const { controller } = setup(
      ['customer.consent.read'],
      'WORKSHOP_ESTIMATE',
      {
        row,
      },
    );
    await expect(controller.detail('r1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('WHEN the request is unknown THEN 404', async () => {
    const { controller } = setup(
      ['workshop.estimate.read'],
      'WORKSHOP_ESTIMATE',
    );
    await expect(controller.detail('r1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
