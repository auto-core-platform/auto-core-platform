import { Injectable } from '@nestjs/common';

export interface HolidayChangeResult {
  recalculatedLeaves: number;
  refundedMinutes: number;
  skippedLeaves: number;
}

export type HolidayChangeHandler = (
  from?: string,
  to?: string,
) => Promise<HolidayChangeResult>;

export const NO_HOLIDAY_CHANGE: Readonly<HolidayChangeResult> = {
  recalculatedLeaves: 0,
  refundedMinutes: 0,
  skippedLeaves: 0,
};

export function addHolidayChanges(
  left: HolidayChangeResult,
  right: HolidayChangeResult,
): HolidayChangeResult {
  return {
    recalculatedLeaves: left.recalculatedLeaves + right.recalculatedLeaves,
    refundedMinutes: left.refundedMinutes + right.refundedMinutes,
    skippedLeaves: left.skippedLeaves + right.skippedLeaves,
  };
}

/** Lets other modules (HR) react to holiday changes without a module cycle. */
@Injectable()
export class WorkshopHolidayChangeHooks {
  private handlers: HolidayChangeHandler[] = [];

  register(handler: HolidayChangeHandler): void {
    this.handlers.push(handler);
  }

  async notify(from?: string, to?: string): Promise<HolidayChangeResult> {
    let total: HolidayChangeResult = { ...NO_HOLIDAY_CHANGE };
    for (const handler of this.handlers) {
      total = addHolidayChanges(total, await handler(from, to));
    }
    return total;
  }
}
