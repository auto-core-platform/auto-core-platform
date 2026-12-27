import { Injectable, Optional } from '@nestjs/common';
import {
  CustomFieldEntity,
  ImportEntityType,
  type Prisma,
} from '@prisma/client';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { mayReadCustomFields } from '../custom-fields/custom-field-read-access.js';
import {
  cappedCustomerListCount,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import { buildCustomFieldSearchClauses } from '../custom-fields/custom-field-search.js';
import {
  assertNoCustomFieldFiltersInOffsetMode,
  buildCustomFieldListFilters,
} from '../custom-fields/custom-field-list-filter.js';
import { CustomFieldsService } from '../custom-fields/custom-fields.service.js';
import {
  attachLegacyIds,
  findExternalEntityIds,
} from '../import/import-external-id.store.js';
import {
  CUSTOMER_CURSOR_ENDPOINT,
  assertNoCustomerOffsetParams,
  customerListFilterContext,
  resolveCustomerCursorLimit,
  resolveCustomerCursorSort,
  type CustomerCursorQuery,
} from './customer-list-cursor.js';

import { buildRestrictedWhere } from './customer-legacy-restriction.js';
import { buildCustomerSearchWhere } from './customer-search-where.js';
import { buildPrivacyStaleWhere } from './customer-privacy-stale-filter.js';
import { ADVERTISING_BLOCKED_WHERE } from './customer-advertising-block-filter.js';

function buildCustomerListWhere(
  tenantId: string,
  query: Pick<
    CustomerCursorQuery,
    'search' | 'type' | 'restricted' | 'privacy_stale'
  >,
  legacyEntityIds: string[],
  customSearch: Prisma.CustomerWhereInput[],
): Prisma.CustomerWhereInput {
  const base: Prisma.CustomerWhereInput = {
    tenant_id: tenantId,
    is_walk_in: false,
    ...buildRestrictedWhere(query.restricted),
    ...(query.type ? { type: query.type } : {}),
  };
  if (!query.search) {
    return base;
  }
  return {
    ...base,
    ...buildCustomerSearchWhere(
      tenantId,
      query.search,
      legacyEntityIds,
      customSearch,
    ),
  };
}

function advertisingBlockedFilters(
  query: Pick<CustomerCursorQuery, 'advertising_blocked'>,
): Prisma.CustomerWhereInput[] {
  return query.advertising_blocked === 'true'
    ? [ADVERTISING_BLOCKED_WHERE]
    : [];
}

function maskCustomerCustomFieldsWithDefs<
  T extends { custom_fields?: unknown },
>(
  customFields: CustomFieldsService | undefined,
  customer: T,
  activeDefs: ReadonlyArray<{ key: string }> | null,
): T {
  if (!customFields || activeDefs === null) {
    const rest = { ...customer };
    delete rest.custom_fields;
    return rest;
  }
  const visible = customFields.projectVisibleCustomFieldsWithDefs(
    customer.custom_fields,
    activeDefs,
  );
  if (visible === undefined) {
    const rest = { ...customer };
    delete rest.custom_fields;
    return rest;
  }
  return { ...customer, custom_fields: visible };
}

/**
 * Cursor list and capped count of the customer list (ADR-0035), both behind the Scope Context
 * (ADR-0038). The offset list stays in {@link CustomerService.findAll}.
 */
@Injectable()
export class CustomerListService {
  constructor(
    private readonly scopeContext: ScopeContextSnapshotService,
    private readonly tenantContext: TenantContextService,
    @Optional() private readonly customFields?: CustomFieldsService,
  ) {}

  /** The search matches custom fields only for callers who may read them. */
  private customSearchClauses(
    activeDefs: Parameters<typeof buildCustomFieldSearchClauses>[0],
    search: string | undefined,
  ): Prisma.CustomerWhereInput[] {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    return mayReadCustomFields(role)
      ? buildCustomFieldSearchClauses(activeDefs, search)
      : [];
  }

  async assertNoOffsetCustomFieldFilters(
    customFields?: URLSearchParams,
  ): Promise<void> {
    if (!this.customFields || !customFields?.size) return;
    const activeDefs = await this.customFields.loadVisibilityDefs(
      CustomFieldEntity.CUSTOMER,
    );
    assertNoCustomFieldFiltersInOffsetMode(activeDefs, customFields);
  }

  async findAllWithCursor(
    query: CustomerCursorQuery,
    scopeContextHeader: string | undefined,
    customFields?: URLSearchParams,
  ) {
    const activeDefs = this.customFields
      ? await this.customFields.loadVisibilityDefs(CustomFieldEntity.CUSTOMER)
      : null;
    const pageResult = await this.scopeContext.read(
      scopeContextHeader,
      { id: 'CustomerController.findAll', scope: 'tenant' },
      async ({ tx, tenantId, siteId, scopeContextDigest }) => {
        assertNoCustomerOffsetParams(query);
        const customFilters = buildCustomFieldListFilters(
          activeDefs,
          customFields,
        );
        const { field, direction, config } = resolveCustomerCursorSort(
          query.sortField,
          query.sortDirection,
        );
        const legacyEntityIds = query.search
          ? await findExternalEntityIds(tx, {
              tenantId,
              entityType: ImportEntityType.CUSTOMER,
              externalId: query.search,
            })
          : [];
        const privacyStale =
          query.privacy_stale === 'true'
            ? await buildPrivacyStaleWhere(tx, tenantId)
            : undefined;
        const result = await fetchKeysetListPage(
          {
            endpoint: CUSTOMER_CURSOR_ENDPOINT,
            tenantId,
            siteId,
            scopeContextDigest,
            filterHashInput: {
              ...customerListFilterContext(query),
              ...(customFilters.length ? { customFilters } : {}),
            },
            sortField: field,
            sortDirection: direction,
            sortConfig: config,
            cursor: query.cursor,
            limit: resolveCustomerCursorLimit(query.limit),
            baseWhere: {
              ...buildCustomerListWhere(
                tenantId,
                query,
                legacyEntityIds,
                this.customSearchClauses(activeDefs, query.search),
              ),
              AND: [
                ...customFilters,
                ...(privacyStale ? [privacyStale] : []),
                ...advertisingBlockedFilters(query),
              ],
            },
          },
          {
            findMany: (where, orderBy, take) =>
              tx.customer.findMany({
                where: { AND: [where, { tenant_id: tenantId }] },
                orderBy,
                take,
              }),
            mapRow: (customer) => customer,
            readSortValue: (customer, prismaField) =>
              customer[prismaField as keyof typeof customer],
          },
        );
        return {
          ...result,
          data: await attachLegacyIds(
            tx,
            { tenantId, entityType: ImportEntityType.CUSTOMER },
            result.data,
          ),
        };
      },
    );
    return {
      ...pageResult,
      data: pageResult.data.map((row) =>
        maskCustomerCustomFieldsWithDefs(this.customFields, row, activeDefs),
      ),
    };
  }

  /** Same resolver as the list, no keyset and no sort (ADR-0035 §5). */
  async cappedListCount(
    query: Pick<
      CustomerCursorQuery,
      'search' | 'type' | 'restricted' | 'privacy_stale' | 'advertising_blocked'
    >,
    scopeContextHeader: string | undefined,
    customFields?: URLSearchParams,
  ) {
    const activeDefs =
      this.customFields && (customFields?.size || query.search)
        ? await this.customFields.loadVisibilityDefs(CustomFieldEntity.CUSTOMER)
        : null;
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'CustomerController.cappedCount', scope: 'tenant' },
      async ({ tx, tenantId }) => {
        const legacyEntityIds = query.search
          ? await findExternalEntityIds(tx, {
              tenantId,
              entityType: ImportEntityType.CUSTOMER,
              externalId: query.search,
            })
          : [];
        const privacyStale =
          query.privacy_stale === 'true'
            ? await buildPrivacyStaleWhere(tx, tenantId)
            : undefined;
        return cappedCustomerListCount(tx, {
          ...buildCustomerListWhere(
            tenantId,
            query,
            legacyEntityIds,
            this.customSearchClauses(activeDefs, query.search),
          ),
          AND: [
            ...buildCustomFieldListFilters(activeDefs, customFields),
            ...(privacyStale ? [privacyStale] : []),
            ...advertisingBlockedFilters(query),
          ],
        });
      },
    );
  }
}
