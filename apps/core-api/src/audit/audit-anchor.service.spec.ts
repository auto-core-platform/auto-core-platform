import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { AuditAnchorService } from './audit-anchor.service.js';
import {
  AuditAnchorExistsError,
  type AuditAnchor,
  type AuditAnchorStore,
} from './audit-anchor.store.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const anchored: AuditAnchor = {
  tenantId: 't1',
  chainIndex: 4,
  hash: 'h4',
  anchoredAt: '2026-12-18T10:00:00.000Z',
};

describe('AuditAnchorService (AUT-2668)', () => {
  let latest: Mock<AuditAnchorStore['latest']>;
  let append: Mock<AuditAnchorStore['append']>;
  let findFirst: Mock<() => Promise<{ hash: string } | null>>;
  let service: AuditAnchorService;

  const build = (store: AuditAnchorStore | null) =>
    new AuditAnchorService(
      { auditLog: { findFirst } } as unknown as PrismaService,
      store,
    );

  beforeEach(() => {
    latest = vi.fn<AuditAnchorStore['latest']>().mockResolvedValue(null);
    append = vi.fn<AuditAnchorStore['append']>().mockResolvedValue();
    findFirst = vi
      .fn<() => Promise<{ hash: string } | null>>()
      .mockResolvedValue({ hash: 'h4' });
    service = build({ latest, append });
  });

  it('reports NONE without a store or without an anchor', async () => {
    await expect(build(null).compare('t1')).resolves.toMatchObject({
      anchorStatus: 'NONE',
    });
    await expect(service.compare('t1')).resolves.toMatchObject({
      anchorStatus: 'NONE',
    });
  });

  it('reports OK when the chain entry at the anchored position has the anchored hash', async () => {
    latest.mockResolvedValue(anchored);

    await expect(service.compare('t1')).resolves.toEqual({
      anchorStatus: 'OK',
      anchoredAt: anchored.anchoredAt,
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 't1', chain_index: 4 },
      select: { hash: true },
    });
  });

  it.each([
    ['rechained (other hash)', { hash: 'recomputed' }],
    ['entry removed', null],
  ])('reports MISMATCH when the chain was %s', async (_name, entry) => {
    latest.mockResolvedValue(anchored);
    findFirst.mockResolvedValue(entry);

    await expect(service.compare('t1')).resolves.toMatchObject({
      anchorStatus: 'MISMATCH',
    });
  });

  it('reports UNAVAILABLE instead of failing when the target cannot be read', async () => {
    latest.mockRejectedValue(new Error('network'));

    await expect(service.compare('t1')).resolves.toMatchObject({
      anchorStatus: 'UNAVAILABLE',
    });
  });

  it('writes the verified head when no anchor exists yet', async () => {
    latest.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await service.anchorVerifiedHead('t1', { index: 7, hash: 'h7' });

    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1', chainIndex: 7, hash: 'h7' }),
    );
  });

  it('advances the anchor only when the head moved on', async () => {
    latest.mockResolvedValue(anchored);

    await service.anchorVerifiedHead('t1', { index: 4, hash: 'h4' });
    expect(append).not.toHaveBeenCalled();

    findFirst.mockResolvedValue({ hash: 'h4' });
    await service.anchorVerifiedHead('t1', { index: 6, hash: 'h6' });
    expect(append).toHaveBeenCalledTimes(1);
  });

  it('never writes a newer anchor for a chain that deviates from its anchor', async () => {
    latest.mockResolvedValue(anchored);
    findFirst.mockResolvedValue({ hash: 'recomputed' });

    await expect(
      service.anchorVerifiedHead('t1', { index: 9, hash: 'h9' }),
    ).resolves.toMatchObject({ anchorStatus: 'MISMATCH' });
    expect(append).not.toHaveBeenCalled();
  });

  it('keeps the existing anchor when a concurrent write already took the position', async () => {
    append.mockRejectedValue(new AuditAnchorExistsError('t1', 7));
    latest
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...anchored, chainIndex: 7, hash: 'h7' });
    findFirst.mockResolvedValue({ hash: 'h7' });

    await expect(
      service.anchorVerifiedHead('t1', { index: 7, hash: 'h7' }),
    ).resolves.toEqual({ anchorStatus: 'OK', anchoredAt: anchored.anchoredAt });
  });

  it('reports UNAVAILABLE when writing fails', async () => {
    append.mockRejectedValue(new Error('denied'));

    await expect(
      service.anchorVerifiedHead('t1', { index: 7, hash: 'h7' }),
    ).resolves.toMatchObject({ anchorStatus: 'UNAVAILABLE' });
  });
});
