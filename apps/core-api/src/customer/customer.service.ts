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
import { buildCustomerDetailInclude } from './customer-detail.query.js';
import { confirmationAfterEmailWrite } from './customer-contact-email.js';
import { projectCustomerDetail } from './customer-detail.projection.js';
import { CreateCustomerDto } from './dto/create-customer.dto.js';
import { UpdateCustomerDto } from './dto/update-customer.dto.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertCustomerNameOnUpdate,
  assertCustomerNamePresent,
} from './customer-name.validation.js';
import {
  assertCustomerVatIdFormat,
  normalizeCustomerVatId,
} from './customer-vat-id.validation.js';
import { assertDefaultBillToWrite } from './customer-bill-to.helpers.js';
import { assertCustomerPriceGroupWrite } from './customer-price-group.helpers.js';
import { withPhoneDigits } from './customer-phone.util.js';
import { mapEmailTaken } from './customer-email-taken.js';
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

const CUSTOMER_HAS_ACTIVE_REFERENCES_CODE = 'CUSTOMER_HAS_ACTIVE_REFERENCES';
const CUSTOMER_HAS_VEHICLES_CODE = 'CUSTOMER_HAS_VEHICLES';
const CUSTOMER_HAS_VEHICLE_PARTIES_CODE = 'CUSTOMER_HAS_VEHICLE_PARTIES';
const CUSTOMER_IS_BILL_TO_CODE = 'CUSTOMER_IS_BILL_TO';
const CUSTOMER_RETENTION_BLOCKS_DELETE_CODE =
  'CUSTOMER_RETENTION_BLOCKS_DELETE';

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

function buildCustomerSearchWhere(
  tenantId: string,
  search: string | undefined,
  legacyEntityIds: string[],
  restricted?: CustomerRestrictedFilter,
): Prisma.CustomerWhereInput {
  const restrictedWhere = buildRestrictedWhere(restricted);
  if (!search) {
    return { tenant_id: tenantId, ...restrictedWhere };
  }
  const searchFields = [
    'first_name',
    'last_name',
    'company_name',
    'email',
  ] as const;
  return {
    tenant_id: tenantId,
    ...restrictedWhere,
    OR: [
      ...searchFields.map((field) => ({
        [field]: { contains: search, mode: 'insensitive' as const },
      })),
      ...(legacyEntityIds.length ? [{ id: { in: legacyEntityIds } }] : []),
    ],
  };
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
    prisma.customer.findMany({ ...params, where }),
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
  ]);
  return {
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
  };
}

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
    assertCustomerNamePresent(createCustomerDto);
    assertCustomerVatIdFormat(
      createCustomerDto.address_country,
      createCustomerDto.vat_id,
    );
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
    const validatedCustomFields =
      createCustomerDto.custom_fields !== undefined && this.customFields
        ? await this.customFields.prepareEntityCustomFieldsWrite(
            CustomFieldEntity.CUSTOMER,
            {},
            createCustomerDto.custom_fields,
          )
        : undefined;

    const restCreateDto = omitCustomFields(createCustomerDto);
    const created = await mapEmailTaken(
      () =>
        this.prisma.customer.create({
          data: withPhoneDigits({
            ...restCreateDto,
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
        }),
      this.prisma,
      tenantId,
      createCustomerDto.email,
    );
    return this.maskCustomerCustomFields(created);
  }

  async findAll(
    params?: string | Prisma.CustomerFindManyArgs,
    search?: string,
    restricted?: CustomerRestrictedFilter,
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
    const searchWhere = buildCustomerSearchWhere(
      tenantId,
      searchText,
      legacyEntityIds,
      restricted,
    );
    const query: Prisma.CustomerFindManyArgs = isPrismaCustomerQuery(params)
      ? { ...params, where: { AND: [params.where ?? {}, searchWhere] } }
      : {
          where: searchWhere,
          orderBy: [{ company_name: 'asc' }, { last_name: 'asc' }],
        };
    const result = await queryTenantCustomers(this.prisma, tenantId, query);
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
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const pagination = resolveHistoryPagination({
      page: options?.historyPage,
      limit: options?.historyLimit,
    });

    const [customer, workshopOrdersTotal, invoicesTotal] = await Promise.all([
      this.prisma.customer.findFirst({
        where: { id, tenant_id: tenantId },
        include: buildCustomerDetailInclude(
          pagination,
          authorizedSiteIds,
          tenantId,
        ),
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
    ]);

    if (!customer) {
      throw new NotFoundException(`Customer with ID ${id} not found`);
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
      throw new NotFoundException(`Customer with ID ${id} not found`);
    }

    assertCustomerNameOnUpdate(existing, updateCustomerDto);

    const mergedCountry =
      updateCustomerDto.address_country ?? existing.address_country;
    const mergedVatId =
      updateCustomerDto.vat_id !== undefined
        ? updateCustomerDto.vat_id
        : existing.vat_id;
    if (
      updateCustomerDto.vat_id !== undefined ||
      updateCustomerDto.address_country !== undefined
    ) {
      assertCustomerVatIdFormat(mergedCountry, mergedVatId);
    }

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

    const blockUpdate = resolveCustomerBlockUpdate(
      updateCustomerDto,
      this.tenantContext.getAuthenticatedUser?.()?.role,
    );

    const validatedCustomFields =
      updateCustomerDto.custom_fields !== undefined && this.customFields
        ? await this.customFields.prepareEntityCustomFieldsWrite(
            CustomFieldEntity.CUSTOMER,
            existing.custom_fields,
            updateCustomerDto.custom_fields,
          )
        : undefined;

    const restUpdateDto = omitCustomFields(updateCustomerDto);
    const data: Prisma.CustomerUncheckedUpdateInput = {
      ...restUpdateDto,
      ...blockUpdate,
      ...(validatedCustomFields !== undefined
        ? { custom_fields: validatedCustomFields }
        : {}),
    };
    if (updateCustomerDto.vat_id !== undefined) {
      data.vat_id = normalizeCustomerVatId(updateCustomerDto.vat_id);
    }
    if (
      confirmationAfterEmailWrite(existing.email, updateCustomerDto) === false
    ) {
      data.contact_email_ok = false;
    }

    const updated = await mapEmailTaken(
      () =>
        this.prisma.customer.update({
          where: { id },
          data: withPhoneDigits(data),
        }),
      this.prisma,
      tenantId,
      updateCustomerDto.email,
      id,
    );
    return this.maskCustomerCustomFields(updated);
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
        throw new NotFoundException(`Customer with ID ${id} not found`);
      }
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
      throw new NotFoundException(`Customer with ID ${id} not found`);
    }
    return this.maskCustomerCustomFields(updated);
  }

  async remove(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    await this.ensureCustomerExists(id);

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
      counts.loanerBookings,
      counts.tyreSets,
      counts.legacyDocuments,
    ].some((count) => count > 0);

    if (hasActiveReferences) {
      throw new BadRequestException({
        code: CUSTOMER_HAS_ACTIVE_REFERENCES_CODE,
        message:
          'Customer cannot be deleted because it has linked orders or invoices. Use archive/deactivate instead.',
      });
    }

    if (counts.billToOrders > 0) {
      throw new ConflictException({
        code: CUSTOMER_IS_BILL_TO_CODE,
        message:
          'Customer cannot be deleted while workshop orders name it as bill-to customer.',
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
      await tx.customerCommunicationState.deleteMany({
        where: { tenant_id: tenantId, customer_id: id },
      });
      await tx.pickerlContactLog.deleteMany({
        where: { tenant_id: tenantId, customer_id: id },
      });
      await tx.customerNote.deleteMany({
        where: {
          tenant_id: tenantId,
          customer_id: id,
          OR: [{ retain_until: { lt: now } }, { deleted_at: { not: null } }],
        },
      });
      return tx.customer.deleteMany({
        where: { id, tenant_id: tenantId },
      });
    });

    if (deleteResult.count === 0) {
      throw new NotFoundException(`Customer with ID ${id} not found`);
    }

    return { id };
  }

  private async ensureCustomerExists(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const customer = await this.prisma.customer.findFirst({
      where: { id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!customer) {
      throw new NotFoundException(`Customer with ID ${id} not found`);
    }
  }
}
