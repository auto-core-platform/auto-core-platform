/** When the job is due, how urgent it is and who works where, for the job card. */
import type { DisplayLanguage } from '@prisma/client';
import { siteDay } from '../common/i18n/vienna-date-time.js';
import type { TypstBlock, TypstField } from '../pdf-typst/typst-document.js';
import type { WorkshopPdfCopy } from './workshop-pdf-copy.js';
import { formatCheckInTimestamp } from './workshop-pdf.content.js';
import type { WorkshopOrderForPdf } from './workshop-pdf.types.js';

function appointmentText(
  order: WorkshopOrderForPdf,
  locale: DisplayLanguage,
): string | null {
  const { scheduled_start_at: start, scheduled_end_at: end } = order;
  if (!start) return null;
  const format = (value: Date) =>
    formatCheckInTimestamp(value.toISOString(), locale, order.time_zone);
  if (!end) return format(start);
  const sameDay =
    siteDay(start, order.time_zone) === siteDay(end, order.time_zone);
  // On one day the end is its time only, the part after the date.
  const until = sameDay ? format(end).split(', ').at(-1) : format(end);
  return `${format(start)} – ${until}`;
}

export function workshopPlanningBlocks(
  order: WorkshopOrderForPdf,
  copy: WorkshopPdfCopy,
  locale: DisplayLanguage,
): TypstBlock[] {
  const { priority, pickup_promised_at: pickup } = order;
  const urgent = priority === 'URGENT';
  const values: [string, string | null | undefined][] = [
    [
      copy.pickupLabel,
      pickup &&
        formatCheckInTimestamp(pickup.toISOString(), locale, order.time_zone),
    ],
    [copy.appointmentLabel, appointmentText(order, locale)],
    [
      copy.priorityLabel,
      priority && !urgent ? copy.priorityLabels[priority] : null,
    ],
    [copy.serviceAdvisorLabel, order.service_advisor_name],
    [copy.mechanicLabel, order.mechanic?.name],
    [copy.bayLabel, order.bay?.name],
  ];
  const rows: TypstField[] = values.flatMap(([label, value]) =>
    value ? [{ label, value }] : [],
  );
  return [
    // Urgent is printed in title size, so it is seen at the car.
    ...(urgent
      ? [{ type: 'title' as const, text: copy.priorityLabels.URGENT }]
      : []),
    ...(rows.length ? [{ type: 'fields' as const, rows }] : []),
  ];
}

/** Mechanic and bay of a task, when they differ from those of the order. */
export function workshopTaskAssignmentBlocks(
  order: WorkshopOrderForPdf,
  task: WorkshopOrderForPdf['tasks'][number],
  copy: WorkshopPdfCopy,
): TypstBlock[] {
  const own = [
    [copy.mechanicLabel, task.mechanic?.name, order.mechanic?.name],
    [copy.bayLabel, task.bay?.name, order.bay?.name],
  ].flatMap(([label, value, ofOrder]) =>
    value && value !== ofOrder ? [`${label}: ${value}`] : [],
  );
  return own.length ? [{ type: 'text', text: own.join(' · ') }] : [];
}
