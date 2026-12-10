import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditLogAction, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  addIsoDays,
  viennaIsoDay,
} from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import type {
  FollowUpEntryResponseDto,
  FollowUpHistoryQueryDto,
  RecordFollowUpDto,
} from './follow-up.dto.js';
import {
  followUpEntrySelect,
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

/** Generic follow-up building block of the due lists (AUT-1769): append-only history, the latest entry is current. */
@Injectable()
export class FollowUpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly audit: AuditService,
  ) {}

  async record(dto: RecordFollowUpDto): Promise<FollowUpEntryResponseDto> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const now = new Date();
    if (dto.follow_up_on) assertPlausibleFollowUpDay(dto.follow_up_on, now);
    const userId = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    const member = userId
      ? await this.prisma.tenantMember.findFirst({
          where: { tenant_id: tenantId, user: { firebaseUid: userId } },
          select: { id: true },
        })
      : null;
    const note = dto.note?.trim() || null;

    return this.prisma
      .$transaction(async (tx) => {
        const sale = await tx.vehicleSale.findFirst({
          where: { id: dto.subject_id, tenant_id: tenantId, site_id: siteId },
          select: { id: true },
        });
        if (!sale) throw new NotFoundException('Follow-up subject not found.');
        await tx.followUpEntry.updateMany({
          where: {
            tenant_id: tenantId,
            vehicle_sale_id: dto.subject_id,
            is_current: true,
          },
          data: { is_current: false },
        });
        const row = await tx.followUpEntry.create({
          data: {
            id: randomUUID(),
            tenant_id: tenantId,
            subject_type: dto.subject_type,
            vehicle_sale_id: dto.subject_id,
            outcome: dto.outcome,
            status: followUpStatusForOutcome(dto.outcome),
            note,
            follow_up_on: dto.follow_up_on
              ? new Date(`${dto.follow_up_on}T00:00:00.000Z`)
              : null,
            actor_member_id: member?.id ?? null,
          },
          select: followUpEntrySelect,
        });
        await this.audit.recordTenantMutation(
          {
            entityType: 'FollowUpEntry',
            entityId: row.id,
            action: AuditLogAction.CREATE,
            actorUserId: userId,
            after: {
              subject_type: dto.subject_type,
              subject_id: dto.subject_id,
              outcome: dto.outcome,
              status: row.status,
              follow_up_on: dto.follow_up_on ?? null,
            },
          },
          tx,
        );
        return toFollowUpEntryResponse(row);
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

  async history(
    query: FollowUpHistoryQueryDto,
  ): Promise<{ data: FollowUpEntryResponseDto[] }> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const sale = await this.prisma.vehicleSale.findFirst({
      where: { id: query.subject_id, tenant_id: tenantId, site_id: siteId },
      select: { id: true },
    });
    if (!sale) throw new NotFoundException('Follow-up subject not found.');
    const rows = await this.prisma.followUpEntry.findMany({
      where: {
        tenant_id: tenantId,
        subject_type: query.subject_type,
        vehicle_sale_id: query.subject_id,
      },
      select: followUpEntrySelect,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    });
    return { data: rows.map(toFollowUpEntryResponse) };
  }
}
