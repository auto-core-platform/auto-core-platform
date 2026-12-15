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

const NO_CHANGE: HolidayChangeResult = {
  recalculatedLeaves: 0,
  refundedMinutes: 0,
  skippedLeaves: 0,
};

/** Lets other modules (HR) react to holiday changes without a module cycle. */
@Injectable()
export class WorkshopHolidayChangeHooks {
  private handlers: HolidayChangeHandler[] = [];

  register(handler: HolidayChangeHandler): void {
    this.handlers.push(handler);
  }

  async notify(from?: string, to?: string): Promise<HolidayChangeResult> {
    const total = { ...NO_CHANGE };
    for (const handler of this.handlers) {
      const result = await handler(from, to);
      total.recalculatedLeaves += result.recalculatedLeaves;
      total.refundedMinutes += result.refundedMinutes;
      total.skippedLeaves += result.skippedLeaves;
    }
    return total;
  }
}
