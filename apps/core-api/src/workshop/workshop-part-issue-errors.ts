import { ConflictException } from '@nestjs/common';

export const WORKSHOP_PART_ISSUE_CHANGED = 'WORKSHOP_PART_ISSUE_CHANGED';

/** The issued quantity is not the one the user saw, or a reservation changed meanwhile (AUT-4827). */
export function changedDuringReturn(): ConflictException {
  return new ConflictException({
    code: WORKSHOP_PART_ISSUE_CHANGED,
    message: 'The issue of this part changed meanwhile. Refresh and retry.',
  });
}
