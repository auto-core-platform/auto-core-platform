import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  parseKpiTarget,
  WorkshopKpiTargetsService,
} from './workshop-kpi-targets.service.js';

const SITE = '11111111-1111-4111-8111-111111111111';

function setup(options: { authorized?: string[]; siteExists?: boolean } = {}) {
  const prisma = {
    site: {
      findFirst: vi
        .fn()
        .mockResolvedValue(options.siteExists === false ? null : { id: SITE }),
    },
    workshopKpiTarget: {
      findFirst: vi.fn().mockResolvedValue({
        utilisation_target_percent: new Prisma.Decimal('85'),
        productivity_target_percent: null,
      }),
      upsert: vi.fn().mockResolvedValue({}),
    },
  };
  const tenantContext = { getTenantId: vi.fn().mockResolvedValue('t1') };
  const siteContext = {
    listAuthorizedSiteIds: vi
      .fn()
      .mockResolvedValue(options.authorized ?? [SITE]),
  };
  const service = new WorkshopKpiTargetsService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
  );
  return { service, prisma };
}

describe('parseKpiTarget', () => {
  it('keeps absent and null, accepts 1-200 with 2 decimals', () => {
    expect(parseKpiTarget(undefined)).toBeUndefined();
    expect(parseKpiTarget(null)).toBeNull();
    expect(parseKpiTarget(85.5)).toBe(85.5);
    expect(parseKpiTarget(200)).toBe(200);
  });

  it.each([0, 0.5, 201, -3, 85.123, Number.NaN, '85'])(
    'rejects %o with WORKSHOP_KPI_TARGET_INVALID',
    (value) => {
      try {
        parseKpiTarget(value);
        throw new Error('expected rejection');
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          code: 'WORKSHOP_KPI_TARGET_INVALID',
        });
      }
    },
  );
});

describe('WorkshopKpiTargetsService', () => {
  it('reads targets scoped to tenant and site, null when not maintained', async () => {
    const { service, prisma } = setup();
    await expect(service.getTargets(SITE)).resolves.toEqual({
      siteId: SITE,
      utilisationTargetPercent: '85.00',
      productivityTargetPercent: null,
    });
    expect(prisma.workshopKpiTarget.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: 't1', site_id: SITE } }),
    );
  });

  it('upserts only the sent fields and clears with null', async () => {
    const { service, prisma } = setup();
    await service.updateTargets(SITE, {
      utilisationTargetPercent: 90,
      productivityTargetPercent: null,
    });
    expect(prisma.workshopKpiTarget.upsert).toHaveBeenCalledWith({
      where: { tenant_id_site_id: { tenant_id: 't1', site_id: SITE } },
      create: {
        tenant_id: 't1',
        site_id: SITE,
        utilisation_target_percent: 90,
        productivity_target_percent: null,
      },
      update: {
        utilisation_target_percent: 90,
        productivity_target_percent: null,
      },
    });
  });

  it('writes nothing for an invalid value', async () => {
    const { service, prisma } = setup();
    await expect(
      service.updateTargets(SITE, { utilisationTargetPercent: 500 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.workshopKpiTarget.upsert).not.toHaveBeenCalled();
  });

  it('answers WORKSHOP_KPI_TARGET_SITE_NOT_FOUND for a foreign or inactive site', async () => {
    const foreign = setup({ authorized: [] });
    await expect(foreign.service.getTargets(SITE)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const inactive = setup({ siteExists: false });
    await expect(
      inactive.service.updateTargets(SITE, { utilisationTargetPercent: 80 }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_KPI_TARGET_SITE_NOT_FOUND' },
    });
    expect(inactive.prisma.workshopKpiTarget.upsert).not.toHaveBeenCalled();
  });
});
