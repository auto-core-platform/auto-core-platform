import type { VehicleNoticeType } from '@prisma/client';

/**
 * Task title of a campaign task: the campaign code first, so the mechanic sees it at a glance. It has
 * no language-specific prefix because it is stored on the task and shown in every UI language.
 * The task is matched to its notice by this title, so it is not edited while the notice is planned.
 */
export function noticeTaskTitle(notice: {
  type?: VehicleNoticeType;
  external_ref: string | null;
  title: string;
}): string {
  return notice.external_ref
    ? `${notice.external_ref}: ${notice.title}`
    : notice.title;
}
