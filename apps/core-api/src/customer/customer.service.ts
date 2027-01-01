import { isCollectiveBillingEnabled } from './collective-billing.flag.js';
import { assertNotWalkInCustomer } from './walk-in-customer.js';
import { lookupCustomerDuplicates } from './customer-duplicate-lookup.js';
import type { CustomerDuplicateCheckQueryDto } from './dto/customer-duplicate-check.dto.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  CustomerBlockLevel,
  CustomFieldEntity,
  ImportEntityType,
} from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { CustomFieldsService } from '../custom-fields/custom-fields.service.js';
import { omitCustomFields } from '../custom-fields/custom-fields.validation.js';
import {
  attachLegacyIds,
  findExternalEntityIds,
} from '../import/import-external-id.store.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { resolveHistoryPagination } from '../common/utils/history-pagination.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CUSTOMER_CREATE_IDEMPOTENCY_SCOPE } from './customer-create-idempotency.service.js';
import {
  buildCustomerDetailInclude,
  buildOpenSalesOrdersArgs,
  buildOpenWorkshopOrdersArgs,
} from './customer-detail.query.js';
import { projectCustomerDetail } from './customer-detail.projection.js';
import { CreateCustomerDto } from './dto/create-customer.dto.js';
import { UpdateCustomerDto } from './dto/update-customer.dto.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertCustomerFullNameOnUpdate,
  assertCustomerFullNamePresent,
} from './customer-name.validation.js';
import {
  assertCustomerVatIdFormat,
  normalizeCustomerVatId,
} from './customer-vat-id.validation.js';
import { assertDefaultBillToWrite } from './customer-bill-to.helpers.js';
import {
  assertCustomerPriceGroupWrite,
  assertPartsPriceGroupWrite,
  newCustomerPartsPriceGroup,
} from './customer-price-group.helpers.js';
import { withPhoneDigits } from './customer-phone.util.js';
import {
  customerPhoneWriteColumns,
  phoneListForConflict,
  type CustomerPhoneWrite,
} from './customer-phone-write.js';
import {
  REVEAL_CUSTOMER_PHONES,
  withoutHiddenPhoneColumns,
} from './customer-phones.js';
import {
  assertNoCustomerFieldConflict,
  customerHistoryWrite,
} from './customer-field-changes.js';
import { lockSingleTenantTableRow } from '../purchase/purchase-lock.helpers.js';
import { customerNotFound } from './customer-not-found.js';
import {
  assertCustomerAddressOnUpdate,
  assertCustomerZipForCountry,
} from './customer-address.validation.js';
import { customerCountry } from './customer-company-country.js';
import { buildCustomerUpdateData } from './customer-update-data.js';
import {
  assertCanChangeCustomerPaymentTerms,
  withImpliedPaymentMode,
  withoutUnpermittedPaymentTerms,
} from './customer-payment-terms.access.js';
import type { UpdateCustomerPaymentTermsDto } from './dto/update-customer-payment-terms.dto.js';
import type { UpdateCustomerCollectiveBillingDto } from './dto/update-customer-collective-billing.dto.js';
import {
  assertCanEditCustomerBlock,
  resolveCustomerBlockUpdate,
} from './customer-block.helpers.js';
import {
  assertCanLiftLegacyRestriction,
  buildRestrictedWhere,
  liftCustomerLegacyRestrictionIfPresent,
  type CustomerRestrictedFilter,
} from './customer-legacy-restriction.js';
import { buildCustomerSearchWhere } from './customer-search-where.js';
import { queryPickerCustomers } from './customer-picker-search.js';
import { buildOffsetExtraFilters } from './customer-advertising-block-filter.js';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';
import { assertCustomerNotErased } from './customer-erased.js';

const CUSTOMER_HAS_ACTIVE_REFERENCES_CODE = 'CUSTOMER_HAS_ACTIVE_REFERENCES';
const CUSTOMER_HAS_VEHICLES_CODE = 'CUSTOMER_HAS_VEHICLES';
const CUSTOMER_HAS_VEHICLE_PARTIES_CODE = 'CUSTOMER_HAS_VEHICLE_PARTIES';
const CUSTOMER_IS_BILL_TO_CODE = 'CUSTOMER_IS_BILL_TO';
const CUSTOMER_RETENTION_BLOCKS_DELETE_CODE =
  'CUSTOMER_RETENTION_BLOCKS_DELETE';
const CUSTOMER_IS_COST_BEARER_PAYER_CODE = 'CUSTOMER_IS_COST_BEARER_PAYER';
const CUSTOMER_HAS_SIGNATURE_PROOF_CODE = 'CUSTOMER_HAS_SIGNATURE_PROOF';

function isPrismaCustomerQuery(
  params: unknown,
): params is Prisma.CustomerFindManyArgs {
  if (!params || typeof params !== 'object') {
    return false;
  }
  const query = params as Record<string, unknown>;
  return [query.where, query.orderBy, query.skip].some(
    (field) => field !== undefined,
  );
}

function buildOffsetCustomerWhere(
  tenantId: string,
  search: string | undefined,
  legacyEntityIds: string[],
  restricted?: CustomerRestrictedFilter,
): Prisma.CustomerWhereInput {
  const base = {
    tenant_id: tenantId,
    is_walk_in: false,
    ...buildRestrictedWhere(restricted),
  };
  return search
    ? {
        ...base,
        ...buildCustomerSearchWhere(tenantId, search, legacyEntityIds),
      }
    : base;
}

async function queryTenantCustomers(
  prisma: PrismaService,
  tenantId: string,
  params: Prisma.CustomerFindManyArgs,
) {
  const where: Prisma.CustomerWhereInput = {
    ...(params.where ?? {}),
    tenant_id: tenantId,
  };
  const [data, total] = await Promise.all([
    prisma.customer.findMany({
      ...params,
      where,
      orderBy: withIdTieBreak(params.orderBy),
    }),
    prisma.customer.count({ where }),
  ]);
  return {
    data: await attachLegacyIds(
      prisma,
      { tenantId, entityType: ImportEntityType.CUSTOMER },
      data,
    ),
    total,
  };
}

/** The offset list; with a picker search term it is ranked and carries plates and suggestions. */
async function queryOffsetCustomers(
  prisma: PrismaService,
  tenantId: string,
  query: Prisma.CustomerFindManyArgs,
  picker: {
    search?: string;
    restricted?: CustomerRestrictedFilter;
    extraFilters: Prisma.CustomerWhereInput[];
  },
) {
  if (!picker.search) {
    return queryTenantCustomers(prisma, tenantId, query);
  }
  const result = await queryPickerCustomers(prisma, {
    tenantId,
    search: picker.search,
    where: query.where ?? {},
    filters: {
      AND: [buildRestrictedWhere(picker.restricted), ...picker.extraFilters],
    },
    orderBy: withIdTieBreak(query.orderBy),
    skip: query.skip ?? 0,
    take: query.take ?? CUSTOMER_FIND_ALL_MAX_TAKE,
  });
  return {
    ...result,
    data: await attachLegacyIds(
      prisma,
      { tenantId, entityType: ImportEntityType.CUSTOMER },
      result.data,
    ),
  };
}

/**
 * Every model with a required foreign key on `customers` and how `remove` deals with it. The schema guard spec
 * fails when a new table joins this list without being handled (AUT-2817).
 */
export const CUSTOMER_DELETE_REFERENCE_MODELS = [
  'CostBearerPayer',
  'CustomerAdvance',
  'CustomerCommunicationState',
  'CustomerConsent',
  'CustomerConsentUnsubscribeToken',
  'CustomerContactPoint',
  'CustomerDunningBlock',
  'CustomerNote',
  'CustomerPrivacyNoticeReceipt',
  'DunningNotice',
  'Invoice',
  'LegacyDocument',
  'LoanerBooking',
  'SalesDelivery',
  'SalesOrder',
  'SignatureRequest',
  'StaffTask',
  'TyreSet',
  'VehicleDeposit',
  'VehicleOrder',
  'VehicleOrderCustomerChange',
  'VehicleOrderDocument',
  'VehicleParty',
  'VehicleSale',
  'VehicleSaleFinancing',
  'VehicleTestDrive',
  'WorkshopOrder',
  'WorkshopTask',
] as const;

/**
 * A signature request that carries no proof: a privacy declaration that was never signed and holds no evidence or
 * legal hold. Deleting the customer ends these (AUT-2817); everything else blocks the delete.
 */
const signatureRequestDeletableWhere: Prisma.SignatureRequestWhereInput = {
  kind: 'CUSTOMER_PRIVACY_DECLARATION',
  status: { not: 'SIGNED' },
  signed_at: null,
  late_signature_at: null,
  signed_pdf_key: null,
  evidence_key: null,
  legal_hold: false,
};

async function deleteUnsignedSignatureRequests(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
) {
  const where: Prisma.SignatureRequestWhereInput = {
    tenant_id: tenantId,
    customer_id: customerId,
    ...signatureRequestDeletableWhere,
  };
  const requests = await tx.signatureRequest.findMany({
    where,
    select: { id: true },
  });
  if (requests.length === 0) return;
  const ids = requests.map((request) => request.id);
  await tx.signatureRequest.updateMany({
    where: { tenant_id: tenantId, id: { in: ids } },
    data: { replaces_request_id: null },
  });
  await tx.signatureRequestEvent.deleteMany({
    where: { tenant_id: tenantId, signature_request_id: { in: ids } },
  });
  await tx.signatureRequest.deleteMany({
    where: { tenant_id: tenantId, id: { in: ids } },
  });
}

async function getCustomerReferenceCounts(
  prisma: PrismaService,
  tenantId: string,
  customerId: string,
  now: Date,
) {
  const tenantScoped = { tenant_id: tenantId, customer_id: customerId };

  const [
    salesOrders,
    invoices,
    workshopOrders,
    vehicles,
    vehiclePurchases,
    vehicleSales,
    contactPoints,
    consentEvents,
    vehicleParties,
    retainedNotes,
    billToOrders,
    loanerBookings,
    tyreSets,
    legacyDocuments,
    costBearerPayers,
    signatureProofs,
    privacyReceipts,
    dunningNotices,
    vehicleDeposits,
    customerAdvances,
    payerTasks,
    vehicleOrders,
    approverOrders,
    leasingDrives,
    billToSalesOrders,
    testDrives,
    salesDeliveries,
  ] = await Promise.all([
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.salesOrder.count({ where: tenantScoped }),
    prisma.invoice.count({ where: tenantScoped }),
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.workshopOrder.count({ where: tenantScoped }),
    prisma.vehicle.count({ where: tenantScoped }),
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.vehiclePurchase.count({ where: tenantScoped }),
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.vehicleSale.count({ where: tenantScoped }),
    prisma.customerContactPoint.count({ where: tenantScoped }),
    prisma.customerConsent.count({ where: tenantScoped }),
    prisma.vehicleParty.count({ where: tenantScoped }),
    prisma.customerNote.count({
      where: {
        ...tenantScoped,
        deleted_at: null,
        retain_until: { gte: now },
      },
    }),
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.workshopOrder.count({
      where: {
        tenant_id: tenantId,
        bill_to_customer_id: customerId,
      },
    }),
    prisma.loanerBooking.count({ where: tenantScoped }),
    prisma.tyreSet.count({ where: tenantScoped }),
    prisma.legacyDocument.count({
      where: {
        tenant_id: tenantId,
        OR: [{ customer_id: customerId }, { bill_to_customer_id: customerId }],
      },
    }),
    prisma.costBearerPayer.count({
      where: { tenant_id: tenantId, payer_customer_id: customerId },
    }),
    prisma.signatureRequest.count({
      where: {
        tenant_id: tenantId,
        customer_id: customerId,
        NOT: signatureRequestDeletableWhere,
      },
    }),
    prisma.customerPrivacyNoticeReceipt.count({ where: tenantScoped }),
    prisma.dunningNotice.count({ where: tenantScoped }),
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.vehicleDeposit.count({ where: tenantScoped }),
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.customerAdvance.count({ where: tenantScoped }),
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.workshopTask.count({
      where: { tenant_id: tenantId, payer_customer_id: customerId },
    }),
    // AUT-4548: orders of the customer, also ones the customer withdrew from (every document has such an entry).
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.vehicleOrder.count({
      where: {
        tenant_id: tenantId,
        OR: [
          { customer_id: customerId },
          { customer_changes: { some: { customer_id: customerId } } },
        ],
      },
    }),
    // AUT-4588: orders that name the customer as approver keep the record, too.
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.workshopOrder.count({
      where: { tenant_id: tenantId, approver_customer_id: customerId },
    }),
    prisma.vehicleSaleFinancing.count({
      where: { tenant_id: tenantId, driver_customer_id: customerId },
    }),
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.salesOrder.count({
      where: { tenant_id: tenantId, bill_to_customer_id: customerId },
    }),
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.vehicleTestDrive.count({ where: tenantScoped }),
    // site-scope-exempt: customer delete blockers are tenant-wide (AUT-1579)
    prisma.salesDelivery.count({
      where: {
        tenant_id: tenantId,
        OR: [
          { customer_id: customerId },
          { recipient_customer_id: customerId },
        ],
      },
    }),
  ]);
  return {
    salesOrders,
    invoices,
    workshopOrders: workshopOrders + approverOrders,
    vehicles,
    vehiclePurchases,
    vehicleSales,
    contactPoints,
    consentEvents,
    vehicleParties,
    retainedNotes,
    billToOrders: billToOrders + billToSalesOrders,
    loanerBookings,
    tyreSets,
    legacyDocuments,
    // AUT-4587: a task that names this customer as payer keeps it, like a payer setting does.
    costBearerPayers: costBearerPayers + payerTasks,
    signatureProofs,
    privacyReceipts,
    dunningNotices,
    vehicleDeposits,
    customerAdvances,
    vehicleOrders,
    leasingDrives,
    testDrives,
    salesDeliveries,
  };
}

/** Upper bound for callers of `findAll` that pass neither `skip` nor `take` (AUT-1581). */
const CUSTOMER_FIND_ALL_MAX_TAKE = 100;

@Injectable()
export class CustomerService {
  constructor(
    private prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    @Optional() private readonly customFields?: CustomFieldsService,
  ) {}

  private maskCustomerCustomFieldsWithDefs<
    T extends { custom_fields?: unknown },
  >(customer: T, activeDefs: ReadonlyArray<{ key: string }> | null): T {
    if (!this.customFields || activeDefs === null) {
      const rest = { ...customer };
      delete rest.custom_fields;
      return rest;
    }
    const visible = this.customFields.projectVisibleCustomFieldsWithDefs(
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

  private async maskCustomerCustomFields<T extends { custom_fields?: unknown }>(
    customer: T,
  ): Promise<T> {
    const activeDefs = this.customFields
      ? await this.customFields.loadVisibilityDefs(CustomFieldEntity.CUSTOMER)
      : null;
    return this.maskCustomerCustomFieldsWithDefs(customer, activeDefs);
  }

  async create(createCustomerDto: CreateCustomerDto) {
    const tenantId = await this.tenantContext.getTenantId();
    if (
      (createCustomerDto.block_level !== undefined &&
        createCustomerDto.block_level !== CustomerBlockLevel.NONE) ||
      createCustomerDto.block_reason !== undefined
    ) {
      assertCanEditCustomerBlock(
        this.tenantContext.getAuthenticatedUser()?.role,
      );
    }
    assertCanChangeCustomerPaymentTerms(
      createCustomerDto,
      {},
      this.tenantContext.getAuthenticatedUser()?.role,
    );
    assertCustomerFullNamePresent(createCustomerDto);
    const country = await customerCountry(
      this.prisma,
      tenantId,
      createCustomerDto.address_country,
    );
    assertCustomerZipForCountry(country, createCustomerDto.address_zip);
    assertCustomerVatIdFormat(country, createCustomerDto.vat_id);
    const normalizedVatId = normalizeCustomerVatId(createCustomerDto.vat_id);
    await assertDefaultBillToWrite(
      this.prisma,
      tenantId,
      undefined,
      createCustomerDto.default_bill_to_customer_id,
    );
    await assertCustomerPriceGroupWrite(
      this.prisma,
      tenantId,
      createCustomerDto.labor_price_group_id,
    );
    const partsPriceGroupId = await newCustomerPartsPriceGroup(
      this.prisma,
      tenantId,
      createCustomerDto.parts_price_group_id,
    );
    const validatedCustomFields =
      createCustomerDto.custom_fields !== undefined && this.customFields
        ? await this.customFields.prepareEntityCustomFieldsWrite(
            CustomFieldEntity.CUSTOMER,
            {},
            createCustomerDto.custom_fields,
          )
        : undefined;

    const restCreateDto = omitCustomFields(createCustomerDto);
    const created = await this.prisma.customer.create({
      data: withPhoneDigits({
        ...restCreateDto,
        parts_price_group_id: partsPriceGroupId,
        // Both names are optional in the DTO; a company customer may have none, the column is NOT NULL.
        first_name: createCustomerDto.first_name ?? '',
        last_name: createCustomerDto.last_name ?? '',
        address_country: country,
        ...(createCustomerDto.vat_id !== undefined
          ? { vat_id: normalizedVatId }
          : {}),
        ...(createCustomerDto.block_level === CustomerBlockLevel.NONE
          ? { block_reason: null }
          : {}),
        ...(validatedCustomFields !== undefined
          ? { custom_fields: validatedCustomFields }
          : {}),
        tenant_id: tenantId,
      }),
    });
    return this.maskCustomerCustomFields(created);
  }

  async findDuplicates(probe: CustomerDuplicateCheckQueryDto) {
    const tenantId = await this.tenantContext.getTenantId();
    return lookupCustomerDuplicates(this.prisma, tenantId, probe);
  }

  /** The create response for an `Idempotency-Key` replay; a deleted customer answers 404. */
  async findCreated(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const customer = await this.prisma.customer.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!customer) {
      throw customerNotFound();
    }
    return this.maskCustomerCustomFields(customer);
  }

  async findAll(
    params?: string | Prisma.CustomerFindManyArgs,
    search?: string,
    restricted?: CustomerRestrictedFilter,
    privacyStale = false,
    advertisingBlocked = false,
    picker = false,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const searchText = typeof params === 'string' ? params : search;
    const legacyEntityIds = searchText
      ? await findExternalEntityIds(this.prisma, {
          tenantId,
          entityType: ImportEntityType.CUSTOMER,
          externalId: searchText,
        })
      : [];
    const searchWhere = buildOffsetCustomerWhere(
      tenantId,
      searchText,
      legacyEntityIds,
      restricted,
    );
    const extraFilters = await buildOffsetExtraFilters(this.prisma, tenantId, {
      privacyStale,
      advertisingBlocked,
    });
    const query: Prisma.CustomerFindManyArgs = isPrismaCustomerQuery(params)
      ? {
          ...params,
          where: { AND: [params.where ?? {}, searchWhere, ...extraFilters] },
          take: Math.min(
            params.take ?? CUSTOMER_FIND_ALL_MAX_TAKE,
            CUSTOMER_FIND_ALL_MAX_TAKE,
          ),
        }
      : {
          where: extraFilters.length
            ? { AND: [searchWhere, ...extraFilters] }
            : searchWhere,
          orderBy: [{ company_name: 'asc' }, { last_name: 'asc' }],
          take: CUSTOMER_FIND_ALL_MAX_TAKE,
        };
    const result = await queryOffsetCustomers(this.prisma, tenantId, query, {
      search: picker ? searchText : undefined,
      restricted,
      extraFilters,
    });
    const activeDefs = this.customFields
      ? await this.customFields.loadVisibilityDefs(CustomFieldEntity.CUSTOMER)
      : null;
    const maskedData = result.data.map((row) =>
      this.maskCustomerCustomFieldsWithDefs(row, activeDefs),
    );
    return { ...result, data: maskedData };
  }

  async findOne(
    id: string,
    options?: { historyPage?: number; historyLimit?: number },
  ) {
    const detail =
      (await this.loadDetail(id, options)) ??
      (await this.loadDetail(await this.findMergeTargetId(id), options));
    if (!detail) {
      throw customerNotFound();
    }
    return detail;
  }

  /** An old link to a merged record leads to the record it was merged into (AUT-2821). */
  private async findMergeTargetId(id: string): Promise<string> {
    const merge = await this.prisma.customerMerge.findFirst({
      where: {
        tenant_id: await this.tenantContext.getTenantId(),
        source_customer_id: id,
      },
      select: { target_customer_id: true },
    });
    if (!merge) {
      throw customerNotFound();
    }
    return merge.target_customer_id;
  }

  private async loadDetail(
    id: string,
    options?: { historyPage?: number; historyLimit?: number },
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const pagination = resolveHistoryPagination({
      page: options?.historyPage,
      limit: options?.historyLimit,
    });
    const collectiveBilling = await isCollectiveBillingEnabled(
      this.prisma,
      tenantId,
    );

    const [
      customer,
      workshopOrdersTotal,
      invoicesTotal,
      openSalesOrders,
      openWorkshopOrders,
    ] = await Promise.all([
      this.prisma.customer.findFirst({
        where: { id, tenant_id: tenantId },
        include: buildCustomerDetailInclude(
          pagination,
          authorizedSiteIds,
          tenantId,
        ),
        // AUT-4526: while the flag is off, the answer does not have the key.
        omit: {
          counter_collective_billing: !collectiveBilling,
          ...REVEAL_CUSTOMER_PHONES,
        },
      }),
      this.prisma.workshopOrder.count({
        where: {
          tenant_id: tenantId,
          customer_id: id,
          site_id: { in: authorizedSiteIds },
        },
      }),
      this.prisma.invoice.count({
        where: { tenant_id: tenantId, customer_id: id },
      }),
      this.prisma.salesOrder.findMany(
        buildOpenSalesOrdersArgs(tenantId, id, authorizedSiteIds),
      ),
      this.prisma.workshopOrder.findMany(
        buildOpenWorkshopOrdersArgs(tenantId, id, authorizedSiteIds),
      ),
    ]);

    if (!customer) {
      return null;
    }

    const [detail] = await attachLegacyIds(
      this.prisma,
      { tenantId, entityType: ImportEntityType.CUSTOMER },
      [
        projectCustomerDetail(
          customer,
          pagination,
          { workshopOrders: workshopOrdersTotal, invoices: invoicesTotal },
          authorizedSiteIds,
          { salesOrders: openSalesOrders, workshopOrders: openWorkshopOrders },
        ),
      ],
    );
    return this.maskCustomerCustomFields(detail);
  }

  async update(id: string, updateCustomerDto: UpdateCustomerDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.prisma.customer.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!existing) {
      throw customerNotFound();
    }
    assertNotWalkInCustomer(existing);

    const role = this.tenantContext.getAuthenticatedUser?.()?.role;
    assertCanChangeCustomerPaymentTerms(updateCustomerDto, existing, role);
    const write = withImpliedPaymentMode(
      withoutUnpermittedPaymentTerms(updateCustomerDto, role),
      existing,
    );

    assertCustomerFullNameOnUpdate(existing, updateCustomerDto);

    assertCustomerAddressOnUpdate(
      existing,
      updateCustomerDto,
      await customerCountry(
        this.prisma,
        tenantId,
        updateCustomerDto.address_country ?? existing.address_country,
      ),
    );

    await assertDefaultBillToWrite(
      this.prisma,
      tenantId,
      id,
      updateCustomerDto.default_bill_to_customer_id,
      existing.default_bill_to_customer_id,
    );
    await assertCustomerPriceGroupWrite(
      this.prisma,
      tenantId,
      updateCustomerDto.labor_price_group_id,
      existing.labor_price_group_id,
    );
    await assertPartsPriceGroupWrite(
      this.prisma,
      tenantId,
      updateCustomerDto.parts_price_group_id,
      existing.parts_price_group_id,
    );

    const blockUpdate = resolveCustomerBlockUpdate(
      updateCustomerDto,
      this.tenantContext.getAuthenticatedUser?.()?.role,
    );

    const customFieldsIncoming =
      updateCustomerDto.custom_fields !== undefined && this.customFields
        ? updateCustomerDto.custom_fields
        : undefined;
    const buildData = (validatedCustomFields?: Prisma.InputJsonValue) =>
      buildCustomerUpdateData(
        existing,
        write,
        blockUpdate,
        validatedCustomFields,
      );

    const updated = await this.writeLocked(id, tenantId, {
      customFields: customFieldsIncoming,
      expected: updateCustomerDto.expected_values,
      phones: updateCustomerDto,
      buildData,
    });
    return this.maskCustomerCustomFields(updated);
  }

  /** AUT-2827: writes only the payment terms; the route's permission decides who may. */
  async updatePaymentTerms(id: string, terms: UpdateCustomerPaymentTermsDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.prisma.customer.findFirst({
      where: { id, tenant_id: tenantId },
      select: { payment_terms_days: true, is_walk_in: true },
    });
    if (!existing) {
      throw customerNotFound();
    }
    assertNotWalkInCustomer(existing);
    const { expected_values: expected, ...write } = withImpliedPaymentMode(
      terms,
      existing,
    );
    const updated = await this.writeLocked(id, tenantId, {
      expected,
      buildData: () => ({
        payment_terms_days: write.payment_terms_days,
        payment_terms_text: write.payment_terms_text,
        payment_mode: write.payment_mode,
        credit_limit: write.credit_limit,
        parts_discount_percent: write.parts_discount_percent,
      }),
    });
    return this.maskCustomerCustomFields(updated);
  }

  /** AUT-4526: writes only this setting. While the platform flag is off the route does not exist. */
  async updateCollectiveBilling(
    id: string,
    dto: UpdateCustomerCollectiveBillingDto,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    if (!(await isCollectiveBillingEnabled(this.prisma, tenantId))) {
      throw new NotFoundException();
    }
    const existing = await this.prisma.customer.findFirst({
      where: { id, tenant_id: tenantId },
      select: { is_walk_in: true },
    });
    if (!existing) {
      throw customerNotFound();
    }
    assertNotWalkInCustomer(existing);
    const updated = await this.writeLocked(id, tenantId, {
      expected: dto.expected_values,
      buildData: () => ({
        counter_collective_billing: dto.counter_collective_billing,
      }),
    });
    return this.maskCustomerCustomFields(updated);
  }

  /**
   * Lock, check and write in one transaction: merged custom_fields lose no parallel write, a field somebody else
   * changed since the editor saw it refuses the save (AUT-4447), and the old values go to the history.
   */
  private writeLocked(
    id: string,
    tenantId: string,
    write: {
      customFields?: Record<string, unknown>;
      expected?: Record<string, unknown>;
      phones?: CustomerPhoneWrite;
      buildData: (
        validated?: Prisma.InputJsonValue,
      ) => Prisma.CustomerUncheckedUpdateInput;
    },
  ) {
    return this.prisma.$transaction(async (tx) => {
      let validated: Prisma.InputJsonValue | undefined;
      // The custom-fields helper takes the row lock itself.
      if (write.customFields !== undefined && this.customFields) {
        validated = await this.customFields.prepareEntityCustomFieldsWriteInTx(
          tx,
          CustomFieldEntity.CUSTOMER,
          id,
          write.customFields,
        );
      } else {
        await lockSingleTenantTableRow(tx, 'customers', tenantId, id);
      }
      const stored = await tx.customer.findFirst({
        where: { id, tenant_id: tenantId },
        omit: {
          field_history: false,
          counter_collective_billing: false,
          ...REVEAL_CUSTOMER_PHONES,
        },
      });
      if (!stored) {
        throw customerNotFound();
      }
      await assertCustomerNotErased(tx, tenantId, id);
      const phones = write.phones ?? {};
      const written = write.buildData(validated);
      const compared = phoneListForConflict(stored, written, phones);
      assertNoCustomerFieldConflict(
        compared.stored,
        compared.data,
        write.customFields,
        write.expected,
      );
      const phoneColumns = customerPhoneWriteColumns(stored, phones);
      const data = { ...written, ...phoneColumns };
      const revealed = {
        // AUT-4526: only the write of this setting returns it.
        ...('counter_collective_billing' in data && {
          counter_collective_billing: false as const,
        }),
        // AUT-4905: the audit row names only the columns the write reveals.
        ...(phoneColumns && REVEAL_CUSTOMER_PHONES),
      };
      const updated = await tx.customer.update({
        where: { id },
        data: { ...data, ...customerHistoryWrite(stored, data) },
        ...(Object.keys(revealed).length > 0 && { omit: revealed }),
      });
      return withoutHiddenPhoneColumns(updated);
    });
  }

  async liftLegacyRestriction(id: string) {
    const actorId = assertCanLiftLegacyRestriction(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.customer.findFirst({
        where: { id, tenant_id: tenantId },
        select: { id: true },
      });
      if (!existing) {
        throw customerNotFound();
      }
      await assertCustomerNotErased(tx, tenantId, id);
      await liftCustomerLegacyRestrictionIfPresent(tx, {
        tenantId,
        customerId: id,
        actorId,
        source: 'customer.lift_legacy_restriction',
        reason: 'ADVISOR_ACTION',
      });
      return tx.customer.findFirst({
        where: { id, tenant_id: tenantId },
      });
    });
    if (!updated) {
      throw customerNotFound();
    }
    return this.maskCustomerCustomFields(updated);
  }

  async remove(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    assertNotWalkInCustomer(await this.ensureCustomerExists(id));

    const now = new Date();
    const counts = await getCustomerReferenceCounts(
      this.prisma,
      tenantId,
      id,
      now,
    );

    const hasActiveReferences = [
      counts.salesOrders,
      counts.invoices,
      counts.workshopOrders,
      counts.vehiclePurchases,
      counts.vehicleSales,
      counts.vehicleOrders,
      counts.loanerBookings,
      counts.tyreSets,
      counts.legacyDocuments,
      // Retained dunning letters (AUT-1082) keep their customer.
      counts.dunningNotices,
      // Received money stays traceable to who paid it, also when it was paid back (AUT-4444).
      counts.vehicleDeposits,
      counts.customerAdvances,
      // The driver of a leasing sale.
      counts.leasingDrives,
      // Who drove a stock car stays traceable.
      counts.testDrives,
      // AUT-4530: a delivery keeps its customer and its invoice recipient.
      counts.salesDeliveries,
    ].some((count) => count > 0);

    if (hasActiveReferences) {
      throw new BadRequestException({
        code: CUSTOMER_HAS_ACTIVE_REFERENCES_CODE,
        message:
          'Customer cannot be deleted because it has linked orders, invoices or tyre sets. Block the customer (block level ALL) or use GDPR erasure instead.',
      });
    }

    if (counts.billToOrders > 0) {
      throw new ConflictException({
        code: CUSTOMER_IS_BILL_TO_CODE,
        message:
          'Customer cannot be deleted while orders name it as bill-to customer.',
      });
    }

    if (counts.costBearerPayers > 0) {
      throw new ConflictException({
        code: CUSTOMER_IS_COST_BEARER_PAYER_CODE,
        message:
          'Customer cannot be deleted while it is a cost bearer payer. Remove the payer assignment first.',
      });
    }

    if (counts.signatureProofs > 0 || counts.privacyReceipts > 0) {
      throw new ConflictException({
        code: CUSTOMER_HAS_SIGNATURE_PROOF_CODE,
        message:
          'Customer cannot be deleted while signature proof exists. Use erasure processing or wait for retention expiry.',
      });
    }

    if (counts.vehicles > 0) {
      throw new BadRequestException({
        code: CUSTOMER_HAS_VEHICLES_CODE,
        message:
          'Customer cannot be deleted while vehicles are linked. Reassign or remove vehicles first.',
      });
    }

    if (counts.vehicleParties > 0) {
      throw new ConflictException({
        code: CUSTOMER_HAS_VEHICLE_PARTIES_CODE,
        message:
          'Customer cannot be deleted while vehicle parties reference it. End the party validity instead.',
      });
    }

    if (
      counts.contactPoints > 0 ||
      counts.consentEvents > 0 ||
      counts.retainedNotes > 0
    ) {
      throw new BadRequestException({
        code: CUSTOMER_RETENTION_BLOCKS_DELETE_CODE,
        message:
          'Customer cannot be deleted while contact preferences, consent proof, or notes are retained. Use erasure processing or wait for retention expiry.',
      });
    }

    const deleteResult = await this.prisma.$transaction(async (tx) => {
      const { clearRegistrationEvidenceForCustomer } =
        await import('../registration-intake/registration-intake-evidence-cleanup.js');
      await clearRegistrationEvidenceForCustomer(tx, tenantId, id);
      await tx.customerConsentUnsubscribeToken.deleteMany({
        where: { tenant_id: tenantId, customer_id: id },
      });
      await deleteUnsignedSignatureRequests(tx, tenantId, id);
      await tx.customerCommunicationState.deleteMany({
        where: { tenant_id: tenantId, customer_id: id },
      });
      await tx.pickerlContactLog.deleteMany({
        where: { tenant_id: tenantId, customer_id: id },
      });
      await tx.customerDunningBlock.deleteMany({
        where: { tenant_id: tenantId, customer_id: id },
      });
      await tx.staffTask.deleteMany({
        where: { tenant_id: tenantId, customer_id: id },
      });
      await tx.customerNote.deleteMany({
        where: {
          tenant_id: tenantId,
          customer_id: id,
          OR: [{ retain_until: { lt: now } }, { deleted_at: { not: null } }],
        },
      });
      await tx.httpIdempotencyKey.deleteMany({
        where: {
          tenant_id: tenantId,
          scope: CUSTOMER_CREATE_IDEMPOTENCY_SCOPE,
          resource_id: id,
        },
      });
      return tx.customer.deleteMany({
        where: { id, tenant_id: tenantId },
      });
    });

    if (deleteResult.count === 0) {
      throw customerNotFound();
    }

    return { id };
  }

  private async ensureCustomerExists(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const customer = await this.prisma.customer.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true, is_walk_in: true },
    });
    if (!customer) {
      throw customerNotFound();
    }
    return customer;
  }
}
