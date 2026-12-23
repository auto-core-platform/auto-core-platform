import { BadRequestException } from '@nestjs/common';
import type { AgentProposal, Prisma } from '@prisma/client';

/** Newest first; the id breaks ties so the keyset cursor never skips a row. */
export const PROPOSAL_PAGE_ORDER: Prisma.AgentProposalOrderByWithRelationInput[] =
  [{ createdAt: 'desc' }, { id: 'desc' }];

export type ProposalPosition = Pick<AgentProposal, 'id' | 'createdAt'>;

/** Negative when `left` comes before `right` in PROPOSAL_PAGE_ORDER. */
export function compareProposalPositions(
  left: ProposalPosition,
  right: ProposalPosition,
): number {
  const byTime = right.createdAt.getTime() - left.createdAt.getTime();
  if (byTime !== 0) return byTime;
  if (left.id === right.id) return 0;
  return left.id > right.id ? -1 : 1;
}

export function encodeProposalCursor(row: ProposalPosition): string {
  return Buffer.from(
    `${row.createdAt.toISOString()}|${row.id}`,
    'utf8',
  ).toString('base64url');
}

export function decodeProposalCursor(
  raw: string | undefined,
): ProposalPosition | null {
  if (!raw) return null;
  const [iso = '', id = ''] = Buffer.from(raw, 'base64url')
    .toString('utf8')
    .split('|');
  const createdAt = new Date(iso);
  if (!id || Number.isNaN(createdAt.getTime())) {
    throw new BadRequestException('Invalid proposal cursor');
  }
  return { id, createdAt };
}

/** `where` narrowed to the rows after the position in PROPOSAL_PAGE_ORDER. */
export function afterProposalPosition(
  where: Prisma.AgentProposalWhereInput,
  position: ProposalPosition | null,
): Prisma.AgentProposalWhereInput {
  if (!position) return where;
  const { id, createdAt } = position;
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
  resumeAfter: ProposalPosition | null = null,
): { page: AgentProposal[]; next_cursor: string | null } {
  const page = rows.slice(0, limit);
  const last = rows.length > limit ? page[page.length - 1] : resumeAfter;
  return { page, next_cursor: last ? encodeProposalCursor(last) : null };
}
