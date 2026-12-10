import type { FollowUpEntryResponseDto } from './follow-up.dto.js';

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
      user: { select: { firstName: true, lastName: true, email: true } },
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
    user: {
      firstName: string | null;
      lastName: string | null;
      email: string;
    };
  } | null;
};

export function toFollowUpEntryResponse(
  row: FollowUpEntryRow,
): FollowUpEntryResponseDto {
  const user = row.actor_member?.user;
  const fullName = user
    ? [user.firstName, user.lastName].filter(Boolean).join(' ').trim()
    : '';
  return {
    id: row.id,
    outcome: row.outcome,
    status: row.status,
    note: row.note,
    follow_up_on: row.follow_up_on?.toISOString().slice(0, 10) ?? null,
    actor_name: user ? fullName || user.email : null,
    created_at: row.created_at.toISOString(),
    is_current: row.is_current,
  };
}
