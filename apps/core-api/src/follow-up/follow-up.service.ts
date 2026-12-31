import { EstimateRealtimeService } from '../dashboard-realtime/estimate-realtime.service.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  FollowUpSubjectType,
  Prisma,
  VehicleNoticeType,
  WorkshopEstimateStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService as SiteAccessService } from '../site/site-context.service.js';
import { gewaehrleistungEntryStatus } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-due-stand.js';
import {
  addIsoDays,
  viennaIsoDay,
} from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import type {
  FollowUpEntryResponseDto,
  FollowUpHistoryQueryDto,
  RecordFollowUpDto,
  RecordGewaehrleistungFollowUpDto,
  RecordVehicleNoticeFollowUpDto,
} from './follow-up.dto.js';
import { FollowUpConsentService } from './follow-up-consent.service.js';
import {
  followUpEntrySelectForTenant,
  toFollowUpEntryResponse,
} from './follow-up.mapper.js';
import { followUpStatusForOutcome } from './follow-up.status.js';

const MAX_RESUBMISSION_DAYS = 366;

/** A resubmission day lies today or later and at most a year ahead; the check runs on the Vienna day. */
export function assertPlausibleFollowUpDay(day: string, now: Date): void {
  const today = viennaIsoDay(now);
  const parsed = new Date(`${day}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== day ||
    day < today ||
    day > addIsoDays(today, MAX_RESUBMISSION_DAYS)
  ) {
    throw new BadRequestException(
      'follow_up_on must be a valid day from today up to one year ahead.',
    );
  }
}

type FollowUpInput = Pick<
  RecordFollowUpDto,
  'outcome' | 'note' | 'follow_up_on'
>;

/** What every entry of one call shares. */
type EntryWrite = {
  tenantId: string;
  siteIds: string[];
  input: FollowUpInput;
  note: string | null;
  now: Date;
  userId: string | null;
  memberId: string | null;
};

type FollowUpSubject = {
  type: FollowUpSubjectType;
  id: string;
  /** Column of `follow_up_entries` that holds the subject id. */
  column:
    'vehicle_sale_id' | 'workshop_estimate_version_id' | 'vehicle_notice_id';
};

const noticeSubject = (noticeId: string): FollowUpSubject => ({
  type: FollowUpSubjectType.VEHICLE_NOTICE,
  id: noticeId,
  column: 'vehicle_notice_id',
});

/** Only campaigns and recalls are followed up; remarks and warnings are not. */
const actionNoticeWhere = (tenantId: string, ids: string[]) => ({
  tenant_id: tenantId,
  id: { in: ids },
  type: { in: [VehicleNoticeType.CAMPAIGN, VehicleNoticeType.RECALL] },
});

const noticeNotFound = () =>
  new NotFoundException({
    code: 'VEHICLE_NOTICE_FOLLOW_UP_NOT_FOUND',
    message: 'Campaign or recall not found.',
  });

/** One call covers one vehicle: every notice must exist, be a campaign or recall and share the vehicle. */
async function assertNoticesOfOneVehicle(
  db: Pick<Prisma.TransactionClient, 'vehicleNotice'>,
  tenantId: string,
  noticeIds: string[],
): Promise<void> {
  const notices = await db.vehicleNotice.findMany({
    where: actionNoticeWhere(tenantId, noticeIds),
    select: { vehicle_id: true },
  });
  if (notices.length !== noticeIds.length) throw noticeNotFound();
  if (new Set(notices.map((notice) => notice.vehicle_id)).size > 1) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_NOTICE_FOLLOW_UP_MIXED_VEHICLES',
      message: 'One follow-up covers the notices of one vehicle only.',
    });
  }
}

const estimateSubject = (versionId: string): FollowUpSubject => ({
  type: FollowUpSubjectType.ESTIMATE_VERSION,
  id: versionId,
  column: 'workshop_estimate_version_id',
});

/** The generic route serves the Gewährleistung subject only: other subjects have their own permission-checked route. */
function subjectOf(type: FollowUpSubjectType, id: string): FollowUpSubject {
  if (type !== FollowUpSubjectType.GEWAEHRLEISTUNG_SALE) {
    throw new BadRequestException('Unsupported follow-up subject type.');
  }
  return { type, id, column: 'vehicle_sale_id' };
}

/** Only a sent estimate (or one that has run out unanswered) has something to follow up. */
const FOLLOW_UP_ESTIMATE_STATUSES: readonly WorkshopEstimateStatus[] = [
  WorkshopEstimateStatus.SENT,
  WorkshopEstimateStatus.EXPIRED,
];

export function assertEstimateFollowUpAllowed(
  status: WorkshopEstimateStatus,
): void {
  if (!FOLLOW_UP_ESTIMATE_STATUSES.includes(status)) {
    throw new ConflictException({
      code: 'ESTIMATE_FOLLOW_UP_NOT_SENT',
      message: 'Only a sent estimate version can be followed up.',
    });
  }
}

/** Subject lookup scoped by tenant and the sites of the request; vehicle notices are tenant-wide. */
async function subjectExists(
  db: Pick<
    Prisma.TransactionClient,
    'vehicleSale' | 'workshopEstimateVersion' | 'vehicleNotice'
  >,
  subject: FollowUpSubject,
  tenantId: string,
  siteIds: string[],
  forRecord = false,
): Promise<boolean> {
  if (subject.column === 'vehicle_sale_id') {
    const sale = await db.vehicleSale.findFirst({
      where: {
        id: subject.id,
        tenant_id: tenantId,
        site_id: { in: siteIds },
      },
      select: { id: true },
    });
    return sale !== null;
  }
  if (subject.column === 'vehicle_notice_id') {
    const notice = await db.vehicleNotice.findFirst({
      where: actionNoticeWhere(tenantId, [subject.id]),
      select: { id: true },
    });
    return notice !== null;
  }
  const version = await db.workshopEstimateVersion.findFirst({
    where: {
      id: subject.id,
      tenant_id: tenantId,
      estimate: { site_id: { in: siteIds } },
    },
    select: { id: true, status: true },
  });
  if (version === null) return false;
  if (forRecord) assertEstimateFollowUpAllowed(version.status);
  return true;
}

/** Generic follow-up building block of the due lists (AUT-1769): append-only history, the latest entry is current. */
@Injectable()
export class FollowUpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly audit: AuditService,
    private readonly estimateRealtime: EstimateRealtimeService,
    private readonly siteAccess: SiteAccessService,
    private readonly consentChange: FollowUpConsentService,
  ) {}

  /**
   * A sale can be followed up on every site the caller may use, because the due list shows them all (AUT-3658).
   * An estimate version stays on the active site.
   */
  private async siteIdsFor(subject: FollowUpSubject): Promise<string[]> {
    // Vehicle notices have no site: the lookup is tenant-scoped only.
    if (subject.column === 'vehicle_notice_id') return [];
    if (subject.column === 'vehicle_sale_id') {
      return this.siteAccess.listAuthorizedSiteIds();
    }
    return [await this.siteContext.getSiteId()];
  }

  /** Generic route (vehicle permissions): only the Gewährleistung subject; estimate versions have their own route. */
  async record(
    dto: RecordGewaehrleistungFollowUpDto,
  ): Promise<FollowUpEntryResponseDto> {
    const subject = subjectOf(dto.subject_type, dto.subject_id);
    return this.recordFor(subject, dto, dto);
  }

  async history(
    query: FollowUpHistoryQueryDto,
  ): Promise<{ data: FollowUpEntryResponseDto[] }> {
    return this.historyFor(subjectOf(query.subject_type, query.subject_id));
  }

  async recordForEstimateVersion(
    versionId: string,
    input: FollowUpInput,
  ): Promise<FollowUpEntryResponseDto> {
    const entry = await this.recordFor(estimateSubject(versionId), input);
    await this.estimateRealtime.emitVersion(
      await this.tenantContext.getTenantId(),
      versionId,
    );
    return entry;
  }

  historyForEstimateVersion(
    versionId: string,
  ): Promise<{ data: FollowUpEntryResponseDto[] }> {
    return this.historyFor(estimateSubject(versionId));
  }

  async recordForVehicleNotices(
    dto: RecordVehicleNoticeFollowUpDto,
  ): Promise<{ data: FollowUpEntryResponseDto[] }> {
    const data = await this.recordAll(
      dto.notice_ids.map(noticeSubject),
      dto,
      (tx, tenantId) => assertNoticesOfOneVehicle(tx, tenantId, dto.notice_ids),
    );
    return { data };
  }

  historyForVehicleNotice(
    noticeId: string,
  ): Promise<{ data: FollowUpEntryResponseDto[] }> {
    return this.historyFor(noticeSubject(noticeId));
  }

  private async recordFor(
    subject: FollowUpSubject,
    input: FollowUpInput,
    consent?: RecordGewaehrleistungFollowUpDto,
  ): Promise<FollowUpEntryResponseDto> {
    const [entry] = await this.recordAll([subject], input, undefined, consent);
    return entry;
  }

  /** Writes the same result for every subject (all of one kind) in one transaction. */
  private async recordAll(
    subjects: FollowUpSubject[],
    input: FollowUpInput,
    precheck?: (
      tx: Prisma.TransactionClient,
      tenantId: string,
    ) => Promise<void>,
    /** Phone consent of the one sale subject, written with its entry (AUT-3688). */
    consent?: RecordGewaehrleistungFollowUpDto,
  ): Promise<FollowUpEntryResponseDto[]> {
    const [tenantId, siteIds] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteIdsFor(subjects[0]),
    ]);
    const now = new Date();
    if (input.follow_up_on) assertPlausibleFollowUpDay(input.follow_up_on, now);
    const userId = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    const member = userId
      ? await this.prisma.tenantMember.findFirst({
          where: { tenant_id: tenantId, user: { firebaseUid: userId } },
          select: { id: true },
        })
      : null;
    const note = input.note?.trim() || null;
    if (consent) await this.consentChange.assertAllowed(consent, tenantId);

    const write: EntryWrite = {
      tenantId,
      siteIds,
      input,
      note,
      now,
      userId,
      memberId: member?.id ?? null,
    };

    return this.prisma
      .$transaction(async (tx) => {
        await precheck?.(tx, tenantId);
        const entries: FollowUpEntryResponseDto[] = [];
        for (const subject of subjects) {
          entries.push(await this.writeEntry(tx, subject, write));
        }
        if (consent) {
          await this.consentChange.apply(tx, consent, {
            tenantId,
            siteIds,
            saleId: subjects[0].id,
            actorMemberId: write.memberId,
            actorUserId: userId,
          });
        }
        return entries;
      })
      .catch((error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new ConflictException(
            'Another follow-up entry was saved at the same time. Reload and try again.',
          );
        }
        throw error;
      });
  }

  /** One subject: check it, retire its current entry and append the new one with its audit record. */
  private async writeEntry(
    tx: Prisma.TransactionClient,
    subject: FollowUpSubject,
    { tenantId, siteIds, input, note, now, userId, memberId }: EntryWrite,
  ): Promise<FollowUpEntryResponseDto> {
    if (!(await subjectExists(tx, subject, tenantId, siteIds, true))) {
      throw new NotFoundException('Follow-up subject not found.');
    }
    const status =
      subject.column === 'vehicle_sale_id'
        ? await gewaehrleistungEntryStatus(
            tx,
            { tenantId, siteIds, saleId: subject.id },
            input.outcome,
            now,
            Boolean(input.follow_up_on),
          )
        : followUpStatusForOutcome(input.outcome);
    await tx.followUpEntry.updateMany({
      where: {
        tenant_id: tenantId,
        [subject.column]: subject.id,
        is_current: true,
      },
      data: { is_current: false },
    });
    const row = await tx.followUpEntry.create({
      data: {
        id: randomUUID(),
        tenant_id: tenantId,
        subject_type: subject.type,
        [subject.column]: subject.id,
        outcome: input.outcome,
        status,
        note,
        follow_up_on: input.follow_up_on
          ? new Date(`${input.follow_up_on}T00:00:00.000Z`)
          : null,
        actor_member_id: memberId,
      },
      select: followUpEntrySelectForTenant(tenantId),
    });
    await this.audit.recordTenantMutation(
      {
        entityType: 'FollowUpEntry',
        entityId: row.id,
        action: AuditLogAction.CREATE,
        actorUserId: userId,
        after: {
          subject_type: subject.type,
          subject_id: subject.id,
          outcome: input.outcome,
          status: row.status,
          follow_up_on: input.follow_up_on ?? null,
        },
      },
      tx,
    );
    return toFollowUpEntryResponse(row);
  }

  private async historyFor(
    subject: FollowUpSubject,
  ): Promise<{ data: FollowUpEntryResponseDto[] }> {
    const [tenantId, siteIds] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteIdsFor(subject),
    ]);
    if (!(await subjectExists(this.prisma, subject, tenantId, siteIds))) {
      throw new NotFoundException('Follow-up subject not found.');
    }
    const rows = await this.prisma.followUpEntry.findMany({
      where: {
        tenant_id: tenantId,
        subject_type: subject.type,
        [subject.column]: subject.id,
      },
      select: followUpEntrySelectForTenant(tenantId),
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    });
    return { data: rows.map(toFollowUpEntryResponse) };
  }
}
