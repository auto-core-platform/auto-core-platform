import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { withRegistrationWarnings } from './vehicle-regulatory.validation.js';
import { toOpenPickerlOrder } from './pickerl/open-pickerl-order.js';
import {
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ForbiddenException,
} from '@nestjs/common';
import {
  PermissionResolver,
  legacyAccessOfRole,
} from '../permissions/permission-resolver.js';
import { CustomFieldEntity } from '@prisma/client';
import type { UpdateVehicleDto } from './dto/update-vehicle.dto.js';
import type { CreateVehicleDto } from './dto/create-vehicle.dto.js';
import { CustomFieldsService } from '../custom-fields/custom-fields.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  PickerlDueListExportQueryDto,
  PickerlDueListQueryDto,
} from './dto/pickerl-due-list.dto.js';
import { buildPickerlDueCsv } from './vehicle-pickerl-csv.util.js';
import { stripVehicleIdentityResolutionState } from './vehicle-identity.util.js';
import {
  VehicleQueryBuilder,
  vehicleSearchOptionsFor,
  type VehicleKind,
} from './vehicle-query.builder.js';
import { omitCustomFields } from '../custom-fields/custom-fields.validation.js';
import {
  VehiclePersistenceService,
  type ResolveCustomFields,
} from './vehicle-persistence.service.js';
import { VehiclePickerlDueService } from './vehicle-pickerl-due.service.js';
import { VehiclePickerlQueryBuilder } from './vehicle-pickerl-query.builder.js';
import { VehiclePickerlBarrierService } from './vehicle-pickerl-barrier.service.js';
import { rethrowVehiclePrismaError } from './vehicle-prisma-error.util.js';
import { throwIfVinDuplicate } from './vehicle-vin-duplicate.js';
import {
  toVehicleDetailResponse,
  toVehicleListResponse,
} from './vehicle-response.mapper.js';
import { VehicleWriteService } from './vehicle-write.service.js';
import {
  assertNoVehicleCustomFieldConflict,
  keptCustomFieldKeys,
} from './vehicle-field-conflict.js';
import { InvoiceReadScopeService } from '../sales/invoice-read-scope.service.js';
import { resolveHistoryPagination } from '../common/utils/history-pagination.util.js';
import { clearRegistrationEvidenceForVehicle } from '../registration-intake/registration-intake-evidence-cleanup.js';
import type { ClearedCustomFieldDto } from './dto/cleared-custom-field.dto.js';
import { withClearedCustomFields } from './vehicle-cleared-fields.js';

export { clearRegistrationEvidenceForVehicle };

/**
 * Facade over the vehicle collaborators: tenant/site context is resolved here,
 * persistence lives in VehiclePersistenceService, create/update validation in
 * VehicleWriteService, and the Pickerl due pipeline in VehiclePickerlDueService.
 */
@Injectable()
export class VehicleService {
  constructor(
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly persistence: VehiclePersistenceService,
    private readonly writes: VehicleWriteService,
    private readonly pickerlDue: VehiclePickerlDueService,
    private readonly pickerlBarriers: VehiclePickerlBarrierService,
    private readonly invoiceReadScope: InvoiceReadScopeService,
    @Optional() private readonly customFields?: CustomFieldsService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  private maskVehicleCustomFieldsWithDefs<
    T extends { custom_fields?: unknown },
  >(vehicle: T, activeDefs: ReadonlyArray<{ key: string }> | null): T {
    if (!this.customFields || activeDefs === null) {
      const rest = { ...vehicle };
      delete rest.custom_fields;
      return rest;
    }
    const visible = this.customFields.projectVisibleCustomFieldsWithDefs(
      vehicle.custom_fields,
      activeDefs,
    );
    if (visible === undefined) {
      const rest = { ...vehicle };
      delete rest.custom_fields;
      return rest;
    }
    return { ...vehicle, custom_fields: visible };
  }

  private async maskVehicleCustomFields<T extends { custom_fields?: unknown }>(
    vehicle: T,
  ): Promise<T> {
    const activeDefs = this.customFields
      ? await this.customFields.loadVisibilityDefs(CustomFieldEntity.VEHICLE)
      : null;
    return this.maskVehicleCustomFieldsWithDefs(vehicle, activeDefs);
  }

  /** One DB-ranked page of the Pickerl due list (list, dashboard cards, MCP). */
  async getPickerlDuePage(
    query: PickerlDueListQueryDto | PickerlDueListExportQueryDto,
    page: { offset: number; limit: number },
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const activeSiteId = await this.siteContext.resolveSiteId();

    return this.pickerlDue.listDuePage(
      query,
      { tenantId, authorizedSiteIds, activeSiteId },
      new Date(),
      page,
    );
  }

  async findPickerlDue(query: PickerlDueListQueryDto) {
    const { page, pageSize, skip } =
      VehiclePickerlQueryBuilder.resolvePage(query);
    const { rows, total } = await this.getPickerlDuePage(query, {
      offset: skip,
      limit: pageSize,
    });
    const [tenantId, authorizedSiteIds, activeSiteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.listAuthorizedSiteIds(),
      this.siteContext.resolveSiteId(),
    ]);

    return {
      data: await this.pickerlDue.attachOpenOrders(rows, {
        tenantId,
        authorizedSiteIds,
        activeSiteId,
      }),
      meta: { total, page, pageSize, pageCount: Math.ceil(total / pageSize) },
    };
  }

  async findOpenPickerlWorkshopOrder(vehicleId: string) {
    const [tenantId, authorizedSiteIds, activeSiteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.listAuthorizedSiteIds(),
      this.siteContext.getSiteId(),
    ]);

    const order = await this.persistence.findOpenPickerlOrder(
      vehicleId,
      tenantId,
      authorizedSiteIds,
    );
    return order ? toOpenPickerlOrder(order, activeSiteId) : null;
  }

  async exportPickerlDueCsv(query: PickerlDueListExportQueryDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const activeSiteId = await this.siteContext.resolveSiteId();

    return buildPickerlDueCsv(
      await this.pickerlDue.listDueAll(
        query,
        { tenantId, authorizedSiteIds, activeSiteId },
        new Date(),
      ),
    );
  }

  async findPickerlContacts(vehicleId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    return this.pickerlDue.listContacts(vehicleId, tenantId);
  }

  async recordPickerlContact(
    vehicleId: string,
    dto: import('./dto/pickerl-contact.dto.js').RecordPickerlContactDto,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const userId = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    if (dto.grant_phone_consent) {
      await this.assertCanRecordConsent(tenantId);
    }
    return this.pickerlDue.recordContact(vehicleId, dto, {
      tenantId,
      activeSiteId: await this.siteContext.resolveSiteId(),
      userId,
    });
  }

  async hidePickerlVehicle(
    vehicleId: string,
    dto: import('./dto/pickerl-hide.dto.js').HidePickerlVehicleDto,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const userId = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    return this.pickerlDue.hideVehicle(vehicleId, dto, { tenantId, userId });
  }

  async unhidePickerlVehicle(vehicleId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const userId = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    return this.pickerlDue.unhideVehicle(vehicleId, { tenantId, userId });
  }

  /** Granting consent writes the consent ledger, so it needs the customer-detail permission too. */
  private async assertCanRecordConsent(tenantId: string): Promise<void> {
    const authUser = this.tenantContext.getAuthenticatedUser();
    const access =
      this.permissionResolver && authUser?.userId
        ? await this.permissionResolver.resolve(authUser, {
            userId: authUser.userId,
            tenantId,
          })
        : legacyAccessOfRole(authUser?.role);
    if (!access?.permissions.has('customer.consent.record')) {
      throw new ForbiddenException('Missing permission to record consent.');
    }
  }

  async create(createVehicleDto: CreateVehicleDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const validatedCustomFields =
      createVehicleDto.custom_fields !== undefined && this.customFields
        ? await this.customFields.prepareEntityCustomFieldsWrite(
            CustomFieldEntity.VEHICLE,
            {},
            createVehicleDto.custom_fields,
          )
        : undefined;
    const data = await this.writes.prepareCreate(
      {
        ...createVehicleDto,
        ...(validatedCustomFields !== undefined
          ? { custom_fields: validatedCustomFields }
          : {}),
      },
      tenantId,
    );

    try {
      const createdVehicle = await this.persistence.createVehicle(data);

      return withRegistrationWarnings(
        await this.maskVehicleCustomFields(
          stripVehicleIdentityResolutionState(createdVehicle),
        ),
      );
    } catch (error: unknown) {
      await throwIfVinDuplicate(
        error,
        (vin) => this.persistence.findVehicleByVin(tenantId, vin),
        data.vin,
      );
      rethrowVehiclePrismaError(error);
    }
  }

  async findAll(params: {
    search?: string;
    page?: number;
    pageSize?: number;
    sortField?: string;
    sortDirection?: 'asc' | 'desc';
    vehicleKind?: VehicleKind;
  }) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds: string[] =
      await this.siteContext.listAuthorizedSiteIds();
    const { page, pageSize, skip, take } =
      VehicleQueryBuilder.resolvePagination(params.page, params.pageSize);
    const sortDirection =
      params.sortDirection ?? VehicleQueryBuilder.DEFAULT_SORT_DIRECTION;

    const { rows, total } = await this.persistence.listVehicles({
      tenantId,
      search: params.search,
      where: VehicleQueryBuilder.buildWhere(
        tenantId,
        params.search,
        params.vehicleKind,
        authorizedSiteIds,
        vehicleSearchOptionsFor(TenantContextStorage.getUser()?.role),
      ),
      orderBy: VehicleQueryBuilder.computeOrderBy(
        params.sortField,
        sortDirection,
      ),
      skip,
      take,
    });

    const response = toVehicleListResponse({
      rows,
      total,
      page,
      pageSize,
      authorizedSiteIds,
    });
    const activeDefs = this.customFields
      ? await this.customFields.loadVisibilityDefs(CustomFieldEntity.VEHICLE)
      : null;
    return {
      ...response,
      data: (response.data ?? []).map((row) =>
        this.maskVehicleCustomFieldsWithDefs(row, activeDefs),
      ),
    };
  }

  async findOne(id: string, options?: { historyPage?: number }) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds: string[] =
      await this.siteContext.listAuthorizedSiteIds();
    const vehicle = await this.persistence.findVehicleDetail(
      id,
      tenantId,
      authorizedSiteIds,
      await this.invoiceReadScope.siteWhere(),
      resolveHistoryPagination({ page: options?.historyPage }),
    );

    if (!vehicle) {
      throw new NotFoundException(`Vehicle with ID ${id} not found`);
    }

    const barriers = await this.pickerlBarriers.loadBarrierFlags(tenantId, id);
    return this.maskVehicleCustomFields(
      toVehicleDetailResponse(vehicle, authorizedSiteIds, new Date(), barriers),
    );
  }

  async update(id: string, updateVehicleDto: UpdateVehicleDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const existingVehicle = await this.writes.loadExistingIdentity(
      id,
      tenantId,
    );
    const incomingCustomFields =
      updateVehicleDto.custom_fields !== undefined && this.customFields
        ? updateVehicleDto.custom_fields
        : undefined;
    const customFieldsService = this.customFields;
    const resolveCustomFields: ResolveCustomFields | undefined =
      incomingCustomFields !== undefined && customFieldsService
        ? (tx) =>
            customFieldsService.prepareEntityCustomFieldsWriteInTx(
              tx,
              CustomFieldEntity.VEHICLE,
              id,
              incomingCustomFields,
              assertNoVehicleCustomFieldConflict(
                incomingCustomFields,
                updateVehicleDto.expected_values?.custom_fields,
              ),
            )
        : undefined;
    const data = await this.writes.prepareUpdate(
      existingVehicle,
      resolveCustomFields
        ? omitCustomFields(updateVehicleDto)
        : updateVehicleDto,
      tenantId,
    );

    const cleared: ClearedCustomFieldDto[] = [];
    try {
      const updatedVehicle = await this.writes.applyUpdate(
        id,
        tenantId,
        existingVehicle,
        data,
        resolveCustomFields,
        updateVehicleDto.owner_valid_from,
        updateVehicleDto.expected_values,
        updateVehicleDto.keep_party_ids,
        keptCustomFieldKeys(incomingCustomFields),
        cleared,
      );

      return withClearedCustomFields(
        withRegistrationWarnings(
          await this.maskVehicleCustomFields(
            stripVehicleIdentityResolutionState(updatedVehicle),
          ),
        ),
        cleared,
      );
    } catch (error: unknown) {
      await throwIfVinDuplicate(
        error,
        (vin) => this.persistence.findVehicleByVin(tenantId, vin, id),
        updateVehicleDto.vin,
      );
      rethrowVehiclePrismaError(error);
    }
  }
}
