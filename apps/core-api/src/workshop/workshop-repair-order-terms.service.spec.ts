import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { WorkshopRepairOrderTermsService } from './workshop-repair-order-terms.service.js';

const approvedAt = new Date('2026-03-01T10:00:00.000Z');

function setup(options: { previous?: number; entity?: boolean } = {}) {
  const create = jest.fn((args: { data: Record<string, unknown> }) =>
    Promise.resolve({ ...args.data, approved_at: approvedAt }),
  );
  const prisma = {
    legalEntity: {
      findFirst: jest.fn(() =>
        Promise.resolve(options.entity === false ? null : { id: 'le1' }),
      ),
    },
    repairOrderTermsVersion: {
      findFirst: jest.fn(() =>
        Promise.resolve(
          options.previous
            ? {
                version: options.previous,
                body_de: 'alt',
                body_en: 'old',
                approved_at: approvedAt,
              }
            : null,
        ),
      ),
      create,
    },
    user: { findFirst: jest.fn(() => Promise.resolve({ id: 'user-1' })) },
  };
  const tenantContext = {
    getTenantId: () => Promise.resolve('t1'),
    getAuthenticatedUser: () => ({ userId: 'firebase-1', role: 'ADMIN' }),
  };
  const service = new WorkshopRepairOrderTermsService(
    prisma as never,
    tenantContext as never,
  );
  return { service, create };
}

describe('WorkshopRepairOrderTermsService (AUT-4909)', () => {
  it('answers null while nothing was saved', async () => {
    const { service } = setup();
    await expect(service.getCurrent('le1')).resolves.toEqual({ current: null });
  });

  it('saves every text as a new version and never changes an older one', async () => {
    const { service, create } = setup({ previous: 2 });
    const saved = await service.approve('le1', {
      bodyDe: '  Neu  ',
      bodyEn: 'New',
    });
    expect(saved.current).toEqual({
      version: 3,
      bodyDe: 'Neu',
      bodyEn: 'New',
      approvedAt,
    });
    expect(create.mock.calls[0][0].data).toMatchObject({
      tenant_id: 't1',
      legal_entity_id: 'le1',
      approved_by_user_id: 'user-1',
    });
  });

  it('saves an empty text as a new empty version', async () => {
    const { service } = setup({ previous: 1 });
    const saved = await service.approve('le1', { bodyDe: ' ', bodyEn: '' });
    expect(saved.current).toMatchObject({
      version: 2,
      bodyDe: '',
      bodyEn: '',
    });
  });

  it('reports a concurrent save instead of dropping the text', async () => {
    const { service, create } = setup();
    create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('taken', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.approve('le1', { bodyDe: 'a', bodyEn: 'b' }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_REPAIR_ORDER_TERMS_CONFLICT' },
    });
  });

  it('answers 404 for a legal entity of another tenant', async () => {
    const { service } = setup({ entity: false });
    await expect(service.getCurrent('le2')).rejects.toMatchObject({
      status: 404,
    });
  });
});
