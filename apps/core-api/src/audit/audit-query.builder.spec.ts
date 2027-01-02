import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { AuditActorType, AuditLogAction } from '@prisma/client';
import {
  AuditQueryBuilder,
  mapAuditLogRecordToDto,
  redactAuditResponseValue,
} from './audit-query.builder.js';

describe('AuditQueryBuilder', () => {
  const tenantId = 'tenant-xyz';

  describe('resolvePagination', () => {
    it('should use default page and limit when not provided', () => {
      const result = AuditQueryBuilder.resolvePagination();
      expect(result).toEqual({
        page: 1,
        limit: 20,
        skip: 0,
        take: 20,
      });
    });

    it('should use default page and limit when zero or negative values are provided', () => {
      const result = AuditQueryBuilder.resolvePagination(0, -5);
      expect(result).toEqual({
        page: 1,
        limit: 20,
        skip: 0,
        take: 20,
      });
    });

    it('should correctly calculate skip and take for custom page and limit', () => {
      const result = AuditQueryBuilder.resolvePagination(3, 15);
      expect(result).toEqual({
        page: 3,
        limit: 15,
        skip: 30,
        take: 15,
      });
    });
  });

  describe('buildWhere / computeWhere', () => {
    it('should always enforce tenant isolation in base where clause', () => {
      const where = AuditQueryBuilder.buildWhere(tenantId, {});
      expect(where).toEqual({
        tenant_id: tenantId,
      });
    });

    it('should match computeWhere with buildWhere', () => {
      const query = { entityType: 'Customer' };
      const where1 = AuditQueryBuilder.buildWhere(tenantId, query);
      const where2 = AuditQueryBuilder.computeWhere(tenantId, query);
      expect(where1).toEqual(where2);
    });

    it('should apply entityType filter', () => {
      const where = AuditQueryBuilder.buildWhere(tenantId, {
        entityType: 'Invoice',
      });
      expect(where.entity_type).toBe('Invoice');
    });

    it('should match every stored spelling of an aliased entity type', () => {
      const where = AuditQueryBuilder.buildWhere(tenantId, {
        entityType: 'CatalogItem',
      });
      expect(where.entity_type).toEqual({
        in: ['CatalogItem', 'CATALOG_ITEM'],
      });
      expect(where.tenant_id).toBe(tenantId);
    });

    it('should apply entityId filter', () => {
      const where = AuditQueryBuilder.buildWhere(tenantId, {
        entityId: 'vehicle-123',
      });
      expect(where.entity_id).toBe('vehicle-123');
    });

    it('should apply action filter', () => {
      const where = AuditQueryBuilder.buildWhere(tenantId, {
        action: AuditLogAction.CREATE,
      });
      expect(where.action).toBe(AuditLogAction.CREATE);
    });

    it('should apply actorUserId filter', () => {
      const where = AuditQueryBuilder.buildWhere(tenantId, {
        actorUserId: 'user-abc',
      });
      expect(where.actor_user_id).toBe('user-abc');
    });

    it('should apply startDate only', () => {
      const startDate = '2026-08-01T00:00:00Z';
      const where = AuditQueryBuilder.buildWhere(tenantId, { startDate });
      expect(where.occurred_at).toEqual({
        gte: new Date(startDate),
      });
    });

    it('should apply endDate only', () => {
      const endDate = '2026-08-31T23:59:59Z';
      const where = AuditQueryBuilder.buildWhere(tenantId, { endDate });
      expect(where.occurred_at).toEqual({
        lte: new Date(endDate),
      });
    });

    it('should apply both startDate and endDate', () => {
      const startDate = '2026-08-01T00:00:00Z';
      const endDate = '2026-08-31T23:59:59Z';
      const where = AuditQueryBuilder.buildWhere(tenantId, {
        startDate,
        endDate,
      });
      expect(where.occurred_at).toEqual({
        gte: new Date(startDate),
        lte: new Date(endDate),
      });
    });

    it('should apply search term to entity_type, entity_id, entity_label, and request_id insensitive contains', () => {
      const where = AuditQueryBuilder.buildWhere(tenantId, {
        search: '  term123  ',
      });
      expect(where.OR).toEqual([
        { entity_type: { contains: 'term123', mode: 'insensitive' } },
        { entity_id: { contains: 'term123', mode: 'insensitive' } },
        { entity_label: { contains: 'term123', mode: 'insensitive' } },
        { request_id: { contains: 'term123', mode: 'insensitive' } },
      ]);
    });

    it('adds actor user ids matched by name to the search, never an email column', () => {
      const where = AuditQueryBuilder.buildWhere(
        tenantId,
        { search: 'anna' },
        [],
        ['user-1'],
      );
      expect(where.OR).toContainEqual({ actor_user_id: { in: ['user-1'] } });
      expect(JSON.stringify(where)).not.toContain('actor_email');
    });

    it('should ignore empty or whitespace-only search term', () => {
      const whereEmpty = AuditQueryBuilder.buildWhere(tenantId, { search: '' });
      expect(whereEmpty.OR).toBeUndefined();

      const whereWhitespace = AuditQueryBuilder.buildWhere(tenantId, {
        search: '    ',
      });
      expect(whereWhitespace.OR).toBeUndefined();
    });

    it('should combine all filters correctly', () => {
      const where = AuditQueryBuilder.buildWhere(tenantId, {
        entityType: 'SalesOrder',
        entityId: 'so-1',
        action: AuditLogAction.UPDATE,
        actorUserId: 'usr-99',
        startDate: '2026-01-01T00:00:00Z',
        endDate: '2026-01-31T23:59:59Z',
        search: 'keyword',
      });

      expect(where).toEqual({
        tenant_id: tenantId,
        entity_type: 'SalesOrder',
        entity_id: 'so-1',
        action: AuditLogAction.UPDATE,
        actor_user_id: 'usr-99',
        occurred_at: {
          gte: new Date('2026-01-01T00:00:00Z'),
          lte: new Date('2026-01-31T23:59:59Z'),
        },
        OR: [
          { entity_type: { contains: 'keyword', mode: 'insensitive' } },
          { entity_id: { contains: 'keyword', mode: 'insensitive' } },
          { entity_label: { contains: 'keyword', mode: 'insensitive' } },
          { request_id: { contains: 'keyword', mode: 'insensitive' } },
        ],
      });
    });
  });

  describe('buildDateFilter', () => {
    it('should return undefined when neither startDate nor endDate is provided', () => {
      expect(AuditQueryBuilder.buildDateFilter()).toBeUndefined();
      expect(
        AuditQueryBuilder.buildDateFilter(undefined, undefined),
      ).toBeUndefined();
    });

    it('should parse date-only and full timestamps', () => {
      expect(
        AuditQueryBuilder.buildDateFilter(
          '2026-12-05',
          '2026-12-05T10:00:00.000Z',
        ),
      ).toEqual({
        gte: new Date('2026-12-05T00:00:00.000Z'),
        lte: new Date('2026-12-05T10:00:00.000Z'),
      });
    });

    it('should throw BadRequestException for unparsable startDate', () => {
      expect(() => AuditQueryBuilder.buildDateFilter('2026-W01')).toThrow(
        BadRequestException,
      );
      expect(() => AuditQueryBuilder.buildDateFilter('2026-W01')).toThrow(
        /startDate/,
      );
    });

    it('should throw BadRequestException for unparsable endDate', () => {
      expect(() =>
        AuditQueryBuilder.buildDateFilter(undefined, '2026-340'),
      ).toThrow(/endDate/);
    });
  });

  describe('buildSearchFilter', () => {
    it('should return undefined when search is undefined or blank', () => {
      expect(AuditQueryBuilder.buildSearchFilter()).toBeUndefined();
      expect(AuditQueryBuilder.buildSearchFilter('  ')).toBeUndefined();
    });
  });

  describe('buildOrderBy', () => {
    it('should return default ordering by occurred_at desc with id desc as unique tie-breaker', () => {
      expect(AuditQueryBuilder.buildOrderBy()).toEqual([
        { occurred_at: 'desc' },
        { id: 'desc' },
      ]);
    });
  });

  describe('buildOrderBy with sort params', () => {
    it('maps the sort field to its column and keeps id as tie-breaker', () => {
      expect(
        AuditQueryBuilder.buildOrderBy({
          sortField: 'entityType',
          sortDirection: 'asc',
        }),
      ).toEqual([{ entity_type: 'asc' }, { id: 'asc' }]);
      expect(AuditQueryBuilder.buildOrderBy({ sortField: 'action' })).toEqual([
        { action: 'desc' },
        { id: 'desc' },
      ]);
    });
  });

  describe('redactAuditResponseValue', () => {
    it('should handle null and undefined', () => {
      expect(redactAuditResponseValue(null, 'before')).toEqual({
        value: null,
        redactedPaths: [],
      });
      expect(redactAuditResponseValue(undefined, 'after')).toEqual({
        value: null,
        redactedPaths: [],
      });
    });

    it('should redact sensitive keys and prefix paths', () => {
      const input = {
        name: 'John',
        password: 'secret-password',
        identity_resolution_token: 'secret-id-token',
      };
      const result = redactAuditResponseValue(input, 'before');
      expect(result.value).toEqual({
        name: 'John',
        password: '[REDACTED]',
      });
      expect(result.redactedPaths).toEqual([
        'before.identity_resolution_token',
        'before.password',
      ]);
    });
  });

  describe('mapRecordToDto', () => {
    const sampleRecord = {
      id: 'log-1',
      tenant_id: 'tenant-123',
      entity_type: 'Invoice',
      entity_id: 'inv-456',
      entity_label: 'RE-2026-0007',
      action: AuditLogAction.UPDATE,
      actor_user_id: 'user-789',
      actor_email: null,
      actor_role: 'ACCOUNTANT',
      actor_type: AuditActorType.USER,
      request_id: 'req-abc',
      source: 'WEB',
      ip_address: '192.168.1.1',
      user_agent: 'Chrome',
      before: { total: 100 },
      after: { total: 150 },
      diff: { total: { before: 100, after: 150 } },
      changed_fields: ['total'],
      redacted_fields: ['prior_secret'],
      occurred_at: new Date('2026-09-01T12:00:00Z'),
      chain_index: 1,
      prev_hash: null,
      hash: 'h1',
    };

    it('should format an audit log record into AuditLogResponseDto', () => {
      const dto = AuditQueryBuilder.mapRecordToDto(sampleRecord);
      expect(dto).toEqual({
        id: 'log-1',
        tenantId: 'tenant-123',
        entityType: 'Invoice',
        entityId: 'inv-456',
        entityLabel: 'RE-2026-0007',
        action: AuditLogAction.UPDATE,
        actorUserId: 'user-789',
        actorName: null,
        actorRole: 'ACCOUNTANT',
        actorType: AuditActorType.USER,
        requestId: 'req-abc',
        source: 'WEB',
        ipAddress: '192.168.1.1',
        userAgent: 'Chrome',
        before: { total: 100 },
        after: { total: 150 },
        diff: { total: { before: 100, after: 150 } },
        changedFields: ['total'],
        redactedFields: ['prior_secret'],
        occurredAt: new Date('2026-09-01T12:00:00Z'),
      });
    });

    it('should handle non-array changed_fields and redacted_fields', () => {
      const dto = mapAuditLogRecordToDto({
        ...sampleRecord,
        changed_fields: null,
        redacted_fields: null,
      });
      expect(dto.changedFields).toBeNull();
      expect(dto.redactedFields).toEqual([]);
    });
  });

  describe('buildPaginatedResponse', () => {
    it('should build paginated response correctly when records exist', () => {
      const sampleRecord = {
        id: 'log-1',
        tenant_id: 'tenant-123',
        entity_type: 'Invoice',
        entity_id: 'inv-456',
        entity_label: null,
        action: AuditLogAction.CREATE,
        actor_user_id: null,
        actor_email: null,
        actor_role: null,
        actor_type: AuditActorType.SYSTEM,
        request_id: null,
        source: null,
        ip_address: null,
        user_agent: null,
        before: null,
        after: { id: 'inv-456' },
        diff: null,
        changed_fields: null,
        redacted_fields: null,
        occurred_at: new Date('2026-09-01T12:00:00Z'),
        chain_index: null,
        prev_hash: null,
        hash: null,
      };

      const pagination = {
        page: 2,
        limit: 10,
        skip: 10,
        take: 10,
      };

      const response = AuditQueryBuilder.buildPaginatedResponse(
        [sampleRecord],
        25,
        pagination,
      );

      expect(response.data).toHaveLength(1);
      expect(response.data[0].id).toBe('log-1');
      expect(response.meta).toEqual({
        total: 25,
        page: 2,
        limit: 10,
        totalPages: 3,
      });
    });

    it('should set totalPages to 1 when total is 0', () => {
      const pagination = {
        page: 1,
        limit: 20,
        skip: 0,
        take: 20,
      };

      const response = AuditQueryBuilder.buildPaginatedResponse(
        [],
        0,
        pagination,
      );
      expect(response.data).toEqual([]);
      expect(response.meta).toEqual({
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
    });
  });
});
