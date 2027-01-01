import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WorkshopCheckIn, WorkshopCheckInStatus } from '@prisma/client';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import type {
  CompleteWorkshopCheckInDto,
  CompleteWorkshopCheckInWithoutCustomerDto,
  CreateWorkshopCheckInDto,
  UpdateWorkshopCheckInDto,
  WorkshopCheckInResponseDto,
} from './dto/workshop-check-in.dto.js';
import {
  DEFAULT_CHECK_IN_CONDITION_JSON,
  EMPTY_DAMAGE_MARKERS_JSON,
} from './workshop-check-in.defaults.js';
import { assertCheckInDamageMarkerContract } from './workshop-check-in-damage-marker-validation.js';
import { serializeCheckInDamageMarkers } from './workshop-check-in-damage-markers.js';
import { assertCheckInDamageMarkerMediaIds } from './workshop-check-in-media-validation.js';
import { toWorkshopCheckInResponse } from './workshop-check-in.mapper.js';
import { CHECK_IN_ERROR_CODES } from './workshop-check-in.rules.js';
import { resolveEstimateScope } from './workshop-estimate-scope.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertCheckInDraftForMutation } from './workshop-check-in-immutability.js';
import { ensureAnnahmeInspectionForOrder } from './workshop-check-in-annahme.helpers.js';
import { lockWorkshopOrderForUpdate } from './workshop-check-in-lock.helpers.js';
import {
  CHECK_IN_ABSENT_ACKNOWLEDGEMENT_VERSION,
  CHECK_IN_ACKNOWLEDGEMENT_VERSION,
  resolveCheckInAbsentAcknowledgementText,
  resolveCheckInAcknowledgementText,
} from './workshop-check-in-acknowledgement.js';
import {
  hashCheckInDeviceEvidence,
  hashCheckInIpEvidence,
} from './workshop-check-in-request-evidence.js';
import {
  assertCheckInOrderStatusAllowed,
  assertOrderInSite,
  findMutableOrder,
} from './workshop-check-in-order.helpers.js';
import { checkInVehicleValuePatch } from './workshop-check-in-vehicle-values.js';
import { syncKeyTagToOrder } from './workshop-key-tag.js';
import {
  ensureInspectionLinked,
  isCheckInUniqueViolation,
  resolveCreateUniqueViolation,
} from './workshop-check-in-create.helpers.js';
import {
  assertCompletedSignatureMatches,
  findSignatureMediaId,
  loadSignatureEvidence,
  signatureRequiredException,
} from './workshop-check-in-signature.helpers.js';
import { freezeCheckInDraft } from './workshop-check-in-complete-write.js';
import { receivingAdvisorId } from './workshop-service-advisor.js';
import {
  assertCompletedAbsenceMatches,
  requireCheckInRecorderName,
} from './workshop-check-in-absent.helpers.js';

/** Draft saves are autosaved often: at most one realtime event per order in this window. */
const DRAFT_EMIT_THROTTLE_MS = 1000;

export type WorkshopCheckInCreateResult = {
  body: WorkshopCheckInResponseDto;
  created: boolean;
};

@Injectable()
export class WorkshopCheckInService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly mediaStorage: MechanicMediaStorage,
    private readonly realtime: DashboardRealtimeService,
  ) {}

  /** Per `tenantId:orderId`: an open throttle window, `pending` when a save was suppressed inside it. */
  private readonly draftEmitWindows = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; pending: boolean }
  >();

  /** AUT-2718: type, id and site only; never any check-in content. Call after commit. */
  private emitOrderUpdated(
    tenantId: string,
    siteId: string,
    orderId: string,
  ): void {
    this.realtime.emitEntityUpdated(tenantId, {
      type: 'WORKSHOP_ORDER',
      action: 'UPDATED',
      entityId: orderId,
      siteId,
    });
  }

  /** Leading emit, then at most one trailing emit when saves were suppressed inside the window. */
  private emitDraftUpdated(
    tenantId: string,
    siteId: string,
    orderId: string,
  ): void {
    const key = `${tenantId}:${orderId}`;
    const open = this.draftEmitWindows.get(key);
    if (open) {
      open.pending = true;
      return;
    }
    this.emitOrderUpdated(tenantId, siteId, orderId);
    const entry = {
      pending: false,
      timer: setTimeout(() => {
        this.draftEmitWindows.delete(key);
        if (entry.pending) {
          this.emitOrderUpdated(tenantId, siteId, orderId);
        }
      }, DRAFT_EMIT_THROTTLE_MS),
    };
    entry.timer.unref();
    this.draftEmitWindows.set(key, entry);
  }

  async create(
    orderId: string,
    dto: CreateWorkshopCheckInDto,
  ): Promise<WorkshopCheckInCreateResult> {
    const { tenantId, siteId } = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });

    await findMutableOrder(this.prisma, tenantId, siteId, orderId);

    const existingByOrder = await this.prisma.workshopCheckIn.findFirst({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
    });
    if (existingByOrder) {
      if (existingByOrder.id === dto.id) {
        const linked = await ensureInspectionLinked(
          this.prisma,
          tenantId,
          existingByOrder.id,
        );
        if (!linked) {
          throw new NotFoundException('Workshop check-in not found');
        }
        return {
          body: await this.toResponse(linked),
          created: false,
        };
      }
      throw new ConflictException({
        code: CHECK_IN_ERROR_CODES.CHECK_IN_EXISTS,
        message: 'This workshop order already has a check-in record.',
        existing_check_in_id: existingByOrder.id,
      });
    }

    const existingById = await this.prisma.workshopCheckIn.findFirst({
      where: { tenant_id: tenantId, id: dto.id },
    });
    // The same request sent twice can commit between the two reads: then this is the check-in of this order.
    if (existingById?.workshop_order_id === orderId) {
      return this.resolveConcurrentCreate(tenantId, orderId, dto.id);
    }
    if (existingById) {
      throw new ConflictException({
        code: CHECK_IN_ERROR_CODES.CHECK_IN_EXISTS,
        message: 'Check-in id is already used for another workshop order.',
      });
    }

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await lockSitesAndAssertActive(tx, tenantId, [siteId]);
        await lockWorkshopOrderForUpdate(tx, tenantId, orderId);
        const order = await tx.workshopOrder.findFirst({
          where: { id: orderId, tenant_id: tenantId, site_id: siteId },
          select: {
            id: true,
            status: true,
            odometer: true,
            fuel_level: true,
            odometer_unreadable: true,
            fuel_level_unreadable: true,
            key_tag: true,
          },
        });
        if (!order) {
          throw new NotFoundException('Workshop order not found');
        }
        assertCheckInOrderStatusAllowed(order.status);

        const inspectionId = await ensureAnnahmeInspectionForOrder(
          tx,
          tenantId,
          orderId,
        );

        return tx.workshopCheckIn.create({
          data: {
            id: dto.id,
            tenant_id: tenantId,
            workshop_order_id: orderId,
            status: WorkshopCheckInStatus.DRAFT,
            revision: 1,
            condition_json: DEFAULT_CHECK_IN_CONDITION_JSON,
            damage_markers_json: EMPTY_DAMAGE_MARKERS_JSON,
            items_left: '',
            key_count: 0,
            key_tag: order.key_tag ?? '',
            warning_lights: [],
            odometer: order.odometer,
            fuel_level: order.fuel_level,
            odometer_unreadable: order.odometer_unreadable,
            fuel_level_unreadable: order.fuel_level_unreadable,
            inspection_id: inspectionId,
          },
        });
      });

      const body = await this.toResponse(created);
      this.emitOrderUpdated(tenantId, siteId, orderId);
      return { body, created: true };
    } catch (error) {
      if (!isCheckInUniqueViolation(error)) {
        throw error;
      }
      return this.resolveConcurrentCreate(tenantId, orderId, dto.id);
    }
  }

  private async resolveConcurrentCreate(
    tenantId: string,
    orderId: string,
    requestedId: string,
  ): Promise<WorkshopCheckInCreateResult> {
    const body = await resolveCreateUniqueViolation(
      this.prisma,
      (row) => this.toResponse(row),
      tenantId,
      orderId,
      requestedId,
    );
    return { body, created: false };
  }

  async get(orderId: string): Promise<WorkshopCheckInResponseDto | null> {
    const { tenantId, siteId } = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    await assertOrderInSite(this.prisma, tenantId, siteId, orderId);

    const row = await this.prisma.workshopCheckIn.findFirst({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
    });
    if (!row) {
      return null;
    }

    return this.toResponse(row);
  }

  async updateDraft(
    orderId: string,
    dto: UpdateWorkshopCheckInDto,
  ): Promise<WorkshopCheckInResponseDto> {
    const { tenantId, siteId } = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    await findMutableOrder(this.prisma, tenantId, siteId, orderId);

    const checkIn = await this.prisma.workshopCheckIn.findFirst({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
      select: { id: true },
    });
    if (!checkIn) {
      throw new NotFoundException('Workshop check-in not found');
    }

    if (dto.damage_markers !== undefined) {
      assertCheckInDamageMarkerContract(dto.damage_markers);
      await assertCheckInDamageMarkerMediaIds(
        this.prisma,
        tenantId,
        checkIn.id,
        dto.damage_markers,
      );
    }

    const draftWhere = {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      revision: dto.expected_revision,
      status: WorkshopCheckInStatus.DRAFT,
    } satisfies Prisma.WorkshopCheckInWhereInput;

    const data: Prisma.WorkshopCheckInUpdateManyMutationInput = {
      revision: { increment: 1 },
    };

    if (dto.condition !== undefined) {
      data.condition_json = {
        schema_version: 1,
        tyre_season: dto.condition.tyre_season,
        exterior_notes: dto.condition.exterior_notes,
        interior_notes: dto.condition.interior_notes,
      };
    }
    if (dto.damage_markers !== undefined) {
      data.damage_markers_json = serializeCheckInDamageMarkers(
        dto.damage_markers,
      );
    }
    if (dto.items_left !== undefined) {
      data.items_left = dto.items_left;
    }
    if (dto.key_count !== undefined) {
      data.key_count = dto.key_count;
    }
    if (dto.key_tag !== undefined) {
      data.key_tag = dto.key_tag.trim();
    }
    if (dto.warning_lights !== undefined) {
      data.warning_lights = [...new Set(dto.warning_lights)];
    }
    Object.assign(data, checkInVehicleValuePatch(dto));

    const nextRevision = dto.expected_revision + 1;

    const response = await this.prisma.$transaction(async (tx) => {
      // A stale revision throws below and rolls this back.
      await syncKeyTagToOrder(tx, { tenantId, siteId, orderId }, dto.key_tag);
      const { count } = await tx.workshopCheckIn.updateMany({
        where: draftWhere,
        data,
      });

      if (count === 0) {
        const row = await tx.workshopCheckIn.findFirst({
          where: { tenant_id: tenantId, workshop_order_id: orderId },
        });
        if (!row) {
          throw new NotFoundException('Workshop check-in not found');
        }
        if (row.status === WorkshopCheckInStatus.COMPLETED) {
          assertCheckInDraftForMutation(row.status);
        }
        throw new ConflictException({
          code: CHECK_IN_ERROR_CODES.CHECK_IN_CONFLICT,
          message: 'Check-in revision is stale. Reload and retry.',
        });
      }

      const updated = await tx.workshopCheckIn.findFirst({
        where: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          revision: nextRevision,
        },
      });
      if (!updated) {
        throw new ConflictException({
          code: CHECK_IN_ERROR_CODES.CHECK_IN_CONFLICT,
          message: 'Check-in revision is stale. Reload and retry.',
        });
      }

      return this.toResponse(updated);
    });
    this.emitDraftUpdated(tenantId, siteId, orderId);
    return response;
  }

  async complete(
    orderId: string,
    dto: CompleteWorkshopCheckInDto,
    requestEvidence: {
      userAgent?: string;
      ip?: string;
    } = {},
  ): Promise<WorkshopCheckInResponseDto> {
    const { tenantId, siteId } = await this.completionScope(orderId);

    const completedByUserId =
      this.tenantContext.getAuthenticatedUser()?.userId ?? null;

    const signedByName = dto.signed_by_name.trim();
    if (!signedByName) {
      throw signatureRequiredException();
    }

    const draftForSignature = await this.prisma.workshopCheckIn.findFirst({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
      select: { id: true, status: true },
    });
    if (!draftForSignature) {
      throw new NotFoundException('Workshop check-in not found');
    }
    if (draftForSignature.status === WorkshopCheckInStatus.COMPLETED) {
      const completed = await this.prisma.workshopCheckIn.findFirst({
        where: { tenant_id: tenantId, workshop_order_id: orderId },
      });
      if (!completed) {
        throw new NotFoundException('Workshop check-in not found');
      }
      return assertCompletedSignatureMatches(
        this.prisma,
        tenantId,
        draftForSignature.id,
        completed,
        dto,
      );
    }

    const signatureEvidence = await loadSignatureEvidence(
      this.prisma,
      this.mediaStorage,
      {
        tenantId,
        orderId,
        checkInId: draftForSignature.id,
        signatureMediaId: dto.signature_media_id,
      },
    );

    const signedAt = new Date();
    const deviceHash = hashCheckInDeviceEvidence(
      tenantId,
      requestEvidence.userAgent,
    );
    const ipHash = hashCheckInIpEvidence(tenantId, requestEvidence.ip);
    const acknowledgementText = resolveCheckInAcknowledgementText(
      dto.acknowledgement_locale,
    );
    if (dto.acknowledgement_version !== CHECK_IN_ACKNOWLEDGEMENT_VERSION) {
      throw signatureRequiredException();
    }

    return this.freezeAndRespond(
      { tenantId, siteId, orderId },
      {
        expectedRevision: dto.expected_revision,
        completedAt: signedAt,
        completedByUserId,
        signature: {
          media_id: signatureEvidence.mediaId,
          content_sha256: signatureEvidence.contentSha256,
          signed_by_name: signedByName,
          signed_at: signedAt,
          acknowledgement_version: CHECK_IN_ACKNOWLEDGEMENT_VERSION,
          acknowledgement_text: acknowledgementText,
        },
        data: {
          signed_by_name: signedByName,
          signed_at: signedAt,
          acknowledgement_version: CHECK_IN_ACKNOWLEDGEMENT_VERSION,
          acknowledgement_text: acknowledgementText,
          device_hash: deviceHash,
          ip_hash: ipHash,
        },
        replay: (completed) =>
          assertCompletedSignatureMatches(
            this.prisma,
            tenantId,
            completed.id,
            completed,
            dto,
          ),
      },
    );
  }

  /** AUT-3913: the customer is not there, so staff complete with a reason instead of a signature. */
  async completeWithoutCustomer(
    orderId: string,
    dto: CompleteWorkshopCheckInWithoutCustomerDto,
    requestEvidence: { userAgent?: string; ip?: string } = {},
  ): Promise<WorkshopCheckInResponseDto> {
    const { tenantId, siteId } = await this.completionScope(orderId);
    const authUser = this.tenantContext.getAuthenticatedUser();
    const userId = authUser?.userId ?? null;
    const recordedByName = await requireCheckInRecorderName(
      this.prisma,
      tenantId,
      authUser,
    );

    const completedAt = new Date();
    const acknowledgement = {
      acknowledgement_version: CHECK_IN_ABSENT_ACKNOWLEDGEMENT_VERSION,
      acknowledgement_text: resolveCheckInAbsentAcknowledgementText(
        dto.acknowledgement_locale,
      ),
    };

    return this.freezeAndRespond(
      { tenantId, siteId, orderId },
      {
        expectedRevision: dto.expected_revision,
        completedAt,
        completedByUserId: userId,
        signature: null,
        customerAbsent: {
          reason: dto.reason,
          recorded_by_name: recordedByName,
          ...acknowledgement,
        },
        data: {
          customer_absent_reason: dto.reason,
          ...acknowledgement,
          device_hash: hashCheckInDeviceEvidence(
            tenantId,
            requestEvidence.userAgent,
          ),
          ip_hash: hashCheckInIpEvidence(tenantId, requestEvidence.ip),
        },
        replay: async (completed) => {
          assertCompletedAbsenceMatches(completed, dto.reason);
          return this.toResponse(completed);
        },
      },
    );
  }

  private async completionScope(orderId: string) {
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    await findMutableOrder(this.prisma, scope.tenantId, scope.siteId, orderId);
    return scope;
  }

  /** Freezes the draft in one transaction and announces the order only when this request completed it. */
  private async freezeAndRespond(
    scope: { tenantId: string; siteId: string; orderId: string },
    evidence: Omit<
      Parameters<typeof freezeCheckInDraft<WorkshopCheckInResponseDto>>[1],
      keyof typeof scope | 'receivingAdvisorId'
    >,
  ): Promise<WorkshopCheckInResponseDto> {
    const advisorId = await receivingAdvisorId(
      this.prisma,
      this.tenantContext.getAuthenticatedUser(),
      scope.tenantId,
    );
    const { response, completedNow } = await this.prisma.$transaction(
      async (tx) => {
        const result = await freezeCheckInDraft(tx, {
          ...scope,
          ...evidence,
          receivingAdvisorId: advisorId,
        });
        if ('replayed' in result) {
          return { response: result.replayed, completedNow: false };
        }
        return {
          response: await this.toResponse(result.completed),
          completedNow: true,
        };
      },
    );
    if (completedNow) {
      this.emitOrderUpdated(scope.tenantId, scope.siteId, scope.orderId);
    }
    return response;
  }

  private async toResponse(
    row: WorkshopCheckIn,
  ): Promise<WorkshopCheckInResponseDto> {
    const signatureMediaId = await findSignatureMediaId(
      this.prisma,
      row.tenant_id,
      row.id,
    );
    return toWorkshopCheckInResponse(row, signatureMediaId);
  }
}
