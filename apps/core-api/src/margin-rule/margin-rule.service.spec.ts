import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { MarginRoundingStrategy, Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MARGIN_RULE_ORDER } from './margin-rule.order.js';
import { MarginRuleService } from './margin-rule.service.js';

describe('MarginRuleService', () => {
  let service: MarginRuleService;

  const mockPrisma = {
    marginRule: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    brand: {
      findFirst: vi.fn(),
    },
    catalogItem: {
      findFirst: vi.fn(),
    },
    revenueGroup: {
      findFirst: vi.fn(),
      // Default group of the tenant with 20 % VAT.
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: 1, tax_rate: 20, is_default: true }]),
    },
    financeSettings: {
      findFirst: vi.fn(),
      upsert: vi.fn(),
    },
  };

  const mockTenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: vi.fn().mockReturnValue({
      userId: 'user-admin',
      tenantId: 'tenant-1',
      role: 'ADMIN',
    }),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MarginRuleService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: TenantContextService, useValue: mockTenantContext },
      ],
    }).compile();

    service = module.get<MarginRuleService>(MarginRuleService);
    vi.clearAllMocks();
    mockPrisma.marginRule.findFirst.mockReset();

    mockTenantContext.getTenantId.mockResolvedValue('tenant-1');
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'user-admin',
      tenantId: 'tenant-1',
      role: 'ADMIN',
    });
  });

  describe('preview', () => {
    it('matches an active rule of the tenant and returns the calculation', async () => {
      mockPrisma.marginRule.findMany.mockResolvedValue([
        {
          id: 'r1',
          name: 'Kleinteile',
          priority: 1,
          brand_id: null,
          revenue_group_id: null,
          cost_min: null,
          cost_max: new Prisma.Decimal(20),
          markup_percent: new Prisma.Decimal(60),
          use_supplier_rrp: false,
          rounding: MarginRoundingStrategy.ROUND_90,
          is_active: true,
        },
      ]);
      const result = await service.preview({ cost: 12.35 });
      expect(mockPrisma.marginRule.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', is_active: true },
          orderBy: MARGIN_RULE_ORDER,
        }),
      );
      expect(result).toMatchObject({
        matched: true,
        cost: 12.35,
        rule_name: 'Kleinteile',
        basis: 'COST',
        markup_percent: 60,
        rounding: 'ROUND_90',
        tax_rate: 20,
        retail_price: 19.92,
        retail_price_gross: 23.9,
      });
      expect(result.raw_price).toBeCloseTo(19.76, 2);
      expect(result.raw_price_gross).toBeCloseTo(23.71, 2);
    });

    it('reports no match when no rule applies', async () => {
      mockPrisma.marginRule.findMany.mockResolvedValue([]);
      const result = await service.preview({ cost: 12.35 });
      expect(result).toMatchObject({
        matched: false,
        rule_name: null,
        retail_price: null,
      });
    });
  });

  describe('suggestRetail', () => {
    const rule = {
      id: 'rule-1',
      name: 'Kleinteile',
      priority: 0,
      brand_id: null,
      revenue_group_id: null,
      cost_min: null,
      cost_max: new Prisma.Decimal('20.00'),
      markup_percent: new Prisma.Decimal('50.00'),
      use_supplier_rrp: false,
      rounding: MarginRoundingStrategy.ROUND_90,
      is_active: true,
    };

    it('suggests the retail price of the matching rule within the tenant', async () => {
      mockPrisma.marginRule.findMany.mockResolvedValue([rule]);
      const result = await service.suggestRetail({ cost_price: 8.4 });
      // 8.40 x 1.5 = 12.60 net = 15.12 gross -> 15.90 gross -> 13.25 net
      expect(result).toEqual({ retail_price: 13.25, rule_name: 'Kleinteile' });
      expect(mockPrisma.marginRule.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', is_active: true },
        }),
      );
    });

    it('uses the revenue group of the item, like the import', async () => {
      mockPrisma.marginRule.findMany.mockResolvedValue([
        {
          ...rule,
          id: 'rule-oil',
          name: 'Öle',
          priority: 0,
          revenue_group_id: 7,
          markup_percent: new Prisma.Decimal('30.00'),
          rounding: MarginRoundingStrategy.NONE,
        },
        { ...rule, priority: 1 },
      ]);
      mockPrisma.catalogItem.findFirst.mockResolvedValue({
        brand_id: null,
        revenue_group_id: 7,
      });
      const result = await service.suggestRetail({
        cost_price: 8.4,
        item_id: 'item-1',
      });
      expect(result).toEqual({ retail_price: 10.92, rule_name: 'Öle' });
      expect(mockPrisma.catalogItem.findFirst).toHaveBeenCalledWith({
        where: { id: 'item-1', tenant_id: 'tenant-1' },
        select: { brand_id: true, revenue_group_id: true },
      });
    });

    it('names the rule whose price is shown for a cost just below a boundary', async () => {
      mockPrisma.marginRule.findMany.mockResolvedValue([
        {
          ...rule,
          id: 'a',
          name: 'A',
          priority: 0,
          cost_max: new Prisma.Decimal('10.00'),
          markup_percent: new Prisma.Decimal('50.00'),
          rounding: MarginRoundingStrategy.NONE,
        },
        {
          ...rule,
          id: 'b',
          name: 'B',
          priority: 1,
          cost_min: new Prisma.Decimal('10.00'),
          cost_max: null,
          markup_percent: new Prisma.Decimal('30.00'),
          rounding: MarginRoundingStrategy.NONE,
        },
      ]);
      // 9.996 matches as 10.00 (cost_max is exclusive), so rule B applies; 9.996 x 1.30 = 12.99.
      const result = await service.suggestRetail({ cost_price: 9.996 });
      expect(result).toEqual({ retail_price: 12.99, rule_name: 'B' });
    });

    it('returns no suggestion when no rule matches the cost', async () => {
      mockPrisma.marginRule.findMany.mockResolvedValue([rule]);
      const result = await service.suggestRetail({ cost_price: 99 });
      expect(result).toEqual({ retail_price: null, rule_name: null });
    });

    it('returns no suggestion without rules', async () => {
      mockPrisma.marginRule.findMany.mockResolvedValue([]);
      const result = await service.suggestRetail({ cost_price: 5 });
      expect(result).toEqual({ retail_price: null, rule_name: null });
    });
  });

  describe('findAll', () => {
    it('returns tenant-scoped margin rules ordered by priority asc', async () => {
      const mockRules = [
        {
          id: 'rule-1',
          tenant_id: 'tenant-1',
          name: 'High Priority Rule',
          priority: 0,
          brand_id: 10,
          brand: { id: 10, name: 'Bosch' },
          revenue_group_id: null,
          revenue_group: null,
          cost_min: new Prisma.Decimal('10.00'),
          cost_max: new Prisma.Decimal('50.00'),
          markup_percent: new Prisma.Decimal('30.00'),
          use_supplier_rrp: false,
          rounding: MarginRoundingStrategy.ROUND_90,
          is_active: true,
          createdAt: new Date('2026-01-01'),
          updatedAt: new Date('2026-01-01'),
        },
        {
          id: 'rule-2',
          tenant_id: 'tenant-1',
          name: 'Default Fallback Rule',
          priority: 10,
          brand_id: null,
          brand: null,
          revenue_group_id: 20,
          revenue_group: { id: 20, name: 'Spare Parts' },
          cost_min: null,
          cost_max: null,
          markup_percent: new Prisma.Decimal('25.00'),
          use_supplier_rrp: true,
          rounding: MarginRoundingStrategy.NONE,
          is_active: true,
          createdAt: new Date('2026-01-02'),
          updatedAt: new Date('2026-01-02'),
        },
      ];

      mockPrisma.marginRule.findMany.mockResolvedValue(mockRules);

      const result = await service.findAll();

      expect(mockPrisma.marginRule.findMany).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1' },
        orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        include: {
          brand: { select: { id: true, name: true } },
          revenue_group: { select: { id: true, name: true } },
        },
      });

      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({
        id: 'rule-1',
        tenant_id: 'tenant-1',
        name: 'High Priority Rule',
        priority: 0,
        brand_id: 10,
        brand: { id: 10, name: 'Bosch' },
        revenue_group_id: null,
        revenue_group: null,
        cost_min: 10,
        cost_max: 50,
        markup_percent: 30,
        use_supplier_rrp: false,
        rounding: MarginRoundingStrategy.ROUND_90,
        is_active: true,
        createdAt: mockRules[0].createdAt,
        updatedAt: mockRules[0].updatedAt,
      });
      expect(result[1].markup_percent).toBe(25);
    });
  });

  describe('create', () => {
    it('creates a margin rule successfully with brand and revenue group', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue({ id: 10, name: 'Bosch' });
      mockPrisma.revenueGroup.findFirst.mockResolvedValue({
        id: 20,
        name: 'Spare Parts',
      });

      const createdRow = {
        id: 'rule-new',
        tenant_id: 'tenant-1',
        name: 'New Rule',
        priority: 5,
        brand_id: 10,
        brand: { id: 10, name: 'Bosch' },
        revenue_group_id: 20,
        revenue_group: { id: 20, name: 'Spare Parts' },
        cost_min: new Prisma.Decimal('5.00'),
        cost_max: new Prisma.Decimal('100.00'),
        markup_percent: new Prisma.Decimal('40.00'),
        use_supplier_rrp: false,
        rounding: MarginRoundingStrategy.ROUND_99,
        is_active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockPrisma.marginRule.create.mockResolvedValue(createdRow);

      const result = await service.create({
        name: 'New Rule',
        priority: 5,
        brand_id: 10,
        revenue_group_id: 20,
        cost_min: 5,
        cost_max: 100,
        markup_percent: 40,
        use_supplier_rrp: false,
        rounding: MarginRoundingStrategy.ROUND_99,
        is_active: true,
      });

      expect(mockPrisma.brand.findFirst).toHaveBeenCalledWith({
        where: { id: 10, tenant_id: 'tenant-1' },
        select: { id: true },
      });
      expect(mockPrisma.revenueGroup.findFirst).toHaveBeenCalledWith({
        where: { id: 20, tenant_id: 'tenant-1', is_active: true },
        select: { id: true },
      });
      expect(mockPrisma.marginRule.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          name: 'New Rule',
          priority: 5,
          brand_id: 10,
          revenue_group_id: 20,
        }),
        include: {
          brand: { select: { id: true, name: true } },
          revenue_group: { select: { id: true, name: true } },
        },
      });
      expect(result.id).toBe('rule-new');
      expect(result.cost_min).toBe(5);
    });

    it('rejects creation if brand does not exist or belongs to another tenant', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue(null);

      await expect(
        service.create({
          name: 'Invalid Brand Rule',
          brand_id: 999,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(mockPrisma.marginRule.create).not.toHaveBeenCalled();
    });

    it('rejects creation if revenue group does not exist or belongs to another tenant', async () => {
      mockPrisma.revenueGroup.findFirst.mockResolvedValue(null);

      await expect(
        service.create({
          name: 'Invalid Rev Group Rule',
          revenue_group_id: 888,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(mockPrisma.marginRule.create).not.toHaveBeenCalled();
    });

    it.each([
      [100, 50],
      [10, 10],
    ])(
      'rejects creation with cost_min %o and cost_max %o (empty or inverted range)',
      async (cost_min, cost_max) => {
        await expect(
          service.create({ name: 'Invalid Range Rule', cost_min, cost_max }),
        ).rejects.toThrow(BadRequestException);
        expect(mockPrisma.marginRule.create).not.toHaveBeenCalled();
      },
    );

    it('rejects a second rule with an already used priority', async () => {
      mockPrisma.marginRule.findFirst.mockResolvedValue({ id: 'other' });
      await expect(
        service.create({
          name: 'Gleiche Prio',
          priority: 10,
          markup_percent: 20,
        }),
      ).rejects.toMatchObject({
        response: { code: 'MARGIN_RULE_PRIORITY_DUPLICATE' },
      });
      expect(mockPrisma.marginRule.create).not.toHaveBeenCalled();
      expect(mockPrisma.marginRule.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', priority: 10 },
        }),
      );
    });

    it('rejects a rule without markup and without RRP preference', async () => {
      await expect(
        service.create({ name: 'Ohne Aufschlag', markup_percent: null }),
      ).rejects.toMatchObject({
        response: { code: 'MARGIN_RULE_MARKUP_REQUIRED' },
      });
      expect(mockPrisma.marginRule.create).not.toHaveBeenCalled();
    });

    it('accepts a rule without markup when the supplier RRP is preferred', async () => {
      mockPrisma.marginRule.create.mockResolvedValue({
        id: 'r',
        tenant_id: 'tenant-1',
        name: 'UVP',
        priority: 0,
        brand_id: null,
        revenue_group_id: null,
        cost_min: null,
        cost_max: null,
        markup_percent: null,
        use_supplier_rrp: true,
        rounding: MarginRoundingStrategy.NONE,
        is_active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await service.create({ name: 'UVP', use_supplier_rrp: true });
      expect(mockPrisma.marginRule.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            markup_percent: null,
            use_supplier_rrp: true,
          }),
        }),
      );
    });

    it('throws ForbiddenException if non-admin (TECH) tries to create', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'tech-user',
        tenantId: 'tenant-1',
        role: 'TECH',
      });

      await expect(
        service.create({
          name: 'Forbidden Rule',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('update', () => {
    const existingRule = {
      id: 'rule-1',
      tenant_id: 'tenant-1',
      revenue_group_id: 20,
      markup_percent: new Prisma.Decimal('35.00'),
      use_supplier_rrp: false,
    };

    it('rejects switching to a deactivated revenue group (AUT-2169)', async () => {
      mockPrisma.marginRule.findFirst.mockResolvedValue(existingRule);
      mockPrisma.revenueGroup.findFirst.mockResolvedValue(null);
      await expect(
        service.update('rule-1', { revenue_group_id: 21 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.revenueGroup.findFirst).toHaveBeenCalledWith({
        where: { id: 21, tenant_id: 'tenant-1', is_active: true },
        select: { id: true },
      });
    });

    it('keeps the group a rule already uses even once it is deactivated (AUT-2169)', async () => {
      mockPrisma.marginRule.findFirst.mockResolvedValue(existingRule);
      mockPrisma.revenueGroup.findFirst.mockResolvedValue({ id: 20 });
      mockPrisma.marginRule.update.mockResolvedValue({
        ...existingRule,
        name: 'Rule',
        priority: 1,
        brand_id: null,
        brand: null,
        revenue_group: { id: 20, name: 'Old' },
        cost_min: null,
        cost_max: null,
        rounding: MarginRoundingStrategy.NONE,
        is_active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await service.update('rule-1', { revenue_group_id: 20 });
      expect(mockPrisma.revenueGroup.findFirst).toHaveBeenCalledWith({
        where: { id: 20, tenant_id: 'tenant-1' },
        select: { id: true },
      });
    });

    it.each([
      [100, 50],
      [10, 10],
    ])(
      'rejects update to cost_min %o and cost_max %o (empty or inverted range)',
      async (cost_min, cost_max) => {
        mockPrisma.marginRule.findFirst.mockResolvedValueOnce({
          id: 'rule-1',
          tenant_id: 'tenant-1',
          priority: 1,
          cost_min: null,
          cost_max: null,
          markup_percent: new Prisma.Decimal('35.00'),
          use_supplier_rrp: false,
        });
        await expect(
          service.update('rule-1', { cost_min, cost_max }),
        ).rejects.toThrow(BadRequestException);
        expect(mockPrisma.marginRule.update).not.toHaveBeenCalled();
      },
    );

    it('rejects moving a rule onto a priority another rule uses', async () => {
      mockPrisma.marginRule.findFirst
        .mockResolvedValueOnce({
          id: 'rule-1',
          tenant_id: 'tenant-1',
          priority: 20,
          markup_percent: new Prisma.Decimal('35.00'),
          use_supplier_rrp: false,
        })
        .mockResolvedValueOnce({ id: 'rule-2' });
      await expect(
        service.update('rule-1', { priority: 10 }),
      ).rejects.toMatchObject({
        response: { code: 'MARGIN_RULE_PRIORITY_DUPLICATE' },
      });
      expect(mockPrisma.marginRule.update).not.toHaveBeenCalled();
      expect(mockPrisma.marginRule.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            priority: 10,
            id: { not: 'rule-1' },
          },
        }),
      );
    });

    it('rejects clearing the markup without RRP preference', async () => {
      mockPrisma.marginRule.findFirst.mockResolvedValue({
        id: 'rule-1',
        tenant_id: 'tenant-1',
        markup_percent: new Prisma.Decimal('35.00'),
        use_supplier_rrp: false,
      });
      await expect(
        service.update('rule-1', { markup_percent: null }),
      ).rejects.toMatchObject({
        response: { code: 'MARGIN_RULE_MARKUP_REQUIRED' },
      });
    });

    it('updates a margin rule successfully', async () => {
      mockPrisma.marginRule.findFirst
        .mockResolvedValueOnce({
          id: 'rule-1',
          tenant_id: 'tenant-1',
          priority: 0,
          markup_percent: new Prisma.Decimal('35.00'),
          use_supplier_rrp: false,
        })
        .mockResolvedValueOnce(null);
      mockPrisma.brand.findFirst.mockResolvedValue({
        id: 11,
        name: 'Continental',
      });

      const updatedRow = {
        id: 'rule-1',
        tenant_id: 'tenant-1',
        name: 'Updated Name',
        priority: 2,
        brand_id: 11,
        brand: { id: 11, name: 'Continental' },
        revenue_group_id: null,
        revenue_group: null,
        cost_min: null,
        cost_max: null,
        markup_percent: new Prisma.Decimal('35.00'),
        use_supplier_rrp: false,
        rounding: MarginRoundingStrategy.NONE,
        is_active: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockPrisma.marginRule.update.mockResolvedValue(updatedRow);

      const result = await service.update('rule-1', {
        name: 'Updated Name',
        priority: 2,
        brand_id: 11,
        is_active: false,
      });

      expect(mockPrisma.marginRule.findFirst).toHaveBeenCalledWith({
        where: { id: 'rule-1', tenant_id: 'tenant-1' },
      });
      expect(mockPrisma.marginRule.update).toHaveBeenCalledWith({
        where: { id: 'rule-1' },
        data: expect.objectContaining({
          name: 'Updated Name',
          priority: 2,
          brand_id: 11,
          is_active: false,
        }),
        include: {
          brand: { select: { id: true, name: true } },
          revenue_group: { select: { id: true, name: true } },
        },
      });
      expect(result.name).toBe('Updated Name');
      expect(result.is_active).toBe(false);
    });

    it('throws NotFoundException if margin rule does not exist or belongs to another tenant', async () => {
      mockPrisma.marginRule.findFirst.mockResolvedValue(null);

      await expect(
        service.update('missing-id', { name: 'Something' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException if non-admin (TECH) tries to update', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'tech-user',
        tenantId: 'tenant-1',
        role: 'TECH',
      });

      await expect(
        service.update('rule-1', { name: 'Something' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('delete', () => {
    it('deletes a margin rule successfully', async () => {
      mockPrisma.marginRule.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.delete('rule-1');

      expect(mockPrisma.marginRule.deleteMany).toHaveBeenCalledWith({
        where: { id: 'rule-1', tenant_id: 'tenant-1' },
      });
      expect(result).toEqual({ success: true });
    });

    it('throws NotFoundException if rule does not exist or belongs to another tenant', async () => {
      mockPrisma.marginRule.deleteMany.mockResolvedValue({ count: 0 });

      await expect(service.delete('missing-rule')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ForbiddenException if non-admin (TECH) tries to delete', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'tech-user',
        tenantId: 'tenant-1',
        role: 'TECH',
      });

      await expect(service.delete('rule-1')).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('threshold', () => {
    it('gets price jump threshold percentage from FinanceSettings (defaults to 20)', async () => {
      mockPrisma.financeSettings.findFirst.mockResolvedValue({
        price_jump_threshold_percent: new Prisma.Decimal('15.50'),
      });

      const result = await service.getThreshold();

      expect(mockPrisma.financeSettings.findFirst).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1' },
        select: { price_jump_threshold_percent: true },
      });
      expect(result.price_jump_threshold_percent).toBe(15.5);
    });

    it('returns default 20 if finance settings or threshold is null', async () => {
      mockPrisma.financeSettings.findFirst.mockResolvedValue(null);

      const result = await service.getThreshold();

      expect(result.price_jump_threshold_percent).toBe(20);
    });

    it('updates price jump threshold percentage on FinanceSettings', async () => {
      mockPrisma.financeSettings.upsert.mockResolvedValue({
        price_jump_threshold_percent: new Prisma.Decimal('25.00'),
      });

      const result = await service.updateThreshold({
        price_jump_threshold_percent: 25,
      });

      expect(mockPrisma.financeSettings.upsert).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1' },
        update: {
          price_jump_threshold_percent: new Prisma.Decimal(25),
        },
        create: expect.objectContaining({
          tenant_id: 'tenant-1',
          price_jump_threshold_percent: new Prisma.Decimal(25),
        }),
      });
      expect(result.price_jump_threshold_percent).toBe(25);
    });

    it('throws ForbiddenException if non-admin (TECH) tries to update threshold', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'tech-user',
        tenantId: 'tenant-1',
        role: 'TECH',
      });

      await expect(
        service.updateThreshold({ price_jump_threshold_percent: 30 }),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
