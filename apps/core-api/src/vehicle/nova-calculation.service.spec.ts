import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { calculateNova } from '../nova-calculator/calculate-nova.js';
import { resolveTariffVersion } from '../nova-calculator/tariff-table.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { NovaCalculationService } from './nova-calculation.service.js';

describe('NovaCalculationService', () => {
  const tenantId = 'tenant-1';
  let service: NovaCalculationService;
  const prisma = {
    vehicle: { findFirst: vi.fn() },
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue(tenantId),
  };
  const siteContext = {
    tryGetSite: vi.fn().mockResolvedValue({ id: 'site-1' }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NovaCalculationService,
        { provide: PrismaService, useValue: prisma },
        { provide: TenantContextService, useValue: tenantContext },
        { provide: SiteContextService, useValue: siteContext },
      ],
    }).compile();
    service = module.get(NovaCalculationService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the pure engine result for explicit inputs', async () => {
    const input = {
      co2GramsPerKm: 165,
      emissionCycle: 'WLTP' as const,
      netPriceEuro: 30_000,
      driveType: 'ICE' as const,
      taxableEventDate: '2025-03-01',
      vehicleClass: 'passenger_z3' as const,
    };
    const tariff = resolveTariffVersion(
      input.vehicleClass,
      input.taxableEventDate,
    )!;

    await expect(service.calculate(input)).resolves.toEqual({
      ...calculateNova(input, tariff.id),
      hasUnverifiedRules: false,
      hasScopeLimitations: false,
    });
    expect(prisma.vehicle.findFirst).not.toHaveBeenCalled();
  });

  it('applies the contract date rule only outside the used-import mode', async () => {
    const input = {
      co2GramsPerKm: 121,
      netPriceEuro: 30_000,
      taxableEventDate: '2027-03-31',
      contractDate: '2026-11-30',
    };

    const result = await service.calculate(input);

    expect(result.novaAmountEuro).toBe(1450);
    expect(
      result.transitionRule?.options.map((option) => option.novaAmountEuro),
    ).toEqual([1450, 1750]);
    await expect(
      service.calculate({ ...input, contractDate: 'yesterday' }),
    ).rejects.toThrow(UnprocessableEntityException);
    await expect(
      service.calculate({
        ...input,
        importMode: 'eu_used_m1',
        vehicleClass: 'passenger_z3',
        driveType: 'ICE',
        emissionCycle: 'WLTP',
        firstRegistrationDate: '2024-06-01',
        taxableEventDate: '2026-03-31',
        contractDate: '2025-11-30',
        valueBasis: 'achtelung',
      }),
    ).resolves.not.toHaveProperty('transitionRule');
  });

  it('defaults taxable event dates using the Vienna calendar date', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2025-06-30T22:30:00.000Z'));

    const result = await service.calculate({
      co2GramsPerKm: 165,
      netPriceEuro: 30_000,
    });

    expect(result.tariffVersionId).toBe('at-m1-2025-h2');
  });

  it('fills vehicle inputs and lets explicit CO2 override the stored value', async () => {
    prisma.vehicle.findFirst.mockResolvedValue({
      first_registration_date: new Date('2024-03-02T00:00:00.000Z'),
      co2_wltp_g_km: 170,
      co2_nedc_g_km: 135,
      fuel_type: 'PETROL',
      power_kw: 100,
      nova_class: 'STANDARD',
    });

    const result = await service.calculate({
      vehicleId: 'vehicle-1',
      netPriceEuro: 20_000,
      co2GramsPerKm: 140,
      emissionCycle: 'WLTP',
      driveType: 'PHEV',
    });
    const input = {
      co2GramsPerKm: 140,
      emissionCycle: 'WLTP' as const,
      netPriceEuro: 20_000,
      driveType: 'PHEV' as const,
      taxableEventDate: new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Europe/Vienna',
      }).format(new Date()),
      firstRegistrationDate: '2024-03-02',
      vehicleClass: 'passenger_z3' as const,
      ratedPowerKw: 100,
    };
    const tariff = resolveTariffVersion(
      input.vehicleClass,
      input.taxableEventDate,
    )!;

    expect(result).toEqual({
      ...calculateNova(input, tariff.id),
      hasUnverifiedRules: false,
      hasScopeLimitations: true,
    });
    expect(prisma.vehicle.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'vehicle-1',
        tenant_id: tenantId,
        OR: [
          { inventory_role: 'CUSTOMER' },
          {
            inventory_role: { in: ['USED', 'NEW', 'DEMO'] },
            location: { is: { site_id: 'site-1', type: 'vehicle_lot' } },
          },
        ],
      },
      select: expect.objectContaining({
        first_registration_date: true,
        co2_wltp_g_km: true,
        co2_nedc_g_km: true,
        fuel_type: true,
        power_kw: true,
        nova_class: true,
      }),
    });
  });

  it.each([
    ['ELECTRIC', 'BEV'],
    ['Elektro', 'BEV'],
    ['HYDROGEN', 'FCEV'],
    ['Wasserstoff', 'FCEV'],
    ['DIESEL', 'ICE'],
  ] as const)(
    'maps the %s vehicle to drive type %s for the NoVA calculation',
    async (fuelType, driveType) => {
      prisma.vehicle.findFirst.mockResolvedValue({
        first_registration_date: new Date('2024-03-02T00:00:00.000Z'),
        co2_wltp_g_km: 120,
        co2_nedc_g_km: null,
        fuel_type: fuelType,
        power_kw: 150,
        nova_class: 'STANDARD',
      });

      const result = await service.calculate({
        vehicleId: 'vehicle-1',
        netPriceEuro: 40_000,
      });

      const taxableEventDate = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Europe/Vienna',
      }).format(new Date());
      const input = {
        co2GramsPerKm: 120,
        emissionCycle: 'WLTP' as const,
        netPriceEuro: 40_000,
        driveType,
        taxableEventDate,
        firstRegistrationDate: '2024-03-02',
        vehicleClass: 'passenger_z3' as const,
        ratedPowerKw: 150,
      };
      const tariff = resolveTariffVersion(
        input.vehicleClass,
        taxableEventDate,
      )!;
      expect(result).toMatchObject({
        appliedRuleIds: calculateNova(input, tariff.id).appliedRuleIds,
        novaAmountEuro: calculateNova(input, tariff.id).novaAmountEuro,
      });
      // A zero-emission drive type is exempt, a combustion engine with 120 g/km is not.
      if (driveType === 'ICE') {
        expect(result.novaAmountEuro).toBeGreaterThan(0);
      } else {
        expect(result.novaAmountEuro).toBe(0);
      }
    },
  );

  it('returns a tenant scoped 404 when the vehicle cannot be found', async () => {
    prisma.vehicle.findFirst.mockResolvedValue(null);

    await expect(
      service.calculate({ vehicleId: 'foreign-vehicle', netPriceEuro: 10_000 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vehicle.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'foreign-vehicle',
          tenant_id: tenantId,
          OR: expect.any(Array),
        }),
      }),
    );
  });

  it('limits dealer stock vehicle lookups to the active site', async () => {
    prisma.vehicle.findFirst.mockResolvedValue(null);

    await expect(
      service.calculate({
        vehicleId: 'vehicle-elsewhere',
        netPriceEuro: 10_000,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vehicle.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'vehicle-elsewhere',
        tenant_id: tenantId,
        OR: [
          { inventory_role: 'CUSTOMER' },
          {
            inventory_role: { in: ['USED', 'NEW', 'DEMO'] },
            location: { is: { site_id: 'site-1', type: 'vehicle_lot' } },
          },
        ],
      },
      select: expect.any(Object),
    });
  });

  it('maps missing CO2 to a stable 422 code', async () => {
    await expect(
      service.calculate({
        netPriceEuro: 10_000,
        emissionCycle: 'WLTP',
        driveType: 'ICE',
        taxableEventDate: '2025-03-01',
      }),
    ).rejects.toMatchObject({
      constructor: UnprocessableEntityException,
      response: expect.objectContaining({ code: 'MISSING_CO2' }),
    });
  });

  it('maps malformed taxable event dates to INVALID_ISO_DATE before tariff lookup', async () => {
    await expect(
      service.calculate({
        co2GramsPerKm: 130,
        emissionCycle: 'WLTP',
        netPriceEuro: 20_000,
        driveType: 'ICE',
        taxableEventDate: 'not-a-date',
      }),
    ).rejects.toMatchObject({
      constructor: UnprocessableEntityException,
      response: expect.objectContaining({ code: 'INVALID_ISO_DATE' }),
    });
  });

  it('preserves engine warnings and marks unverified warnings', async () => {
    const result = await service.calculate({
      co2GramsPerKm: 130,
      emissionCycle: 'NEDC',
      netPriceEuro: 20_000,
      driveType: 'PHEV',
      taxableEventDate: '2025-03-01',
    });

    expect(result.warnings).toContain('nedc_fractional_co2_unverified');
    expect(result.warnings).toContain('phev_weighted_wltp');
    expect(result.hasUnverifiedRules).toBe(true);
    expect(result.hasScopeLimitations).toBe(false);
  });

  it('marks scope limitations when Wertentwicklung is not applied', async () => {
    const input = {
      co2GramsPerKm: 120,
      emissionCycle: 'WLTP' as const,
      netPriceEuro: 30_000,
      driveType: 'ICE' as const,
      taxableEventDate: '2026-05-01',
      firstRegistrationDate: '2020-01-01',
      vehicleClass: 'passenger_z3' as const,
    };
    const tariff = resolveTariffVersion(
      input.vehicleClass,
      input.taxableEventDate,
    )!;

    const result = await service.calculate(input);

    expect(result).toEqual({
      ...calculateNova(input, tariff.id),
      hasUnverifiedRules: false,
      hasScopeLimitations: true,
    });
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        'wertentwicklung_not_applied',
        'eu_import_tariff_hint',
      ]),
    );
  });
});
