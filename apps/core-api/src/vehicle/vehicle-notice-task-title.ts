import { VehicleNoticeType } from '@prisma/client';

/** Task title of a campaign task: the campaign code first, so the mechanic sees it at a glance. */
export function noticeTaskTitle(notice: {
  type: VehicleNoticeType;
  external_ref: string | null;
  title: string;
}): string {
  const label =
    notice.type === VehicleNoticeType.RECALL ? 'Recall' : 'Campaign';
  return notice.external_ref
    ? `${label} ${notice.external_ref}: ${notice.title}`
    : `${label}: ${notice.title}`;
}
