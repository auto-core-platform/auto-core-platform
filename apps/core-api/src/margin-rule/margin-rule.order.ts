import type { Prisma } from '@prisma/client';

/** Evaluation order of margin rules: priority, then creation, then id as a stable tie-break. Shared by the import and the preview. */
export const MARGIN_RULE_ORDER: Prisma.MarginRuleOrderByWithRelationInput[] = [
  { priority: 'asc' },
  { createdAt: 'asc' },
  { id: 'asc' },
];
