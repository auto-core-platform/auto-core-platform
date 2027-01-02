import type { z } from 'zod';
import type {
  WorkshopEstimateLineDto,
  WorkshopEstimateVersionDetailDto,
} from '../workshop/dto/workshop-estimate-response.dto.js';
import { listCursorInvalidException } from '../common/list-cursor/list-cursor.codec.js';
import { WorkshopEstimateService } from '../workshop/workshop-estimate.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  clampMcpPageSize,
  decodeMcpPositionCursor,
  encodeMcpPositionCursor,
} from './mcp-output.util.js';
import type {
  getEstimateInputSchema,
  listEstimateLinesInputSchema,
} from './mcp-read-wave2-schemas.js';

type EstimateReadDeps = {
  estimates: WorkshopEstimateService;
  siteContext: SiteContextService;
};

/** Lines of a sent version (frozen snapshot) or of a draft (live preview), as the REST detail shows them. */
function estimateLinesOf(
  version: WorkshopEstimateVersionDetailDto,
): WorkshopEstimateLineDto[] {
  return version.snapshot?.lines ?? version.draft_preview?.lines ?? [];
}

/** Header of one estimate version; no customer, vehicle or seller block of the snapshot. */
export function toMcpEstimateDetail(version: WorkshopEstimateVersionDetailDto) {
  const isDraft = version.snapshot == null;
  return {
    version_id: version.id,
    estimate_number: version.estimate_number,
    version: version.version,
    order_ref: { id: version.workshop_order_id },
    status: version.status,
    sent_at: version.sent_at,
    sent_channel: version.sent_channel,
    valid_from: version.valid_from,
    valid_until: version.valid_until,
    total_net: version.total_net,
    total_tax: version.total_tax,
    total_gross: version.total_gross,
    draft_preview_total_gross: isDraft
      ? (version.draft_preview?.totals.total_gross ?? null)
      : null,
    line_count: estimateLinesOf(version).length,
    approval: version.approval
      ? {
          decision: version.approval.decision,
          channel: version.approval.channel,
          decided_at: version.approval.decided_at,
          amount_quoted_gross: version.approval.amount_quoted_gross,
        }
      : null,
    // AUT-4239: a withdrawn order keeps the status APPROVED, so an agent needs this to tell.
    distance_contract: version.distance_contract ?? null,
  };
}

export function toMcpEstimateLine(line: WorkshopEstimateLineDto) {
  return {
    source_line_id: line.source_line_id,
    type: line.type,
    item_no: line.item_no,
    description: line.description,
    quantity: line.quantity,
    unit_price: line.unit_price,
    gross_unit_price: line.gross_unit_price ?? null,
    tax_rate: line.tax_rate,
    net: line.net,
    tax: line.tax,
    gross: line.gross,
  };
}

function decodeLineOffset(cursor: string | undefined): number {
  if (cursor === undefined) {
    return 0;
  }
  const position = decodeMcpPositionCursor(cursor);
  const offset =
    position && typeof position === 'object'
      ? (position as { offset?: unknown }).offset
      : undefined;
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0) {
    throw listCursorInvalidException();
  }
  return offset;
}

export async function runGetEstimate(
  deps: EstimateReadDeps,
  input: z.infer<typeof getEstimateInputSchema>,
) {
  const siteId = await deps.siteContext.getSiteId();
  const version = await deps.estimates.getVersion(input.versionId);
  return { site_id: siteId, ...toMcpEstimateDetail(version) };
}

export async function runListEstimateLines(
  deps: EstimateReadDeps,
  input: z.infer<typeof listEstimateLinesInputSchema>,
) {
  const pageSize = clampMcpPageSize(input.pageSize);
  const siteId = await deps.siteContext.getSiteId();
  const version = await deps.estimates.getVersion(input.versionId);
  const lines = estimateLinesOf(version);
  const start = decodeLineOffset(input.cursor);
  const end = start + pageSize;
  return {
    site_id: siteId,
    version_id: version.id,
    data: lines.slice(start, end).map(toMcpEstimateLine),
    meta: {
      page_size: pageSize,
      next_cursor:
        end < lines.length ? encodeMcpPositionCursor({ offset: end }) : null,
    },
  };
}
