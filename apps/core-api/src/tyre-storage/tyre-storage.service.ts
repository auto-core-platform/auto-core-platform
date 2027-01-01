import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  type CustomerType,
  type TyreMeasurementSource,
  type TyreSet,
  type TyreSetEvent,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertTyreStorageEvent,
  assertTyreStorageRead,
  assertTyreSettingsWrite,
  assertTyreStorageWrite,
  canSeeTyreStorageFee,
} from './tyre-storage-access.js';
import {
  derivePlannedSwapOn,
  isDueForSwap,
} from './tyre-storage-season.helpers.js';
import { applyTyreSetEvent } from './tyre-set-event.helpers.js';
import { loadTyreSetEventDetails } from './tyre-set-event-details.js';
import { recordEditedBinChange } from './tyre-set-bin-change.js';
import {
  hashTyreSetCreateRequest,
  normalizeIdempotencyKey,
  tyreSetIdempotencyConflict,
  type TyreSetCreateIdempotency,
} from './tyre-set-idempotency.js';
import { summarizeTyreSetWheels } from './tyre-set-wheel-summary.js';
import { assertWheelSeasons } from './tyre-wheel-season.js';
import { evaluateRecordedTyreSet } from './tyre-set-recorded-evaluation.js';
import { settleOtherSetAssignment } from './tyre-outbound-checkout-guard.js';
import { TyreStorageClock } from './tyre-storage.clock.js';
import { validateTyreThresholdOverrides } from '../tyre-measurement/tyre-thresholds.js';
import { createTyreMeasurementRow } from '../tyre-measurement/tyre-measurement-create.js';
import { requireActiveCurrentUser } from '../site/site.authorization.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import {
  loadLatestTyreMeasurements,
  withLatestMeasurement,
  type TyreMeasurementWithWheels,
} from './tyre-set-latest-measurement.js';
import {
  queryTyreSetsForList,
  tyreSetListInclude,
} from './tyre-set-list.read.js';
import { loadTyreSetIdsByCondition } from './tyre-set-condition.js';
import {
  assertOtherOwnerConfirmed,
  loadOwnerChangeNames,
  reassignTyreSetOwner,
} from './tyre-set-owner.js';
import {
  buildTyreSetUpdateData,
  normalizeBinLabel,
} from './tyre-set-update.js';
import { canReadCustomerData } from '../permissions/customer-read-access.js';
import { customerNameWithContact } from '../common/format/customer-name.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { toTyreSetListRowDto } from './tyre-set-list.mapper.js';
import { allocateTyreSetNumber } from './tyre-set-number.js';
import { assertTyreSetInput, normalizeTyreSetLabel } from './tyre-set-input.js';
import {
  DUE_FOR_SWAP_CSV_HEADER,
  dueForSwapCsvLine,
} from './tyre-storage-csv.helpers.js';
import { resolveSiteTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import {
  loadNextWorkshopOrders,
  startOfDayInTimeZone,
} from './tyre-due-workshop-order.js';
import {
  applyStorageFee,
  feeOpenPeriod,
  feeOpenPeriodClauses,
  lockStorageFeeTasks,
  planStorageFee,
  type StorageFeePlan,
  type StorageFeeState,
} from './tyre-storage-fee.helpers.js';
import { withStorageFeeOpen } from './tyre-set-fee-open.js';
import {
  loadReturnedToShelfAt,
  withPreparedSince,
} from './tyre-set-staging.read.js';
import { closePreparationsOnPlacing } from './tyre-set-staging.close.js';
import { tyreSeasonLabel } from './tyre-season-labels.js';
import {
  assertBinFree,
  binKey,
  sameBinLabels,
  suggestFreeBinLabel,
} from './tyre-bin-occupancy.js';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  type DisplayLanguage,
} from '../common/i18n/display-language.js';
import type {
  TyreBinOccupancyQueryDto,
  TyreBinOccupancyResponseDto,
} from './dto/tyre-bin-occupancy.dto.js';
import type { TyreSetListQueryDto } from './dto/tyre-set-list-query.dto.js';
import type {
  BillTyreStorageFeeDto,
  CreateTyreSetDto,
  TyreSetLocationActionDto,
  TyreSetResponseDto,
  UpdateTyreSetDto,
  UpdateTyreStorageSettingsDto,
  TyreStorageSettingsResponseDto,
} from './dto/tyre-set.dto.js';
import type { CreateTyreWheelDto } from '../tyre-measurement/tyre-measurement.dto.js';
import { siteDayDate } from '../common/i18n/vienna-date-time.js';

type LocationEventType =
  | 'CHECK_IN'
  | 'CHECK_OUT'
  | 'MOVED'
  | 'DISPOSED'
  | 'DISPOSAL_REVERTED'
  | 'INSPECTED';

const MEASURED_EVENT_TYPES: readonly LocationEventType[] = [
  'CHECK_IN',
  'CHECK_OUT',
  'INSPECTED',
];

type LocationEventDraft = {
  tenantId: string;
  siteId: string;
  set: TyreSet;
  eventType: LocationEventType;
  occurredAt: Date;
  toLocationId: string | null;
  wheels: CreateTyreWheelDto[];
  dto: TyreSetLocationActionDto;
  userId: string | null;
  actorId: string | null;
  measurement: TyreEventMeasurementOptions;
  storageFee?: StorageFeePlan;
  guard?: TyreEventGuard;
  canReadCustomer: boolean;
};

/** Re-validates a caller's preconditions inside the event transaction; throwing aborts the event. */
export type TyreEventGuard = (tx: Prisma.TransactionClient) => Promise<void>;

/** How a measurement recorded with an event is stored; the web default is a plain `CAPTURE`. */
export type TyreEventMeasurementOptions = {
  source?: TyreMeasurementSource;
  sourceRef?: string;
};

type EventTargetRequest = {
  tenantId: string;
  siteId: string;
  id: string;
  eventType: LocationEventType;
  dto: TyreSetLocationActionDto;
  wheels: CreateTyreWheelDto[];
};

type TyreSetWithRelations = TyreSet & {
  customer: {
    type: CustomerType;
    first_name: string;
    last_name: string;
    company_name: string | null;
    phone: string | null;
    further_phones: Prisma.JsonValue;
    email: string | null;
  };
  vehicle: { plate: string | null; customer_id: string | null } | null;
  location: { code: string } | null;
  storage_fee_line?: StorageFeeState['storage_fee_line'];
  events?: TyreSetEvent[];
  latestMeasurement?: TyreMeasurementWithWheels | null;
};

@Injectable()
export class TyreStorageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly clock: TyreStorageClock,
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  async getSettings(): Promise<TyreStorageSettingsResponseDto> {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const settings = await this.ensureSettings(tenantId);
    return this.toSettingsResponse(settings);
  }

  async updateSettings(
    dto: UpdateTyreStorageSettingsDto,
  ): Promise<TyreStorageSettingsResponseDto> {
    assertTyreSettingsWrite(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    this.assertValidSwapCalendar(dto);
    let overrides;
    if (dto.recommendationOverrides !== undefined) {
      try {
        overrides = validateTyreThresholdOverrides(dto.recommendationOverrides);
      } catch {
        throw new BadRequestException({ code: 'TYRE_THRESHOLDS_INVALID' });
      }
    }
    const values = {
      summer_swap_month: dto.summerSwapMonth,
      summer_swap_day: dto.summerSwapDay,
      winter_swap_month: dto.winterSwapMonth,
      winter_swap_day: dto.winterSwapDay,
      due_for_swap_days: dto.dueForSwapDays,
      tyre_qr_scan_enabled: dto.tyreQrScanEnabled,
      tyre_prepare_list_enabled: dto.tyrePrepareListEnabled,
      tyre_storage_receipt_enabled: dto.tyreStorageReceiptEnabled,
      prepare_lead_working_days: dto.prepareLeadWorkingDays,
      storage_fee_cents: dto.storageFeeCents,
      storage_fee_grace_weeks: dto.storageFeeGraceWeeks,
      storage_fee_description: normalizeFeeDescription(
        dto.storageFeeDescription,
      ),
      ...(overrides === undefined
        ? {}
        : { recommendation_overrides: overrides }),
    };
    const updated = await this.prisma.tyreStorageSettings.upsert({
      where: { tenant_id: tenantId },
      create: { tenant_id: tenantId, ...values },
      update: values,
    });
    return this.toSettingsResponse(updated);
  }

  async list(query: TyreSetListQueryDto) {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const settings = query.feeOpen ? await this.ensureSettings(tenantId) : null;
    const canReadCustomer = await this.canReadCustomer();
    const result = await queryTyreSetsForList(
      this.prisma,
      tenantId,
      siteId,
      query,
      (row) => toTyreSetListRowDto(row, canReadCustomer),
      canReadCustomer,
      settings ? feeOpenPeriodClauses(settings, this.clock.now()) : null,
      await loadTyreSetIdsByCondition(
        this.prisma,
        { tenantId, siteId },
        query.condition,
        this.clock.now(),
      ),
    );
    const latest = await loadLatestTyreMeasurements(
      this.prisma,
      { tenantId, siteId },
      result.data.map((row) => row.id),
    );
    return {
      ...result,
      data: await withPreparedSince(
        this.prisma,
        { tenantId, siteId },
        await withStorageFeeOpen(
          this.prisma,
          this.feeScope(tenantId),
          result.data.map((row) =>
            withLatestMeasurement(row, latest.get(row.id)),
          ),
        ),
      ),
    };
  }

  async listDueForSwap() {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const settings = await this.ensureSettings(tenantId);
    const asOf = this.clock.now();
    const windowEnd = new Date(asOf);
    windowEnd.setUTCDate(windowEnd.getUTCDate() + settings.due_for_swap_days);

    const canReadCustomer = await this.canReadCustomer();
    const rows = await this.prisma.tyreSet.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        status: 'IN_STORAGE',
        planned_swap_on: {
          not: null,
          lte: windowEnd,
        },
      },
      include: tyreSetListInclude(canReadCustomer),
      orderBy: { planned_swap_on: 'asc' },
    });

    const filtered = rows.filter((row) =>
      isDueForSwap(row.planned_swap_on, settings.due_for_swap_days, asOf),
    );
    const latest = await loadLatestTyreMeasurements(
      this.prisma,
      { tenantId, siteId },
      filtered.map((row) => row.id),
    );

    const timeZone = await resolveSiteTimeZone(this.prisma, tenantId, siteId);
    const nextOrders = await loadNextWorkshopOrders(
      this.prisma,
      { tenantId, siteId, notBefore: startOfDayInTimeZone(asOf, timeZone) },
      filtered.map((row) => row.vehicle_id),
    );

    return {
      data: filtered.map((row) => ({
        ...this.toResponse(row, canReadCustomer, latest.get(row.id)),
        nextWorkshopOrder: row.vehicle_id
          ? (nextOrders.get(row.vehicle_id) ?? null)
          : null,
      })),
    };
  }

  async exportDueForSwapCsv(locale?: DisplayLanguage): Promise<string> {
    const { data } = await this.listDueForSwap();
    const language = locale ?? (await this.exportLocale());
    const lines = data.map((row) =>
      dueForSwapCsvLine(row, tyreSeasonLabel(language, row.season)),
    );
    return [DUE_FOR_SWAP_CSV_HEADER, ...lines].join('\n');
  }

  private async exportLocale(): Promise<DisplayLanguage> {
    const userId = this.tenantContext.getAuthenticatedUser()?.userId;
    if (!userId) return DEFAULT_DISPLAY_LANGUAGE;
    const user = await this.prisma.user.findUnique({
      where: { firebaseUid: userId },
      select: { locale: true },
    });
    return user?.locale ?? DEFAULT_DISPLAY_LANGUAGE;
  }

  async findByCustomer(customerId: string) {
    return this.list({ customerId, pageSize: 100 });
  }

  async findByVehicle(vehicleId: string) {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const canReadCustomer = await this.canReadCustomer();
    const rows = await this.prisma.tyreSet.findMany({
      where: { tenant_id: tenantId, site_id: siteId, vehicle_id: vehicleId },
      include: tyreSetListInclude(canReadCustomer),
      orderBy: { updatedAt: 'desc' },
    });
    const latest = await loadLatestTyreMeasurements(
      this.prisma,
      { tenantId, siteId },
      rows.map((row) => row.id),
    );
    return {
      data: await withStorageFeeOpen(
        this.prisma,
        this.feeScope(tenantId),
        rows.map((row) =>
          this.toResponse(row, canReadCustomer, latest.get(row.id)),
        ),
      ),
    };
  }

  /** Sets stored in the same bin (tenant + site + rack) and the next free bin of the rack. */
  async binOccupancy(
    query: TyreBinOccupancyQueryDto,
  ): Promise<TyreBinOccupancyResponseDto> {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const canReadCustomer = await this.canReadCustomer();
    const binLabel = normalizeBinLabel(query.binLabel);
    const excludedSetId = query.movingSetId ?? query.excludeSetId;
    const inRack = {
      tenant_id: tenantId,
      site_id: siteId,
      location_id: query.locationId,
      status: 'IN_STORAGE' as const,
      ...(excludedSetId ? { id: { not: excludedSetId } } : {}),
    };
    const [used, ownBins] = await Promise.all([
      this.prisma.tyreSet.findMany({
        where: { ...inRack, bin_label: { not: null } },
        select: { bin_label: true },
        distinct: ['bin_label'],
        take: 1000,
      }),
      // Umlagern: the set's own bin is taken until it has left, so it is never suggested.
      query.movingSetId
        ? this.prisma.tyreSet.findMany({
            where: {
              tenant_id: tenantId,
              site_id: siteId,
              location_id: query.locationId,
              status: 'IN_STORAGE' as const,
              id: query.movingSetId,
            },
            select: { bin_label: true },
          })
        : Promise.resolve([]),
    ]);
    const usedLabels = used.map((row) => row.bin_label);
    const occupants = binLabel
      ? await this.prisma.tyreSet.findMany({
          where: {
            ...inRack,
            bin_label: { in: sameBinLabels(usedLabels, binLabel) },
          },
          select: {
            id: true,
            number: true,
            customer: {
              select: {
                id: true,
                type: canReadCustomer,
                first_name: canReadCustomer,
                last_name: canReadCustomer,
                company_name: canReadCustomer,
              },
            },
          },
          orderBy: { number: 'asc' },
          take: 5,
        })
      : [];
    return {
      occupants: occupants.map((row) => ({
        id: row.id,
        number: row.number,
        ...(canReadCustomer
          ? {
              customerName: customerNameWithContact(row.customer),
            }
          : {}),
      })),
      suggestedBinLabel: suggestFreeBinLabel(
        [...usedLabels, ...ownBins.map((row) => row.bin_label)],
        binLabel,
      ),
    };
  }

  async findOne(id: string, includeEvents = true) {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const canReadCustomer = await this.canReadCustomer();
    const row = await this.prisma.tyreSet.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      include: {
        ...tyreSetListInclude(canReadCustomer),
        events: includeEvents ? { orderBy: { occurred_at: 'desc' } } : false,
        _count: { select: { disposals: true } },
      },
    });
    if (!row) {
      throw new NotFoundException(`Tyre set ${id} not found`);
    }
    const latest = await loadLatestTyreMeasurements(
      this.prisma,
      { tenantId, siteId },
      [id],
    );
    const latestMeasurement = latest.get(id);
    const [fee] = await withPreparedSince(
      this.prisma,
      { tenantId, siteId },
      await withStorageFeeOpen(this.prisma, this.feeScope(tenantId), [
        this.toResponse(row, canReadCustomer, latestMeasurement),
      ]),
    );
    const response = {
      ...fee,
      returnedToShelfAt: await loadReturnedToShelfAt(
        this.prisma,
        { tenantId, siteId },
        id,
      ),
      /** The page loads consent data only for sets that have it (AUT-4168). */
      hasDisposalRecord: Boolean(row._count?.disposals),
    };
    if (response.events) {
      const events = row.events ?? [];
      const [details, names] = await Promise.all([
        loadTyreSetEventDetails(this.prisma, { tenantId, siteId }, events),
        canReadCustomer
          ? loadOwnerChangeNames(this.prisma, tenantId, events)
          : null,
      ]);
      response.events = response.events.map((event) => ({
        ...event,
        ...details.get(event.id),
        ...names?.get(event.id),
      }));
    }
    if (latestMeasurement) return response;
    return {
      ...response,
      recordedEvaluation: await evaluateRecordedTyreSet(
        this.prisma,
        { tenantId, siteId },
        row,
        this.clock.now(),
      ),
    };
  }

  async create(dto: CreateTyreSetDto, idempotencyKey?: string) {
    return (await this.createIdempotent(dto, idempotencyKey)).response;
  }

  async createIdempotent(
    dto: CreateTyreSetDto,
    rawIdempotencyKey?: string,
  ): Promise<{ response: TyreSetResponseDto; replayed: boolean }> {
    assertTyreStorageWrite(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const userId = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    const key = normalizeIdempotencyKey(rawIdempotencyKey);
    const idempotency =
      key && userId
        ? {
            key,
            // The confirmation is no part of what is created.
            hash: hashTyreSetCreateRequest(
              { ...dto, confirmOccupiedBin: undefined },
              userId,
              siteId,
            ),
          }
        : null;

    const replay = await this.findCreateReplay(tenantId, userId, idempotency);
    if (replay) return { response: replay, replayed: true };

    try {
      const created = await this.createSet(
        dto,
        { tenantId, siteId, userId },
        idempotency,
      );
      return { response: await this.findOne(created.id), replayed: false };
    } catch (error) {
      if (
        idempotency &&
        // A double tap: the first request holds the key and, by now, the bin.
        (error instanceof ConflictException ||
          (error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'))
      ) {
        const raced = await this.findCreateReplay(
          tenantId,
          userId,
          idempotency,
        );
        if (raced) return { response: raced, replayed: true };
      }
      throw error;
    }
  }

  private async findCreateReplay(
    tenantId: string,
    userId: string | null,
    idempotency: TyreSetCreateIdempotency | null,
  ): Promise<TyreSetResponseDto | null> {
    if (!idempotency || !userId) return null;
    const existing = await this.prisma.tyreSet.findFirst({
      where: {
        tenant_id: tenantId,
        created_by_user_id: userId,
        idempotency_key: idempotency.key,
      },
      select: { id: true, request_hash: true },
    });
    if (!existing) return null;
    if (existing.request_hash !== idempotency.hash) {
      throw tyreSetIdempotencyConflict();
    }
    return this.findOne(existing.id);
  }

  private async createSet(
    dto: CreateTyreSetDto,
    ctx: { tenantId: string; siteId: string; userId: string | null },
    idempotency: TyreSetCreateIdempotency | null,
  ): Promise<TyreSet> {
    const write = await this.planSetCreate(dto, ctx, idempotency);
    return this.prisma.$transaction(write);
  }

  /** Validates a create and returns its write, so a swap can run it in its own transaction. */
  async planSetCreate(
    dto: CreateTyreSetDto,
    ctx: { tenantId: string; siteId: string; userId: string | null },
    idempotency: TyreSetCreateIdempotency | null,
  ): Promise<(tx: Prisma.TransactionClient) => Promise<TyreSet>> {
    const { tenantId, siteId, userId } = ctx;
    const settings = await this.ensureSettings(tenantId);
    const wheels = dto.wheels ?? [];
    const measured = wheels.length > 0;
    if (measured) assertTyreCountMatchesWheels(dto.tyreCount, wheels);

    await this.assertCustomer(tenantId, dto.customerId);
    if (dto.vehicleId) {
      await this.assertVehicle(tenantId, dto.vehicleId, dto.customerId);
    }
    if (dto.locationId) {
      await this.assertLocationOnSite(tenantId, siteId, dto.locationId);
    }
    const actor = measured ? await this.assertMeasuredCreate(dto, ctx) : null;
    if (!measured && dto.workshopOrderId) {
      await this.assertWorkshopOrder(tenantId, siteId, dto.workshopOrderId);
    }

    const now = this.clock.now();
    assertTyreSetInput(dto, now);
    const planned =
      dto.plannedSwapOn != null
        ? new Date(dto.plannedSwapOn)
        : derivePlannedSwapOn(dto.season, settings, now);
    const setData = buildTyreSetCreateData(dto, ctx, planned, idempotency);
    const storageFee = await this.planCreateStorageFee(dto, tenantId);
    const canReadCustomer = await this.canReadCustomer();

    return async (tx) => {
      // Tasks, site, rack, then number: every writer locks in this order.
      await lockStorageFeeTasks(tx, tenantId, storageFee);
      if (measured) await lockSitesAndAssertActive(tx, tenantId, [siteId]);
      await assertBinFree(tx, {
        tenantId,
        siteId,
        locationId: dto.locationId,
        binLabel: setData.bin_label,
        confirmed: dto.confirmOccupiedBin,
        canReadCustomer,
      });
      const number = await allocateTyreSetNumber(tx, tenantId);
      const set = await tx.tyreSet.create({
        data: measured
          ? {
              ...setData,
              number,
              status: 'NEW',
              location_id: null,
              stored_since: null,
            }
          : {
              ...setData,
              number,
              ...(dto.locationId ? { stored_since: siteDayDate(now) } : {}),
            },
      });
      if (measured) {
        await this.writeLocationEvent(tx, {
          tenantId,
          siteId,
          set,
          eventType: 'CHECK_IN',
          occurredAt: now,
          toLocationId: dto.locationId ?? null,
          wheels,
          dto: toCheckInDto(dto),
          userId,
          actorId: actor?.id ?? null,
          measurement: {},
          storageFee,
          canReadCustomer,
        });
      } else if (dto.locationId) {
        await tx.tyreSetEvent.create({
          data: {
            tenant_id: tenantId,
            tyre_set_id: set.id,
            event_type: 'CHECK_IN',
            occurred_at: now,
            to_location_id: dto.locationId,
            workshop_order_id: dto.workshopOrderId,
            odometer: dto.odometer,
            tread_depth_mm_json: (dto.treadDepthMm ??
              undefined) as Prisma.InputJsonValue,
            bin_label: set.bin_label,
            note: dto.conditionNotes,
            created_by_user_id: userId,
          },
        });
        await applyStorageFee(
          tx,
          { tenantId, siteId, tyreSetId: set.id },
          storageFee,
        );
      }
      return set;
    };
  }

  private async planCreateStorageFee(
    dto: CreateTyreSetDto,
    tenantId: string,
  ): Promise<StorageFeePlan | undefined> {
    if (!dto.billStorageFee) return undefined;
    if (!dto.locationId) {
      throw new UnprocessableEntityException({
        code: 'TYRE_FEE_CHECK_IN_ONLY',
      });
    }
    return this.planFee(tenantId, dto);
  }

  /** Preconditions for a create that records a measurement with the CHECK_IN. */
  private async assertMeasuredCreate(
    dto: CreateTyreSetDto,
    ctx: { tenantId: string; siteId: string },
  ) {
    assertLocationEventPayload('CHECK_IN', dto.wheels ?? []);
    assertWheelSeasons(dto.season, dto.wheels ?? [], dto.confirmSeasonMismatch);
    if (!dto.vehicleId) {
      throw new UnprocessableEntityException({
        code: 'TYRE_MEASUREMENT_VEHICLE_REQUIRED',
      });
    }
    if (!dto.locationId) {
      throw new UnprocessableEntityException({
        code: 'TYRE_SET_LOCATION_REQUIRED',
      });
    }
    if (dto.workshopOrderId) {
      const order = await this.assertWorkshopOrder(
        ctx.tenantId,
        ctx.siteId,
        dto.workshopOrderId,
      );
      if (order.vehicle_id !== dto.vehicleId) {
        throw new UnprocessableEntityException({
          code: 'TYRE_MEASUREMENT_ORDER_MISMATCH',
        });
      }
    }
    return requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      ctx.tenantId,
    );
  }

  /** AUT-4196: the desk told the customer that the tyres need replacing. */
  async markCustomerInformed(id: string) {
    assertTyreStorageWrite(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const updated = await this.prisma.tyreSet.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        status: { not: 'DISPOSED' },
      },
      data: { customer_informed_at: this.clock.now() },
    });
    if (updated.count === 0) {
      throw new NotFoundException(`Tyre set ${id} not found`);
    }
    return this.findOne(id);
  }

  async update(id: string, dto: UpdateTyreSetDto) {
    assertTyreStorageWrite(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const existing = await this.prisma.tyreSet.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
    });
    if (!existing) {
      throw new NotFoundException(`Tyre set ${id} not found`);
    }
    const newOwnerId = await this.assertUpdateOwner(tenantId, existing, dto);
    assertTyreSetInput(dto, this.clock.now());
    const settings = await this.ensureSettings(tenantId);
    const userId = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    const update = buildTyreSetUpdateData(
      dto,
      existing,
      settings,
      this.clock.now(),
    );
    await this.prisma.$transaction(async (tx) => {
      if (newOwnerId) {
        await reassignTyreSetOwner(tx, {
          tenantId,
          siteId,
          tyreSetId: id,
          fromCustomerId: existing.customer_id,
          toCustomerId: newOwnerId,
          userId,
          occurredAt: this.clock.now(),
        });
      }
      await recordEditedBinChange(tx, {
        tenantId,
        siteId,
        existing,
        dto,
        userId,
        occurredAt: this.clock.now(),
      });
      await tx.tyreSet.update({ where: { id }, data: update });
    });

    return this.findOne(id);
  }

  /** Returns the new owner when the update reassigns the set; checks the vehicle against whoever owns it after. */
  private async assertUpdateOwner(
    tenantId: string,
    existing: Pick<TyreSet, 'customer_id' | 'vehicle_id'>,
    dto: UpdateTyreSetDto,
  ): Promise<string | null> {
    const newOwnerId =
      dto.customerId && dto.customerId !== existing.customer_id
        ? dto.customerId
        : null;
    if (newOwnerId) await this.assertCustomer(tenantId, newOwnerId);
    const vehicleId =
      newOwnerId && dto.vehicleId === undefined
        ? existing.vehicle_id
        : dto.vehicleId;
    if (vehicleId) {
      await this.assertVehicle(
        tenantId,
        vehicleId,
        newOwnerId ?? existing.customer_id,
      );
    }
    return newOwnerId;
  }

  async remove(id: string) {
    assertTyreStorageWrite(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const existing = await this.prisma.tyreSet.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
    });
    if (!existing) {
      throw new NotFoundException(`Tyre set ${id} not found`);
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        const eventCount = await tx.tyreSetEvent.count({
          where: { tenant_id: tenantId, tyre_set_id: id },
        });
        if (eventCount > 0) {
          throw new ConflictException(
            'Tyre sets with event history cannot be deleted; record a dispose event instead.',
          );
        }
        await tx.tyreSet.delete({ where: { id } });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        throw new ConflictException(
          'Tyre sets with event history cannot be deleted; record a dispose event instead.',
        );
      }
      throw error;
    }
    return { ok: true };
  }

  async checkIn(id: string, dto: TyreSetLocationActionDto) {
    return this.recordLocationEvent(id, 'CHECK_IN', dto);
  }

  async checkOut(
    id: string,
    dto: TyreSetLocationActionDto,
    guard?: TyreEventGuard,
  ) {
    return this.recordLocationEvent(id, 'CHECK_OUT', dto, {}, guard);
  }

  async move(id: string, dto: TyreSetLocationActionDto) {
    return this.recordLocationEvent(id, 'MOVED', dto);
  }

  /** Ledger step only: consent is checked by TyreDisposalService, which passes the guard. */
  async dispose(id: string, note: string, guard: TyreEventGuard) {
    return this.recordLocationEvent(id, 'DISPOSED', { note }, {}, guard);
  }

  /** Puts a disposed set back into storage, in the rack it was disposed from. */
  async revertDisposal(
    id: string,
    locationId: string | null,
    guard: TyreEventGuard,
  ) {
    return this.recordLocationEvent(
      id,
      'DISPOSAL_REVERTED',
      { locationId: locationId ?? undefined },
      {},
      guard,
    );
  }

  /** Condition-only ledger entry; technicians may record it. */
  async inspect(
    id: string,
    dto: TyreSetLocationActionDto,
    measurement: TyreEventMeasurementOptions = {},
  ) {
    return this.recordLocationEvent(id, 'INSPECTED', dto, measurement);
  }

  private async recordLocationEvent(
    id: string,
    eventType: LocationEventType,
    dto: TyreSetLocationActionDto,
    measurement: TyreEventMeasurementOptions = {},
    guard?: TyreEventGuard,
  ) {
    assertTyreStorageEvent(
      this.tenantContext,
      eventType,
      Boolean(dto.billStorageFee),
    );
    const write = await this.planLocationEvent(
      id,
      eventType,
      dto,
      measurement,
      guard,
    );
    await this.prisma.$transaction(write);
    return this.findOne(id);
  }

  /** Validates a ledger event and returns its write. Callers check the role. */
  async planLocationEvent(
    id: string,
    eventType: LocationEventType,
    dto: TyreSetLocationActionDto,
    measurement: TyreEventMeasurementOptions = {},
    guard?: TyreEventGuard,
  ): Promise<(tx: Prisma.TransactionClient) => Promise<void>> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const occurredAt = dto.occurredAt
      ? new Date(dto.occurredAt)
      : this.clock.now();
    const wheels = dto.wheels ?? [];
    assertLocationEventPayload(eventType, wheels);
    assertTyreCountMatchesWheels(dto.tyreCount, wheels);
    const { set, toLocationId } = await this.resolveEventTarget({
      tenantId,
      siteId,
      id,
      eventType,
      dto,
      wheels,
    });
    await this.assertEventReferences(tenantId, set, dto, wheels.length > 0);
    if (eventType === 'CHECK_IN') {
      assertWheelSeasons(set.season, wheels, dto.confirmSeasonMismatch);
    }
    const storageFee = await this.planEventStorageFee(eventType, set, dto);
    const actor = wheels.length
      ? await requireActiveCurrentUser(
          this.prisma,
          this.tenantContext,
          tenantId,
        )
      : null;
    const canReadCustomer = await this.canReadCustomer();

    return (tx) =>
      this.writeLocationEvent(tx, {
        canReadCustomer,
        tenantId,
        siteId,
        set,
        eventType,
        occurredAt,
        toLocationId,
        wheels,
        dto,
        userId: this.tenantContext.getAuthenticatedUser()?.userId ?? null,
        actorId: actor?.id ?? null,
        measurement,
        storageFee,
        guard,
      });
  }

  /** The fee is only billed with a check-in that names the order. */
  private async planEventStorageFee(
    eventType: LocationEventType,
    set: TyreSet,
    dto: TyreSetLocationActionDto,
  ): Promise<StorageFeePlan | undefined> {
    if (!dto.billStorageFee) return undefined;
    if (eventType !== 'CHECK_IN') {
      throw new UnprocessableEntityException({
        code: 'TYRE_FEE_CHECK_IN_ONLY',
      });
    }
    return this.planFee(set.tenant_id, dto);
  }

  /** AUT-4159: bills a forgotten or new-season fee for a set that is already in storage. */
  async billStorageFee(id: string, dto: BillTyreStorageFeeDto) {
    assertTyreStorageWrite(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await this.findOne(id, false); // 404 for a set of another tenant or site
    await this.assertWorkshopOrder(tenantId, siteId, dto.workshopOrderId);
    const plan = await this.planFee(tenantId, dto);
    await this.prisma.$transaction((tx) =>
      applyStorageFee(tx, { tenantId, siteId, tyreSetId: id }, plan),
    );
    return this.findOne(id);
  }

  private async planFee(
    tenantId: string,
    dto: { workshopOrderId?: string },
  ): Promise<StorageFeePlan> {
    return planStorageFee({
      settings: await this.ensureSettings(tenantId),
      orderId: dto.workshopOrderId,
      asOf: this.clock.now(),
    });
  }

  private async resolveEventTarget(
    request: EventTargetRequest,
  ): Promise<{ set: TyreSet; toLocationId: string | null }> {
    const { tenantId, siteId, id, eventType, dto, wheels } = request;
    const set = await this.prisma.tyreSet.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
    });
    if (!set) {
      throw new NotFoundException(`Tyre set ${id} not found`);
    }
    if (wheels.length > 0 && !set.vehicle_id) {
      throw new UnprocessableEntityException({
        code: 'TYRE_MEASUREMENT_VEHICLE_REQUIRED',
      });
    }
    const toLocationId = resolveEventLocationId(
      eventType,
      set.location_id,
      dto.locationId,
      set.bin_label,
      dto.binLabel,
    );
    if (toLocationId) {
      await this.assertLocationOnSite(tenantId, set.site_id, toLocationId, {
        checkType: eventType !== 'INSPECTED',
      });
    }
    return { set, toLocationId };
  }

  private async assertEventReferences(
    tenantId: string,
    set: TyreSet,
    dto: TyreSetLocationActionDto,
    measuring: boolean,
  ): Promise<void> {
    if (dto.workshopOrderId) {
      const order = await this.assertWorkshopOrder(
        tenantId,
        set.site_id,
        dto.workshopOrderId,
      );
      if (measuring && order.vehicle_id !== set.vehicle_id) {
        throw new UnprocessableEntityException({
          code: 'TYRE_MEASUREMENT_ORDER_MISMATCH',
        });
      }
    }
    if (dto.employeeId) {
      await this.assertEmployee(tenantId, dto.employeeId);
    }
  }

  private async writeLocationEvent(
    tx: Prisma.TransactionClient,
    draft: LocationEventDraft,
  ): Promise<void> {
    const { tenantId, set } = draft;
    await lockStorageFeeTasks(tx, tenantId, draft.storageFee);
    await lockMeasuredSite(tx, draft);
    await draft.guard?.(tx);
    if (draft.eventType === 'CHECK_OUT') {
      await assertOtherOwnerConfirmed(tx, {
        tenantId,
        set,
        workshopOrderId: draft.dto.workshopOrderId,
        confirmed: draft.dto.confirmOtherOwner,
      });
    }
    await cancelPendingDisposal(tx, draft);
    if (draft.eventType === 'CHECK_OUT' && draft.dto.workshopOrderId) {
      await settleOtherSetAssignment(tx, {
        tenantId,
        siteId: draft.siteId,
        workshopOrderId: draft.dto.workshopOrderId,
        tyreSetId: set.id,
        confirmed: draft.dto.confirmOtherSet === true,
        userId: draft.userId,
        now: this.clock.now(),
      });
    }
    await this.assertEventTimeline(tx, tenantId, set.id, draft.occurredAt);
    await assertPlacedBinFree(tx, draft);
    await this.applyLocationEvent(tx, draft);
    const event = await tx.tyreSetEvent.create({
      data: locationEventData(draft),
    });
    await this.writeEventMeasurement(tx, draft, event.id);
    await closePreparationsOnPlacing(tx, {
      tenantId,
      tyreSetId: set.id,
      eventType: draft.eventType,
      userId: draft.userId,
      at: this.clock.now(),
    });
    await applyStorageFee(
      tx,
      { tenantId, siteId: draft.siteId, tyreSetId: set.id },
      draft.storageFee,
    );
  }

  private async applyLocationEvent(
    tx: Prisma.TransactionClient,
    draft: LocationEventDraft,
  ): Promise<void> {
    const { tenantId, siteId, set, dto } = draft;
    const patch = applyTyreSetEvent(
      set,
      draft.eventType,
      draft.toLocationId,
      draft.occurredAt,
    );
    const nextPlannedSwapOn = await this.nextPlannedSwapOnForEvent(
      tenantId,
      set,
      draft,
    );
    const nextBinLabel = placedBinLabel(draft, 'update');
    const updated = await tx.tyreSet.updateMany({
      where: {
        id: set.id,
        tenant_id: tenantId,
        site_id: siteId,
        status: set.status,
        location_id: set.location_id,
        bin_label: set.bin_label,
      },
      data: {
        status: patch.status,
        location_id: patch.location_id,
        stored_since: patch.stored_since,
        ...(nextPlannedSwapOn !== undefined
          ? { planned_swap_on: nextPlannedSwapOn }
          : {}),
        ...(nextBinLabel !== undefined ? { bin_label: nextBinLabel } : {}),
        ...(draft.eventType === 'CHECK_IN'
          ? {
              ...summarizeTyreSetWheels(draft.wheels),
              rim_type: dto.rimType,
              tyre_count: dto.tyreCount,
            }
          : {}),
        tread_depth_mm_json: dto.treadDepthMm as Prisma.InputJsonValue,
      },
    });
    if (updated.count === 0) {
      throw new ConflictException({
        code: 'TYRE_SET_STATE_CHANGED',
        message: 'Tyre set status changed concurrently. Please refresh.',
      });
    }
  }

  /** Check-out and re-check-in replace a stale swap date with the next one. */
  private async nextPlannedSwapOnForEvent(
    tenantId: string,
    set: Pick<TyreSet, 'status' | 'season'>,
    draft: Pick<LocationEventDraft, 'eventType' | 'occurredAt'>,
  ): Promise<Date | null | undefined> {
    const refreshes =
      draft.eventType === 'CHECK_OUT' ||
      (draft.eventType === 'CHECK_IN' && set.status === 'ON_VEHICLE');
    if (!refreshes) return undefined;
    const settings = await this.ensureSettings(tenantId);
    const now = this.clock.now();
    const asOf = draft.occurredAt > now ? draft.occurredAt : now;
    return derivePlannedSwapOn(set.season, settings, asOf);
  }

  private async writeEventMeasurement(
    tx: Prisma.TransactionClient,
    draft: LocationEventDraft,
    eventId: string,
  ): Promise<void> {
    const { tenantId, set, wheels, actorId } = draft;
    if (wheels.length === 0 || !actorId || !set.vehicle_id) return;
    await assertStorageMedia(tx, {
      tenantId,
      siteId: set.site_id,
      mediaIds: wheels.flatMap((wheel) =>
        wheel.mediaId ? [wheel.mediaId] : [],
      ),
    });
    await createTyreMeasurementRow(tx, {
      mediaSource: 'storage',
      scope: { tenantId, siteId: set.site_id },
      vehicleId: set.vehicle_id,
      workshopOrderId: draft.dto.workshopOrderId ?? null,
      tyreSetId: set.id,
      tyreSetEventId: eventId,
      measuredAt: draft.occurredAt,
      actorId,
      wheels,
      weightClass: draft.dto.weightClass,
      source: draft.measurement.source,
      sourceRef: draft.measurement.sourceRef,
    });
  }

  private async assertEventTimeline(
    tx: Prisma.TransactionClient,
    tenantId: string,
    tyreSetId: string,
    occurredAt: Date,
  ): Promise<void> {
    const latestEvent = await tx.tyreSetEvent.findFirst({
      where: { tenant_id: tenantId, tyre_set_id: tyreSetId },
      orderBy: { occurred_at: 'desc' },
      select: { occurred_at: true },
    });
    if (occurredAt.getTime() > this.clock.now().getTime()) {
      throw new UnprocessableEntityException({ code: 'TYRE_EVENT_IN_FUTURE' });
    }
    if (
      latestEvent &&
      occurredAt.getTime() < latestEvent.occurred_at.getTime()
    ) {
      throw new UnprocessableEntityException({
        code: 'TYRE_EVENT_BEFORE_LATEST',
      });
    }
  }

  private assertValidSwapCalendar(dto: UpdateTyreStorageSettingsDto): void {
    this.assertSwapDay(dto.summerSwapMonth, dto.summerSwapDay, 'summer');
    this.assertSwapDay(dto.winterSwapMonth, dto.winterSwapDay, 'winter');
  }

  private assertSwapDay(month: number, day: number, label: string): void {
    const probe = new Date(Date.UTC(2024, month - 1, day));
    if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
      throw new UnprocessableEntityException({
        code: 'TYRE_SWAP_DAY_INVALID',
        message: `Invalid ${label} swap day for the given month.`,
      });
    }
  }

  private async assertEmployee(tenantId: string, employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenant_id: tenantId, is_active: true },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }
  }

  private async ensureSettings(tenantId: string) {
    return this.prisma.tyreStorageSettings.upsert({
      where: { tenant_id: tenantId },
      create: { tenant_id: tenantId },
      update: {},
    });
  }

  private async assertCustomer(tenantId: string, customerId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!customer) {
      throw new NotFoundException(`Customer ${customerId} not found`);
    }
  }

  private async assertVehicle(
    tenantId: string,
    vehicleId: string,
    customerId: string,
  ) {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      select: { id: true, customer_id: true },
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle ${vehicleId} not found`);
    }
    if (vehicle.customer_id && vehicle.customer_id !== customerId) {
      throw new UnprocessableEntityException({
        code: 'TYRE_SET_VEHICLE_CUSTOMER_MISMATCH',
      });
    }
  }

  private async assertLocationOnSite(
    tenantId: string,
    siteId: string,
    locationId: string,
    options: { checkType: boolean } = { checkType: true },
  ) {
    const location = await this.prisma.storageLocation.findFirst({
      where: {
        id: locationId,
        tenant_id: tenantId,
        site_id: siteId,
        deletedAt: null,
      },
      select: { id: true, type: true },
    });
    if (!location) {
      throw new UnprocessableEntityException({
        code: 'TYRE_LOCATION_WRONG_SITE',
      });
    }
    if (options.checkType && location.type !== 'customer_storage') {
      throw new UnprocessableEntityException({
        code: 'TYRE_LOCATION_TYPE_INVALID',
      });
    }
  }

  private async assertWorkshopOrder(
    tenantId: string,
    siteId: string,
    workshopOrderId: string,
  ) {
    const order = await this.prisma.workshopOrder.findFirst({
      where: {
        id: workshopOrderId,
        tenant_id: tenantId,
        site_id: siteId,
      },
      select: { id: true, vehicle_id: true },
    });
    if (!order) {
      throw new NotFoundException(
        `Workshop order ${workshopOrderId} not found`,
      );
    }
    return order;
  }

  private toSettingsResponse(
    settings: Prisma.TyreStorageSettingsGetPayload<object>,
  ): TyreStorageSettingsResponseDto {
    return {
      summerSwapMonth: settings.summer_swap_month,
      summerSwapDay: settings.summer_swap_day,
      winterSwapMonth: settings.winter_swap_month,
      winterSwapDay: settings.winter_swap_day,
      dueForSwapDays: settings.due_for_swap_days,
      tyreQrScanEnabled: settings.tyre_qr_scan_enabled,
      tyrePrepareListEnabled: settings.tyre_prepare_list_enabled,
      tyreStorageReceiptEnabled: settings.tyre_storage_receipt_enabled,
      prepareLeadWorkingDays: settings.prepare_lead_working_days,
      storageFeeCents: settings.storage_fee_cents,
      storageFeeDescription: settings.storage_fee_description,
      storageFeeGraceWeeks: settings.storage_fee_grace_weeks,
      storageFeeCurrentPeriod: feeOpenPeriod(settings, this.clock.now()),
      recommendationOverrides: validateTyreThresholdOverrides(
        settings.recommendation_overrides ?? {},
      ),
    };
  }

  private feeScope(tenantId: string) {
    return {
      tenantId,
      now: this.clock.now(),
      canSeeFee: canSeeTyreStorageFee(this.tenantContext),
    };
  }

  private canReadCustomer(): Promise<boolean> {
    return canReadCustomerData(this.tenantContext, this.permissionResolver);
  }

  private withoutStorageFee(response: TyreSetResponseDto): TyreSetResponseDto {
    if (canSeeTyreStorageFee(this.tenantContext)) return response;
    const floor = { ...response };
    delete floor.storageFeePeriod;
    return floor;
  }

  private toResponse(
    row: TyreSetWithRelations,
    canReadCustomer: boolean,
    latestMeasurement?: TyreMeasurementWithWheels,
  ): TyreSetResponseDto {
    return {
      ...withLatestMeasurement(
        this.withoutStorageFee(toTyreSetListRowDto(row, canReadCustomer)),
        latestMeasurement,
      ),
      events: row.events?.map((event) => ({
        id: event.id,
        eventType: event.event_type,
        occurredAt: event.occurred_at.toISOString(),
        workshopOrderId: event.workshop_order_id,
        fromLocationId: event.from_location_id,
        toLocationId: event.to_location_id,
        odometer: event.odometer,
        note: event.note,
      })),
    };
  }
}

async function lockMeasuredSite(
  tx: Prisma.TransactionClient,
  draft: LocationEventDraft,
): Promise<void> {
  if (draft.wheels.length === 0) return;
  await lockSitesAndAssertActive(tx, draft.tenantId, [draft.set.site_id]);
}

/** Einlagern and Umlagern ask before a second set goes into a bin. */
async function assertPlacedBinFree(
  tx: Prisma.TransactionClient,
  draft: LocationEventDraft,
): Promise<void> {
  if (draft.eventType !== 'CHECK_IN' && draft.eventType !== 'MOVED') return;
  await assertBinFree(tx, {
    tenantId: draft.tenantId,
    siteId: draft.siteId,
    locationId: draft.toLocationId,
    binLabel: eventBinLabel(draft),
    setId: draft.set.id,
    confirmed: draft.dto.confirmOccupiedBin,
    canReadCustomer: draft.canReadCustomer,
  });
}

/** Handing the wheels back ends a marked disposal (AUT-4168). */
async function cancelPendingDisposal(
  tx: Prisma.TransactionClient,
  draft: LocationEventDraft,
): Promise<void> {
  if (draft.eventType !== 'CHECK_OUT') return;
  await tx.tyreSetDisposal.updateMany({
    where: {
      tenant_id: draft.tenantId,
      tyre_set_id: draft.set.id,
      state: 'PENDING',
    },
    data: {
      state: 'CANCELLED',
      closed_at: draft.occurredAt,
      closed_by_user_id: draft.userId,
    },
  });
}

/**
 * Fach written by a placing event. An explicit Fach always wins; a MOVED to
 * another rack without one clears the old Fach (it belongs to the old rack).
 * `undefined` means the set keeps its Fach.
 */
function placedBinLabel(
  draft: LocationEventDraft,
  mode: 'update' | 'event',
): string | null | undefined {
  const { eventType, dto, set, toLocationId } = draft;
  if (eventType !== 'CHECK_IN' && eventType !== 'MOVED') {
    return mode === 'event' ? set.bin_label : undefined;
  }
  if (dto.binLabel !== undefined) return normalizeBinLabel(dto.binLabel);
  if (eventType === 'MOVED' && toLocationId !== set.location_id) return null;
  return mode === 'event' ? set.bin_label : undefined;
}

/** Fach at event time: the new Fach for CHECK_IN/MOVED, else the one left. */
function eventBinLabel(draft: LocationEventDraft): string | null {
  return placedBinLabel(draft, 'event') ?? null;
}

function locationEventData(
  draft: LocationEventDraft,
): Prisma.TyreSetEventUncheckedCreateInput {
  const { tenantId, set, dto } = draft;
  return {
    tenant_id: tenantId,
    tyre_set_id: set.id,
    event_type: draft.eventType,
    occurred_at: draft.occurredAt,
    workshop_order_id: dto.workshopOrderId,
    from_location_id: set.location_id,
    to_location_id: draft.toLocationId,
    odometer: dto.odometer,
    tread_depth_mm_json: dto.treadDepthMm as Prisma.InputJsonValue,
    note: dto.note,
    employee_id: dto.employeeId,
    created_by_user_id: draft.userId,
    bin_label: eventBinLabel(draft),
    ...(draft.eventType === 'MOVED' ? { from_bin_label: set.bin_label } : {}),
  };
}

/** Counter photos must exist in this tenant and site and may be attached to one wheel only. */
async function assertStorageMedia(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; siteId: string; mediaIds: string[] },
): Promise<void> {
  const ids = [...new Set(input.mediaIds)];
  if (ids.length === 0) return;
  const found = await tx.tyreStorageMedia.count({
    where: {
      tenant_id: input.tenantId,
      site_id: input.siteId,
      id: { in: ids },
      wheel_readings: { none: {} },
    },
  });
  if (found !== ids.length || ids.length !== input.mediaIds.length) {
    throw new BadRequestException({ code: 'TYRE_MEASUREMENT_MEDIA_INVALID' });
  }
}

function assertLocationEventPayload(
  eventType: LocationEventType,
  wheels: CreateTyreWheelDto[],
): void {
  if (wheels.length > 0 && !MEASURED_EVENT_TYPES.includes(eventType)) {
    throw new BadRequestException({
      code: 'TYRE_MEASUREMENT_EVENT_INVALID',
    });
  }
  if (eventType !== 'CHECK_IN' && wheels.some((wheel) => wheel.mediaId)) {
    throw new BadRequestException({
      code: 'TYRE_MEASUREMENT_MEDIA_INVALID',
    });
  }
}

/** A stated number of wheels must be the number of measured wheels. */
function assertTyreCountMatchesWheels(
  tyreCount: number | undefined,
  wheels: CreateTyreWheelDto[],
): void {
  if (tyreCount !== undefined && tyreCount !== wheels.length) {
    throw new BadRequestException({ code: 'TYRE_SET_COUNT_MISMATCH' });
  }
}

function normalizeFeeDescription(
  value: string | null | undefined,
): string | null | undefined {
  if (value === undefined || value === null) return value;
  return value.trim() || null;
}

function toCheckInDto(dto: CreateTyreSetDto): TyreSetLocationActionDto {
  return {
    locationId: dto.locationId,
    binLabel: dto.binLabel,
    odometer: dto.odometer,
    note: dto.conditionNotes,
    treadDepthMm: dto.treadDepthMm,
    wheels: dto.wheels,
    weightClass: dto.weightClass,
    workshopOrderId: dto.workshopOrderId,
    confirmOccupiedBin: dto.confirmOccupiedBin,
    confirmSeasonMismatch: dto.confirmSeasonMismatch,
  };
}

function newSetTyreCount(dto: CreateTyreSetDto): number {
  return dto.tyreCount ?? (dto.wheels?.length || 4);
}

function buildTyreSetCreateData(
  dto: CreateTyreSetDto,
  ctx: { tenantId: string; siteId: string; userId: string | null },
  planned: Date | null,
  idempotency: TyreSetCreateIdempotency | null,
): Omit<Prisma.TyreSetUncheckedCreateInput, 'number'> {
  return {
    tenant_id: ctx.tenantId,
    customer_id: dto.customerId,
    vehicle_id: dto.vehicleId ?? null,
    site_id: ctx.siteId,
    location_id: dto.locationId ?? null,
    label: normalizeTyreSetLabel(dto.label),
    season: dto.season,
    tyre_count: newSetTyreCount(dto),
    rim_type: dto.rimType ?? null,
    brand: dto.brand ?? null,
    model: dto.model ?? null,
    dimension: dto.dimension ?? null,
    dot_codes: dto.dotCodes ?? [],
    tread_depth_mm_json: (dto.treadDepthMm ??
      undefined) as Prisma.InputJsonValue,
    condition_notes: dto.conditionNotes ?? null,
    status: dto.locationId ? 'IN_STORAGE' : 'NEW',
    stored_since: null,
    planned_swap_on: planned,
    bin_label: normalizeBinLabel(dto.binLabel),
    created_by_user_id: ctx.userId,
    idempotency_key: idempotency?.key ?? null,
    request_hash: idempotency?.hash ?? null,
  };
}

function resolveEventLocationId(
  eventType: LocationEventType,
  currentLocationId: string | null,
  requestedLocationId: string | undefined,
  currentBinLabel: string | null,
  requestedBinLabel: string | null | undefined,
): string | null {
  if (eventType === 'CHECK_OUT' || eventType === 'DISPOSED') return null;
  if (eventType === 'INSPECTED') return currentLocationId;
  if (eventType === 'DISPOSAL_REVERTED') return requestedLocationId ?? null;
  const requiredTarget = requestedLocationId ?? currentLocationId;
  if (!requiredTarget) {
    throw new UnprocessableEntityException({
      code: 'TYRE_SET_LOCATION_REQUIRED',
    });
  }
  const nextBinLabel =
    requestedBinLabel !== undefined
      ? normalizeBinLabel(requestedBinLabel)
      : currentBinLabel;
  if (
    eventType === 'MOVED' &&
    requiredTarget === currentLocationId &&
    binKey(nextBinLabel) === binKey(currentBinLabel)
  ) {
    throw new UnprocessableEntityException({
      code: 'TYRE_MOVE_DESTINATION_SAME',
    });
  }
  return requiredTarget;
}
