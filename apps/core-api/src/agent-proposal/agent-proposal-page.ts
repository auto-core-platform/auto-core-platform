import { BadRequestException } from '@nestjs/common';
import type { AgentProposal, Prisma } from '@prisma/client';

/** Newest first; the id breaks ties so the keyset cursor never skips a row. */
export const PROPOSAL_PAGE_ORDER: Prisma.AgentProposalOrderByWithRelationInput[] =
  [{ createdAt: 'desc' }, { id: 'desc' }];

type PagePosition = Pick<AgentProposal, 'id' | 'createdAt'>;

export function encodeProposalCursor(row: PagePosition): string {
  return Buffer.from(
    `${row.createdAt.toISOString()}|${row.id}`,
    'utf8',
  ).toString('base64url');
}

function decodeProposalCursor(raw: string): PagePosition {
  const [iso = '', id = ''] = Buffer.from(raw, 'base64url')
    .toString('utf8')
    .split('|');
  const createdAt = new Date(iso);
  if (!id || Number.isNaN(createdAt.getTime())) {
    throw new BadRequestException('Invalid proposal cursor');
  }
  return { id, createdAt };
}

/** `where` narrowed to the rows after the cursor in PROPOSAL_PAGE_ORDER. */
export function afterProposalCursor(
  where: Prisma.AgentProposalWhereInput,
  cursor: string | undefined,
): Prisma.AgentProposalWhereInput {
  if (!cursor) return where;
  const { id, createdAt } = decodeProposalCursor(cursor);
  return {
    ...where,
    AND: [
      {
        OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }],
      },
    ],
  };
}

/**
 * Cuts a page from `rows`, which were read with one row more than `limit`.
 * `resumeAfter` marks where a bounded scan stopped before it found enough rows.
 */
export function toProposalPage(
  rows: AgentProposal[],
  limit: number,
  resumeAfter: PagePosition | null = null,
): { page: AgentProposal[]; next_cursor: string | null } {
  const page = rows.slice(0, limit);
  const last = rows.length > limit ? page[page.length - 1] : resumeAfter;
  return { page, next_cursor: last ? encodeProposalCursor(last) : null };
}
