import {
  buildCurrentEstimateForBaseline,
  collectEstimateSourceLines,
  type EstimatePricing,
  type EstimateSourceTask,
  type WorkshopEstimateLine,
} from './workshop-estimate-lines.helpers.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';

/** The part of a sent snapshot the comparison reads. */
export type SentEstimateContent = {
  lines: WorkshopEstimateLine[];
  totals: Pick<
    WorkshopEstimateSnapshot['totals'],
    'total_gross' | 'document_amounts'
  >;
};

/** What the customer sees of a line. Ids are left out, so a line deleted and entered again counts as unchanged. */
function lineContent(line: WorkshopEstimateLine): string {
  return JSON.stringify([
    line.type,
    line.item_no,
    line.description,
    line.quantity,
    line.unit_price,
    line.gross_unit_price ?? null,
    line.discount_percent ?? null,
    line.tax_rate,
    line.gross,
  ]);
}

function contentOf(lines: WorkshopEstimateLine[]): string {
  return lines.map(lineContent).sort().join('\n');
}

/**
 * AUT-3878: whether the order differs from what was sent to the customer, priced the way the sent version was. Also
 * true when only lines changed and the total stayed. Null when the order still matches.
 */
export function detectChangeSinceSend(
  tasks: EstimateSourceTask[],
  sent: SentEstimateContent,
  pricing: EstimatePricing,
): { current_total_gross: string } | null {
  const current = buildCurrentEstimateForBaseline(
    collectEstimateSourceLines(tasks),
    sent,
    pricing,
  );
  const unchanged =
    current.totalGross === sent.totals.total_gross &&
    contentOf(current.lines) === contentOf(sent.lines);
  return unchanged ? null : { current_total_gross: current.totalGross };
}
