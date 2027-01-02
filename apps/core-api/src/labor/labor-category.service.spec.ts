import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LaborCategoryService } from './labor-category.service.js';

const mockPrisma = {
  laborCategory: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
  },
  laborOperation: {
    count: vi.fn(),
  },
  catalogProviderSettings: {
    count: vi.fn(),
  },
};

const mockTenantContextService = {
  getTenantId: vi.fn().mockResolvedValue('tenant-1'),
};

describe('LaborCategoryService', () => {
  let service: LaborCategoryService;

  beforeEach(() => {
    vi.resetAllMocks();
    mockTenantContextService.getTenantId.mockResolvedValue('tenant-1');
    service = new LaborCategoryService(
      mockPrisma as unknown as PrismaService,
      mockTenantContextService as unknown as TenantContextService,
    );
  });

  // ── findAll ───────────────────────────────────────────────────────────

  describe('findAll', () => {
    it('returns tree-structured categories with children nested and meta counts', async () => {
      const childData = {
        id: 'child-1',
        name: 'Sub Engine',
        description: null,
        sort_order: 0,
        parent_id: 'parent-1',
        default_hourly_rate: null,
        is_active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const parentData = {
        id: 'parent-1',
        name: 'Engine',
        description: 'Engine work',
        sort_order: 1,
        parent_id: null,
        default_hourly_rate: null,
        is_active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        children: [childData],
      };

      mockPrisma.laborCategory.findMany.mockResolvedValue([parentData]);

      const result = await service.findAll();

      expect(result.data).toHaveLength(1);
      expect(result.data[0].id).toBe('parent-1');
      expect(result.data[0].children).toHaveLength(1);
      expect(result.data[0].children[0].id).toBe('child-1');
      expect(result.meta).toEqual({
        total: 2,
        topLevelCount: 1,
        childCount: 1,
      });
      expect(mockPrisma.laborCategory.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { parent_id: null, tenant_id: 'tenant-1' },
        }),
      );
    });

    it('converts Decimal default_hourly_rate to Number', async () => {
      mockPrisma.laborCategory.findMany.mockResolvedValue([
        {
          id: 'c1',
          name: 'Brakes',
          description: null,
          sort_order: 0,
          parent_id: null,
          default_hourly_rate: 95.5,
          is_active: true,
          createdAt: new Date(),
          updatedAt: new Date(),
          children: [],
        },
      ]);

      const result = await service.findAll();

      expect(typeof result.data[0].default_hourly_rate).toBe('number');
      expect(result.data[0].default_hourly_rate).toBe(95.5);
    });

    it('preserves 0 as a valid default_hourly_rate (not converted to null)', async () => {
      mockPrisma.laborCategory.findMany.mockResolvedValue([
        {
          id: 'c2',
          name: 'Free Service',
          description: null,
          sort_order: 0,
          parent_id: null,
          default_hourly_rate: 0,
          is_active: true,
          createdAt: new Date(),
          updatedAt: new Date(),
          children: [],
        },
      ]);

      const result = await service.findAll();

      expect(result.data[0].default_hourly_rate).toBe(0);
    });

    it('returns empty data array and zero meta when no categories exist', async () => {
      mockPrisma.laborCategory.findMany.mockResolvedValue([]);

      const result = await service.findAll();

      expect(result.data).toEqual([]);
      expect(result.meta).toEqual({
        total: 0,
        topLevelCount: 0,
        childCount: 0,
      });
    });
  });

  // ── create ────────────────────────────────────────────────────────────

  describe('create', () => {
    it('creates a top-level category successfully', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValue(null);
      const mockCreated = {
        id: 'new-1',
        name: 'Engine',
        description: null,
        sort_order: 0,
        parent_id: null,
        default_hourly_rate: null,
        is_active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockPrisma.laborCategory.create.mockResolvedValue(mockCreated);

      const result = await service.create({ name: 'Engine' });

      expect(result.id).toBe('new-1');
      expect(result.name).toBe('Engine');
    });

    it('preserves 0 as a valid default_hourly_rate on create', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValue(null);
      mockPrisma.laborCategory.create.mockResolvedValue({
        id: 'new-2',
        name: 'Free Service',
        description: null,
        sort_order: 0,
        parent_id: null,
        default_hourly_rate: 0,
        is_active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.create({
        name: 'Free Service',
        default_hourly_rate: 0,
      });

      expect(result.default_hourly_rate).toBe(0);
    });

    it('throws ConflictException on duplicate name (pre-check)', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValue({ id: 'existing' });

      await expect(service.create({ name: 'Engine' })).rejects.toThrow(
        ConflictException,
      );
      expect(mockPrisma.laborCategory.create).not.toHaveBeenCalled();
    });

    it('maps Prisma P2002 to ConflictException (concurrent duplicate)', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValue(null);
      const p2002 = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint',
        {
          code: 'P2002',
          clientVersion: '0',
        },
      );
      mockPrisma.laborCategory.create.mockRejectedValue(p2002);

      await expect(service.create({ name: 'Engine' })).rejects.toThrow(
        ConflictException,
      );
    });

    it('creates a subcategory with a valid top-level parent', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce(null); // name uniqueness check
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce({
        id: 'parent-1',
        parent_id: null,
      }); // parent lookup

      const mockCreated = {
        id: 'sub-1',
        name: 'Oil Change',
        description: null,
        sort_order: 0,
        parent_id: 'parent-1',
        default_hourly_rate: null,
        is_active: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockPrisma.laborCategory.create.mockResolvedValue(mockCreated);

      const result = await service.create({
        name: 'Oil Change',
        parent_id: 'parent-1',
      });

      expect(result.parent_id).toBe('parent-1');
    });

    it('throws NotFoundException when parent_id does not exist', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce(null); // name uniqueness check
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce(null); // parent not found

      await expect(
        service.create({
          name: 'Oil Change',
          parent_id: '00000000-0000-0000-0000-000000000001',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when parent is itself a subcategory (depth > 2)', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce(null); // name uniqueness check
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce({
        id: 'sub-1',
        parent_id: 'grandparent-1',
      }); // parent is already a child

      await expect(
        service.create({ name: 'Deep', parent_id: 'sub-1' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ── update ────────────────────────────────────────────────────────────

  describe('update', () => {
    const existingCategory = {
      id: 'cat-1',
      name: 'Engine',
      description: null,
      sort_order: 0,
      parent_id: null,
      default_hourly_rate: null,
      is_active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    it('updates a category name successfully', async () => {
      mockPrisma.laborCategory.findFirst
        .mockResolvedValueOnce(existingCategory) // category exists
        .mockResolvedValueOnce(null) // new name is unique
        .mockResolvedValueOnce({
        ...existingCategory,
        name: 'Engine Updated',
      });
      mockPrisma.laborCategory.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.update('cat-1', { name: 'Engine Updated' });

      expect(result.name).toBe('Engine Updated');
    });

    it('preserves 0 as a valid default_hourly_rate on update', async () => {
      mockPrisma.laborCategory.findFirst
        .mockResolvedValueOnce(existingCategory)
        .mockResolvedValueOnce({
        ...existingCategory,
        default_hourly_rate: 0,
      });
      mockPrisma.laborCategory.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.update('cat-1', { default_hourly_rate: 0 });

      expect(result.default_hourly_rate).toBe(0);
    });

    it('throws NotFoundException when category does not exist', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValue(null);

      await expect(service.update('missing', { name: 'New' })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ConflictException when new name already taken', async () => {
      mockPrisma.laborCategory.findFirst
        .mockResolvedValueOnce(existingCategory) // category exists
        .mockResolvedValueOnce({ id: 'other-cat' }); // name taken

      await expect(
        service.update('cat-1', { name: 'Taken Name' }),
      ).rejects.toThrow(ConflictException);
    });

    it('maps Prisma P2002 to ConflictException on concurrent duplicate (update)', async () => {
      mockPrisma.laborCategory.findFirst
        .mockResolvedValueOnce(existingCategory)
        .mockResolvedValueOnce(null); // name appears unique
      const p2002 = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint',
        {
          code: 'P2002',
          clientVersion: '0',
        },
      );
      mockPrisma.laborCategory.updateMany.mockRejectedValue(p2002);

      await expect(
        service.update('cat-1', { name: 'Race Condition' }),
      ).rejects.toThrow(ConflictException);
    });

    it('throws BadRequestException when setting parent_id to self', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce(
        existingCategory,
      );

      await expect(
        service.update('cat-1', { parent_id: 'cat-1' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when new parent_id does not exist', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce(
        existingCategory,
      ); // category exists
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce(null); // parent not found

      await expect(
        service.update('cat-1', {
          parent_id: '00000000-0000-0000-0000-000000000001',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when new parent is a subcategory (depth > 2)', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce(
        existingCategory,
      ); // category exists
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce({
        id: 'sub',
        parent_id: 'grandparent',
      }); // parent is itself a child

      await expect(
        service.update('cat-1', { parent_id: 'sub' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when re-parenting a category that already has children (depth-3 guard)', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce(
        existingCategory,
      ); // category exists
      mockPrisma.laborCategory.findFirst.mockResolvedValueOnce({
        id: 'other-top',
        parent_id: null,
      }); // valid top-level parent
      // category has 2 children
      mockPrisma.laborCategory.count.mockResolvedValue(2);

      await expect(
        service.update('cat-1', { parent_id: 'other-top' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('does not re-check name uniqueness when name is unchanged', async () => {
      mockPrisma.laborCategory.findFirst
        .mockResolvedValueOnce(existingCategory)
        .mockResolvedValueOnce({
        ...existingCategory,
        sort_order: 5,
      });
      mockPrisma.laborCategory.updateMany.mockResolvedValue({ count: 1 });

      await service.update('cat-1', { name: 'Engine', sort_order: 5 });

      expect(mockPrisma.laborCategory.findFirst).toHaveBeenCalledTimes(2);
    });

    it('updates default_hourly_rate when provided in dto', async () => {
      mockPrisma.laborCategory.findFirst
        .mockResolvedValueOnce(existingCategory)
        .mockResolvedValueOnce({
          ...existingCategory,
          default_hourly_rate: 150,
        });
      mockPrisma.laborCategory.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.update('cat-1', { default_hourly_rate: 150 });

      expect(mockPrisma.laborCategory.updateMany).toHaveBeenCalledWith({
        where: { id: 'cat-1', tenant_id: 'tenant-1' },
        data: expect.objectContaining({ default_hourly_rate: 150 }),
      });
      expect(result.default_hourly_rate).toBe(150);
    });

    it('clears default_hourly_rate when explicitly set to null', async () => {
      mockPrisma.laborCategory.findFirst
        .mockResolvedValueOnce({
          ...existingCategory,
          default_hourly_rate: 120,
        })
        .mockResolvedValueOnce({
          ...existingCategory,
          default_hourly_rate: null,
        });
      mockPrisma.laborCategory.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.update('cat-1', { default_hourly_rate: null });

      expect(mockPrisma.laborCategory.updateMany).toHaveBeenCalledWith({
        where: { id: 'cat-1', tenant_id: 'tenant-1' },
        data: expect.objectContaining({ default_hourly_rate: null }),
      });
      expect(result.default_hourly_rate).toBeNull();
    });
  });

  // ── remove ────────────────────────────────────────────────────────────

  describe('remove', () => {
    const existingCategory = {
      id: 'cat-1',
      name: 'Engine',
      description: null,
      sort_order: 0,
      parent_id: null,
      default_hourly_rate: null,
      is_active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    it('deletes a category with no children and no operations', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValue(existingCategory);
      mockPrisma.laborCategory.count.mockResolvedValue(0);
      mockPrisma.laborOperation.count.mockResolvedValue(0);
      mockPrisma.laborCategory.deleteMany.mockResolvedValue({
        id: 'cat-1',
        count: 1,
      });

      const result = await service.remove('cat-1');

      expect(result.id).toBe('cat-1');
      expect(mockPrisma.laborCategory.deleteMany).toHaveBeenCalledWith({
        where: { id: 'cat-1', tenant_id: 'tenant-1' },
      });
    });

    it('preserves 0 as a valid default_hourly_rate on delete result', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValue({
        ...existingCategory,
        default_hourly_rate: 0,
      });
      mockPrisma.laborCategory.count.mockResolvedValue(0);
      mockPrisma.laborOperation.count.mockResolvedValue(0);
      mockPrisma.laborCategory.deleteMany.mockResolvedValue({
        ...existingCategory,
        count: 1,
        default_hourly_rate: 0,
      });

      const result = await service.remove('cat-1');

      expect(result.default_hourly_rate).toBe(0);
    });

    it('throws NotFoundException when category does not exist', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValue(null);

      await expect(service.remove('missing')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ConflictException when child categories exist', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValue(existingCategory);
      mockPrisma.laborCategory.count.mockResolvedValue(2); // has children

      await expect(service.remove('cat-1')).rejects.toThrow(ConflictException);
      expect(mockPrisma.laborCategory.deleteMany).not.toHaveBeenCalled();
    });

    it('throws ConflictException when labor operations reference the category', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValue(existingCategory);
      mockPrisma.laborCategory.count.mockResolvedValue(0); // no children
      mockPrisma.laborOperation.count.mockResolvedValue(3); // has operations

      await expect(service.remove('cat-1')).rejects.toThrow(ConflictException);
      expect(mockPrisma.laborCategory.deleteMany).not.toHaveBeenCalled();
    });

    it('throws ConflictException when category is default for catalog provider settings', async () => {
      mockPrisma.laborCategory.findFirst.mockResolvedValue(existingCategory);
      mockPrisma.laborCategory.count.mockResolvedValue(0);
      mockPrisma.laborOperation.count.mockResolvedValue(0);
      mockPrisma.catalogProviderSettings.count.mockResolvedValue(1);

      await expect(service.remove('cat-1')).rejects.toThrow(ConflictException);
      expect(mockPrisma.laborCategory.deleteMany).not.toHaveBeenCalled();
    });
  });
});
