import {
  PERSON_NAME_USER_SELECT,
  personName,
  personNameUserSelect,
} from '../common/format/person-name.js';
import type { FollowUpEntryResponseDto } from './follow-up.dto.js';

export function followUpEntrySelectForTenant(tenantId: string) {
  return {
    id: true,
    outcome: true,
    status: true,
    note: true,
    follow_up_on: true,
    created_at: true,
    is_current: true,
    actor_member: {
      select: {
        tenant_id: true,
        user: { select: personNameUserSelect(tenantId) },
      },
    },
  } as const;
}

/** @deprecated Prefer `followUpEntrySelectForTenant(tenantId)` so nested employee reads are filtered by tenant. */
export const followUpEntrySelect = {
  id: true,
  outcome: true,
  status: true,
  note: true,
  follow_up_on: true,
  created_at: true,
  is_current: true,
  actor_member: {
    select: {
      tenant_id: true,
      user: { select: PERSON_NAME_USER_SELECT },
    },
  },
} as const;

type FollowUpEntryRow = {
  id: string;
  outcome: FollowUpEntryResponseDto['outcome'];
  status: FollowUpEntryResponseDto['status'];
  note: string | null;
  follow_up_on: Date | null;
  created_at: Date;
  is_current: boolean;
  actor_member: {
    tenant_id: string;
    user: Parameters<typeof personName>[0];
  } | null;
};

export function toFollowUpEntryResponse(
  row: FollowUpEntryRow,
): FollowUpEntryResponseDto {
  const member = row.actor_member;
  return {
    id: row.id,
    outcome: row.outcome,
    status: row.status,
    note: row.note,
    follow_up_on: row.follow_up_on?.toISOString().slice(0, 10) ?? null,
    actor_name: member ? personName(member.user, member.tenant_id) : null,
    created_at: row.created_at.toISOString(),
    is_current: row.is_current,
  };
}
