import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AuditLogAction,
  PickerlContactChannel,
  type Prisma,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { projectVehicleListOperationalFields } from '../common/projections/vehicle-entity.projection.js';
import { CustomerConsentService } from '../customer-consent/customer-consent.service.js';
import { CustomerContactHintService } from '../customer-consent/customer-contact-hint.service.js';
import { withCanonicalPhones } from '../customer/customer-phones.js';
import { EffectiveCapabilitiesService } from '../common/country-pack/effective-capabilities.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  PickerlContactHistoryResponseDto,
  PickerlContactLogResponseDto,
  RecordPickerlContactDto,
} from './dto/pickerl-contact.dto.js';
import type {
  HidePickerlVehicleDto,
  PickerlHiddenDto,
} from './dto/pickerl-hide.dto.js';
import { toOpenPickerlOrder } from './pickerl/open-pickerl-order.js';
import { attachPickerlDue } from './pickerl/attach-pickerl-due.js';
import { toViennaDayString } from './pickerl/pickerl-date.util.js';
import { selectPickerlComputationRecords } from './pickerl/apply-pickerl-record-selection.js';
import {
  assertPickerlContactDueMonth,
  assertPickerlContactTimestamp,
  resolvePreviousPickerlDueMonth,
} from './pickerl/validate-pickerl-contact.js';
import {
  indexEffectiveHides,
  toPickerlHiddenDto,
} from './pickerl/pickerl-hidden.js';
import { stripVehicleIdentityResolutionState } from './vehicle-identity.util.js';
import { VehiclePersistenceService } from './vehicle-persistence.service.js';
import { VehiclePickerlBarrierService } from './vehicle-pickerl-barrier.service.js';
import {
  VehiclePickerlQueryBuilder,
  type VehiclePickerlQuery,
} from './vehicle-pickerl-query.builder.js';

const EXPORT_BATCH_SIZE = 500;

export interface VehiclePickerlScope {
  tenantId: string;
  authorizedSiteIds: readonly string[];
  /** Calls a vehicle without site. */
  activeSiteId: string | null;
}

export interface VehiclePickerlOpenOrderScope {
  tenantId: string;
  authorizedSiteIds: readonly string[];
  activeSiteId: string | null;
}

export interface VehiclePickerlContactScope {
  tenantId: string;
  /** Calls a vehicle without site. */
  activeSiteId?: string | null;
  userId?: string | null;
}

@Injectable()
export class VehiclePickerlDueService {
  constructor(
    private readonly persistence: VehiclePersistenceService,
    private readonly pickerlBarriers: VehiclePickerlBarrierService,
    private readonly prisma: PrismaService,
    private readonly customerConsent: CustomerConsentService,
    private readonly auditService: AuditService,
    private readonly contactHints: CustomerContactHintService,
    @Optional()
    private readonly capabilities?: EffectiveCapabilitiesService,
  ) {}

  /**
   * One page of the Pickerl due list. Status, window, contact filter, sort and count run in the
   * database (AUT-1820); only the requested rows are loaded and enriched.
   */
  async listDuePage(
    query: VehiclePickerlQuery,
    scope: VehiclePickerlScope,
    today: Date,
    page: { offset: number; limit: number },
  ) {
    const contactedDueMonths = query.contacted
      ? await this.persistence.findPickerlContactDueMonths(scope.tenantId)
      : undefined;
    const outcome =
      query.contacted === 'no_answer'
        ? 'NO_ANSWER'
        : query.contacted === 'declined'
          ? 'DECLINED'
          : null;
    const contactedOutcomeMatches = outcome
      ? await this.persistence.findPickerlLatestOutcomeMatches(
          scope.tenantId,
          outcome,
        )
      : undefined;
    const followUpDueMatches =
      query.followUp === 'due'
        ? await this.persistence.findPickerlFollowUpDueMatches(
            scope.tenantId,
            toViennaDayString(today),
          )
        : undefined;
    const phoneConsentVehicleIds = await this.findPhoneConsentVehicleIds(
      query,
      scope,
    );
    const hiddenVehicles = await this.persistence.findPickerlHiddenRows(
      scope.tenantId,
    );
    const ranked = await this.persistence.findPickerlDueRankedPage(
      scope.tenantId,
      {
        today,
        windowEndDate: VehiclePickerlQueryBuilder.resolveWindowEnd(
          query,
          today,
        ),
        status: query.status,
        excludeUnknown: query.exclude_unknown === 'true',
        contacted: query.contacted,
        contactedDays: query.contactedDays,
        search: VehiclePickerlQueryBuilder.buildSearchWhere(query.search),
        contactedDueMonths,
        contactedOutcomeMatches,
        followUpDue: query.followUp === 'due' ? true : undefined,
        followUpDueMatches,
        phoneConsent: query.phoneConsent,
        phoneConsentVehicleIds,
        hiddenVehicles,
        // A German active site lists the HU/AU dates, any other the §57a ones (AUT-4309).
        huAu: (await this.capabilities?.resolve())?.huAu === true,
        onlyHidden: 'hidden' in query && query.hidden === 'only',
      },
      page,
    );
    const rows = await this.enrichDueRows(ranked.ids, query, scope, today);
    return { rows, total: ranked.total };
  }

  /** Vehicles whose site may call the keeper: ledger candidates, checked by the consent rules. */
  private async findPhoneConsentVehicleIds(
    query: VehiclePickerlQuery,
    scope: VehiclePickerlScope,
  ): Promise<string[] | undefined> {
    if (!query.phoneConsent) {
      return undefined;
    }
    const vehicles = await this.persistence.findPhoneConsentCandidateVehicles(
      scope.tenantId,
    );
    const allowed = await this.customerConsent.loadPhoneConsentBySite(
      scope.tenantId,
      vehicles.map((vehicle) => ({
        customerId: vehicle.customer_id,
        siteId: vehicle.site_id ?? scope.activeSiteId,
      })),
    );
    return vehicles.filter((_, index) => allowed[index]).map(({ id }) => id);
  }

  /** Every matching row for the CSV export, loaded in id batches. */
  async listDueAll(
    query: VehiclePickerlQuery,
    scope: VehiclePickerlScope,
    today: Date,
  ) {
    const all: Awaited<ReturnType<VehiclePickerlDueService['enrichDueRows']>> =
      [];
    for (let offset = 0; ; offset += EXPORT_BATCH_SIZE) {
      const { rows, total } = await this.listDuePage(query, scope, today, {
        offset,
        limit: EXPORT_BATCH_SIZE,
      });
      all.push(...rows);
      if (rows.length === 0 || offset + rows.length >= total) {
        return all;
      }
    }
  }

  private async enrichDueRows(
    ids: string[],
    query: VehiclePickerlQuery,
    scope: VehiclePickerlScope,
    today: Date,
  ) {
    const vehicles = await this.persistence.findPickerlVehiclesByIds(
      scope.tenantId,
      ids,
    );
    const byId = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]));
    const ordered = ids
      .map((id) => byId.get(id))
      .filter((vehicle): vehicle is NonNullable<typeof vehicle> =>
        Boolean(vehicle),
      );
    const projected =
      projectVehicleListOperationalFields(
        ordered.map(stripVehicleIdentityResolutionState),
        scope.authorizedSiteIds,
      ) ?? [];

    const barrierMap = await this.pickerlBarriers.loadBarrierFlagsByVehicleIds(
      scope.tenantId,
      projected.map((vehicle) => vehicle.id),
    );
    const withDue = projected.map((vehicle) =>
      attachPickerlDue(
        { ...vehicle, pickerl_barriers: barrierMap.get(vehicle.id) },
        today,
      ),
    );
    // The ranking already left out (or, for hidden=only, kept only) the effective hides; this labels them.
    const hiddenByVehicle = indexEffectiveHides(
      withDue,
      await this.persistence.findPickerlHiddenVehicles(
        scope.tenantId,
        withDue.map((vehicle) => vehicle.id),
      ),
    );
    const contactRows = withDue.map((vehicle) => ({
      customerId: vehicle.customer_id,
      siteId: byId.get(vehicle.id)?.site_id ?? scope.activeSiteId,
    }));
    const [contactLogs, phoneStates, hints] = await Promise.all([
      this.persistence.findPickerlContactLogs(
        scope.tenantId,
        withDue.map((vehicle) => vehicle.id),
      ),
      this.customerConsent.loadPhoneContactStateBySite(
        scope.tenantId,
        contactRows,
      ),
      this.contactHints.loadHints(scope.tenantId, contactRows),
    ]);

    return withDue.map((vehicle, index) => {
      const dueMonth = vehicle.pickerl_due.due_month ?? null;
      const latestContact = contactLogs.find(
        (log) =>
          log.vehicle_id === vehicle.id &&
          log.customer_id === vehicle.customer_id &&
          (log.due_month ?? null) === dueMonth,
      );
      const hidden = hiddenByVehicle.get(vehicle.id);
      return {
        ...withAuthorizedBlockReason(vehicle, hints[index]),
        customer_hint: hints[index],
        pickerl_hidden: hidden
          ? toPickerlHiddenDto(
              hidden,
              formatActorName(hidden.hidden_by_member?.user),
            )
          : null,
        ...mapLatestContact(latestContact),
        phone_consent_allowed: phoneStates[index] === 'GRANTED',
        phone_contact: phoneStates[index],
      };
    });
  }

  /** Adds the newest open Pickerl order to each row of an already paged list. */
  async attachOpenOrders<TRow extends { id: string }>(
    pageRows: TRow[],
    scope: VehiclePickerlOpenOrderScope,
  ) {
    const vehicleIds = pageRows.map((vehicle) => vehicle.id);
    const openOrders =
      vehicleIds.length === 0 || scope.authorizedSiteIds.length === 0
        ? []
        : await this.persistence.findOpenPickerlOrders(
            scope.tenantId,
            scope.authorizedSiteIds,
            vehicleIds,
          );
    const openOrderByVehicle = indexOpenOrdersByVehicle(openOrders);

    return pageRows.map((vehicle) => {
      const openOrder = openOrderByVehicle.get(vehicle.id);
      return {
        ...vehicle,
        open_pickerl_order: openOrder
          ? toOpenPickerlOrder(openOrder, scope.activeSiteId)
          : null,
      };
    });
  }

  async recordContact(
    vehicleId: string,
    dto: RecordPickerlContactDto,
    scope: VehiclePickerlContactScope,
  ): Promise<PickerlContactLogResponseDto> {
    const vehicle = await this.findVehicleForContact(vehicleId, scope.tenantId);
    const now = new Date();
    const channel = dto.channel ?? PickerlContactChannel.PHONE;
    const contactedAt = dto.contacted_at ? new Date(dto.contacted_at) : now;
    const currentDueMonth =
      attachPickerlDue(vehicle, now).pickerl_due.due_month ?? null;
    if (dto.contacted_at) {
      assertPickerlContactTimestamp({ contactedAt, now, currentDueMonth });
    }
    if (dto.due_month !== undefined) {
      assertPickerlContactDueMonth(
        dto.due_month,
        currentDueMonth,
        resolvePreviousPickerlDueMonth(
          // Inspection records are §57a evidence; a HU/AU date has no previous month.
          vehicle.hu_au_applies
            ? []
            : selectPickerlComputationRecords(vehicle.inspection_records)
                .records,
        ),
      );
    }
    const dueMonth =
      dto.due_month !== undefined ? dto.due_month : currentDueMonth;

    const siteId = vehicle.site_id ?? scope.activeSiteId ?? null;
    await this.assertContactNotBanned(
      scope.tenantId,
      vehicle.customer_id,
      siteId,
    );
    const followUpOn = await this.resolveFollowUpDay(
      dto.follow_up_on,
      { tenantId: scope.tenantId, vehicle, dueMonth },
      now,
    );

    const [actorMember, hasPhoneConsent] = await Promise.all([
      this.resolveActorMember(scope.tenantId, scope.userId),
      this.resolveHasPhoneConsent(scope.tenantId, vehicle.customer_id, siteId),
    ]);

    assertContactAllowed({
      channel,
      hasPhoneConsent,
      dto,
      customerId: vehicle.customer_id,
    });

    const created = await this.prisma.$transaction((tx) =>
      this.persistContact(tx, {
        dto: { ...dto, follow_up_on: followUpOn },
        scope,
        vehicle,
        channel,
        dueMonth,
        contactedAt,
        actorMemberId: actorMember?.id ?? null,
      }),
    );

    return {
      id: created.id,
      vehicle_id: created.vehicle_id,
      customer_id: created.customer_id,
      due_month: created.due_month,
      contacted_at: created.contacted_at.toISOString(),
      channel: created.channel,
      outcome: created.outcome,
      no_consent_reason: created.no_consent_reason,
      note: created.note,
      follow_up_on: formatFollowUpDay(created.follow_up_on),
      actor_member_id: created.actor_member_id,
      actor_name: formatActorName(actorMember?.user),
      phone_consent_allowed: resolvePhoneConsentAfter(dto, hasPhoneConsent),
    };
  }

  /** Contacts with the current keeper, newest first, and the follow-up that is still open (AUT-3671). */
  async listContacts(
    vehicleId: string,
    tenantId: string,
  ): Promise<PickerlContactHistoryResponseDto> {
    const vehicle = await this.findVehicleForContact(vehicleId, tenantId);
    const dueMonth =
      attachPickerlDue(vehicle, new Date()).pickerl_due.due_month ?? null;
    const logs = (
      await this.persistence.findPickerlContactLogs(tenantId, [vehicleId])
    ).filter((log) => log.customer_id === vehicle.customer_id);
    const latest = logs.find((log) => (log.due_month ?? null) === dueMonth);
    return {
      data: logs.map((log) => ({
        id: log.id,
        contacted_at: log.contacted_at.toISOString(),
        channel: log.channel,
        outcome: log.outcome,
        note: log.note,
        follow_up_on: formatFollowUpDay(log.follow_up_on),
        actor_name: formatActorName(log.actor_member?.user),
      })),
      open_follow_up_on: formatFollowUpDay(latest?.follow_up_on),
    };
  }

  /**
   * An open follow-up stays until someone changes or removes it (AUT-3671): left out keeps it, `null`
   * removes it. A kept day may lie in the past, a new one may not.
   */
  private async resolveFollowUpDay(
    requested: string | null | undefined,
    subject: {
      tenantId: string;
      vehicle: { id: string; customer_id: string | null };
      dueMonth: string | null;
    },
    now: Date,
  ): Promise<string | undefined> {
    if (requested === null) {
      return undefined;
    }
    const logs = await this.persistence.findPickerlContactLogs(
      subject.tenantId,
      [subject.vehicle.id],
    );
    const open = formatFollowUpDay(
      logs.find(
        (log) =>
          log.customer_id === subject.vehicle.customer_id &&
          (log.due_month ?? null) === subject.dueMonth,
      )?.follow_up_on,
    );
    if (requested === undefined) {
      return open ?? undefined;
    }
    if (requested !== open) {
      assertFollowUpDay(requested, now);
    }
    return requested;
  }

  async hideVehicle(
    vehicleId: string,
    dto: HidePickerlVehicleDto,
    scope: VehiclePickerlContactScope,
  ): Promise<PickerlHiddenDto> {
    const vehicle = await this.findVehicleForContact(vehicleId, scope.tenantId);
    const dueMonth =
      attachPickerlDue(vehicle, new Date()).pickerl_due.due_month ?? null;
    const actorMember = await this.resolveActorMember(
      scope.tenantId,
      scope.userId,
    );
    const data = {
      reason: dto.reason,
      note: dto.note ?? null,
      due_month: dueMonth,
      customer_id: vehicle.customer_id ?? null,
      hidden_at: new Date(),
      hidden_by_member_id: actorMember?.id ?? null,
    };

    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.pickerlHiddenVehicle.upsert({
        where: {
          tenant_id_vehicle_id: {
            tenant_id: scope.tenantId,
            vehicle_id: vehicleId,
          },
        },
        create: {
          id: randomUUID(),
          tenant_id: scope.tenantId,
          vehicle_id: vehicleId,
          ...data,
        },
        update: data,
      });
      await this.auditService.recordTenantMutation(
        {
          entityType: 'PickerlHiddenVehicle',
          entityId: saved.id,
          action: AuditLogAction.CREATE,
          actorUserId: scope.userId ?? null,
          source: 'PICKERL_HIDE',
          after: { vehicle_id: vehicleId, ...data },
        },
        tx,
      );
      return saved;
    });

    return toPickerlHiddenDto(row, formatActorName(actorMember?.user));
  }

  async unhideVehicle(
    vehicleId: string,
    scope: VehiclePickerlContactScope,
  ): Promise<void> {
    const existing = await this.prisma.pickerlHiddenVehicle.findFirst({
      where: { tenant_id: scope.tenantId, vehicle_id: vehicleId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Vehicle is not hidden.');
    }
    await this.prisma.pickerlHiddenVehicle.deleteMany({
      where: { tenant_id: scope.tenantId, id: existing.id },
    });
  }

  private async persistContact(
    tx: Prisma.TransactionClient,
    p: {
      dto: RecordPickerlContactDto;
      scope: VehiclePickerlContactScope;
      vehicle: {
        id: string;
        customer_id: string | null;
        site_id: string | null;
      };
      channel: PickerlContactChannel;
      dueMonth: string | null;
      contactedAt: Date;
      actorMemberId: string | null;
    },
  ) {
    const { dto, scope, vehicle } = p;
    const row = await tx.pickerlContactLog.create({
      data: {
        id: randomUUID(),
        tenant_id: scope.tenantId,
        vehicle_id: vehicle.id,
        customer_id: vehicle.customer_id,
        due_month: p.dueMonth,
        contacted_at: p.contactedAt,
        channel: p.channel,
        outcome: dto.outcome ?? null,
        no_consent_reason: dto.no_consent_reason ?? null,
        note: dto.note ?? null,
        follow_up_on: parseFollowUpDay(dto.follow_up_on ?? undefined),
        actor_member_id: p.actorMemberId,
      },
    });
    await this.applyPhoneConsentChange({
      dto,
      tenantId: scope.tenantId,
      customerId: vehicle.customer_id,
      siteId: vehicle.site_id,
      actorMemberId: p.actorMemberId,
      actorUserId: scope.userId ?? null,
      tx,
    });
    await this.auditService.recordTenantMutation(
      {
        entityType: 'PickerlContactLog',
        entityId: row.id,
        action: AuditLogAction.CREATE,
        actorUserId: scope.userId ?? null,
        source: resolveContactAuditSource(dto.no_consent_reason),
        after: buildContactAuditAfter({
          vehicleId: vehicle.id,
          customerId: vehicle.customer_id,
          dueMonth: p.dueMonth,
          contactedAt: p.contactedAt,
          channel: p.channel,
          dto,
          actorMemberId: p.actorMemberId,
        }),
      },
      tx,
    );
    return row;
  }

  private async applyPhoneConsentChange(params: {
    dto: RecordPickerlContactDto;
    tenantId: string;
    customerId: string | null;
    siteId: string | null;
    actorMemberId: string | null;
    actorUserId: string | null;
    tx: Prisma.TransactionClient;
  }): Promise<void> {
    const { dto, customerId, tx } = params;
    if (!customerId) {
      return;
    }
    const base = {
      tenantId: params.tenantId,
      customerId,
      actorMemberId: params.actorMemberId,
      actorUserId: params.actorUserId,
      tx,
    };
    if (dto.revoke_phone_consent) {
      await this.customerConsent.revokePhonePickerlConsents(base);
    }
    if (dto.grant_phone_consent) {
      await this.customerConsent.grantPhonePickerlConsents({
        ...base,
        textVersion: dto.phone_consent_text_version ?? '',
        textSnapshot: dto.phone_consent_text_snapshot ?? '',
        textLanguage: dto.phone_consent_text_language,
        siteId: params.siteId,
      });
    }
  }

  private async findVehicleForContact(vehicleId: string, tenantId: string) {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      include: {
        inspection_records: {
          orderBy: { inspected_on: 'desc' },
          select: {
            inspected_on: true,
            plaketten_valid_until_year: true,
            plaketten_valid_until_month: true,
            source: true,
            external_inspection_result_id: true,
          },
        },
      },
    });
    if (!vehicle) {
      throw new NotFoundException('Vehicle not found.');
    }
    return vehicle;
  }

  private async resolveActorMember(tenantId: string, userId?: string | null) {
    if (!userId) {
      return null;
    }
    return this.prisma.tenantMember.findFirst({
      where: {
        tenant_id: tenantId,
        user: { firebaseUid: userId },
      },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
      },
    });
  }

  /** Advertising contacts (every channel) are refused for restricted or objecting customers. */
  private async assertContactNotBanned(
    tenantId: string,
    customerId: string | null,
    siteId: string | null,
  ): Promise<void> {
    const [hint] = await this.contactHints.loadHints(tenantId, [
      { customerId, siteId },
    ]);
    if (hint?.do_not_contact) {
      throw new BadRequestException({
        code: 'PICKERL_CONTACT_BLOCKED',
        message:
          'No contact allowed: processing is restricted or the customer objected.',
      });
    }
  }

  private async resolveHasPhoneConsent(
    tenantId: string,
    customerId: string | null,
    siteId: string | null,
  ): Promise<boolean> {
    const [allowed] = await this.customerConsent.loadPhoneConsentBySite(
      tenantId,
      [{ customerId, siteId }],
    );
    return allowed;
  }
}

/** The embedded customer must not carry the block reason past the hint's permission check. */
function withAuthorizedBlockReason<
  T extends { customer?: { further_phones?: unknown } | null },
>(vehicle: T, hint: { block_reason: string | null } | null): T {
  if (!vehicle.customer) {
    return vehicle;
  }
  return {
    ...vehicle,
    customer: {
      ...withCanonicalPhones(vehicle.customer),
      block_reason: hint?.block_reason ?? null,
    },
  };
}

function assertContactAllowed(params: {
  channel: PickerlContactChannel;
  hasPhoneConsent: boolean;
  dto: RecordPickerlContactDto;
  customerId: string | null;
}): void {
  const { dto } = params;
  if (dto.grant_phone_consent && dto.revoke_phone_consent) {
    throw new BadRequestException({
      code: 'PICKERL_CONSENT_BLOCKED',
      message: 'Phone consent cannot be granted and revoked in one contact.',
    });
  }
  if (dto.grant_phone_consent && !params.customerId) {
    throw new BadRequestException({
      code: 'PICKERL_CONSENT_BLOCKED',
      message: 'Phone consent needs a customer on the vehicle.',
    });
  }
  if (
    params.channel === PickerlContactChannel.PHONE &&
    !params.hasPhoneConsent &&
    !dto.grant_phone_consent &&
    !dto.no_consent_reason
  ) {
    throw new BadRequestException({
      code: 'PICKERL_NO_CONSENT_REASON_REQUIRED',
      message:
        'A reason is required when logging a phone contact without active phone consent.',
    });
  }
}

function resolvePhoneConsentAfter(
  dto: RecordPickerlContactDto,
  hasPhoneConsent: boolean,
): boolean {
  if (dto.revoke_phone_consent) {
    return false;
  }
  return hasPhoneConsent || Boolean(dto.grant_phone_consent);
}

type LatestPickerlContact = Awaited<
  ReturnType<VehiclePersistenceService['findPickerlContactLogs']>
>[number];

function mapLatestContact(latestContact: LatestPickerlContact | undefined) {
  return {
    last_contacted_at: latestContact
      ? latestContact.contacted_at.toISOString()
      : null,
    last_contact_channel: latestContact?.channel ?? null,
    last_contact_by: formatActorName(latestContact?.actor_member?.user),
    last_contact_outcome: latestContact?.outcome ?? null,
    last_contact_note: latestContact?.note ?? null,
    follow_up_on: formatFollowUpDay(latestContact?.follow_up_on),
  };
}

function assertFollowUpDay(day: string, now: Date): void {
  const parsed = parseFollowUpDay(day);
  const isRealDate = !Number.isNaN(parsed?.getTime());
  if (
    !isRealDate ||
    formatFollowUpDay(parsed) !== day ||
    day < toViennaDayString(now)
  ) {
    throw new BadRequestException({
      code: 'PICKERL_FOLLOW_UP_IN_PAST',
      message: 'The follow-up date must be a valid date from today on.',
    });
  }
}

function parseFollowUpDay(day: string | undefined): Date | null {
  return day ? new Date(`${day}T00:00:00.000Z`) : null;
}

function formatFollowUpDay(day: Date | null | undefined): string | null {
  return day && !Number.isNaN(day.getTime())
    ? day.toISOString().slice(0, 10)
    : null;
}

function resolveContactAuditSource(
  reason?: RecordPickerlContactDto['no_consent_reason'],
): string {
  return reason === 'MARKETING_CALL_WITHOUT_CONSENT'
    ? 'PICKERL_MARKETING_CALL_WITHOUT_CONSENT'
    : 'PICKERL_CONTACT_LOG';
}

function buildContactAuditAfter(params: {
  vehicleId: string;
  customerId: string | null;
  dueMonth: string | null;
  contactedAt: Date;
  channel: PickerlContactChannel;
  dto: RecordPickerlContactDto;
  actorMemberId: string | null;
}) {
  return {
    vehicle_id: params.vehicleId,
    customer_id: params.customerId,
    due_month: params.dueMonth,
    contacted_at: params.contactedAt.toISOString(),
    channel: params.channel,
    outcome: params.dto.outcome ?? null,
    no_consent_reason: params.dto.no_consent_reason ?? null,
    note: params.dto.note ?? null,
    follow_up_on: params.dto.follow_up_on ?? null,
    actor_member_id: params.actorMemberId,
    revoke_phone_consent: Boolean(params.dto.revoke_phone_consent),
    grant_phone_consent: Boolean(params.dto.grant_phone_consent),
  };
}

function formatActorName(
  user?: {
    firstName: string | null;
    lastName: string | null;
    email: string;
  } | null,
): string | null {
  if (!user) {
    return null;
  }
  const fullName = [user.firstName, user.lastName]
    .filter(Boolean)
    .join(' ')
    .trim();
  return fullName || user.email || null;
}

/** Keeps the most recent open order per vehicle (orders arrive newest first). */
function indexOpenOrdersByVehicle<TOrder extends { vehicle_id: string }>(
  orders: TOrder[],
): Map<string, TOrder> {
  const byVehicle = new Map<string, TOrder>();
  for (const order of orders) {
    if (!byVehicle.has(order.vehicle_id)) {
      byVehicle.set(order.vehicle_id, order);
    }
  }
  return byVehicle;
}
