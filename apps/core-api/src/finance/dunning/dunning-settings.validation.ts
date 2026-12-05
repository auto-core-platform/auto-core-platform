import { UnprocessableEntityException } from '@nestjs/common';
import { MAX_DUNNING_LEVEL } from './dunning.constants.js';
import type { DunningLevelInputDto } from './dto/dunning-settings.dto.js';

function fail(code: string, message: string): never {
  throw new UnprocessableEntityException({ code, message });
}

function assertContiguousLevels(sorted: readonly DunningLevelInputDto[]): void {
  const contiguous = sorted.every((entry, index) => entry.level === index);
  if (
    !contiguous ||
    sorted.length < 2 ||
    sorted.length > MAX_DUNNING_LEVEL + 1
  ) {
    fail(
      'DUNNING_LEVELS_INVALID',
      'Levels must be numbered 0..n without gaps (level 0 plus 1 to 5 reminders).',
    );
  }
}

function assertAscendingDays(sorted: readonly DunningLevelInputDto[]): void {
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index].days_after_due <= sorted[index - 1].days_after_due) {
      fail(
        'DUNNING_LEVEL_DAYS_NOT_ASCENDING',
        'days_after_due must be strictly ascending across levels.',
      );
    }
  }
}

function assertLevelFees(entry: DunningLevelInputDto): void {
  const privateFee = entry.fee_amount_private ?? 0;
  const companyFee = entry.fee_amount_company ?? 0;
  if (entry.level === 0 && (privateFee > 0 || companyFee > 0)) {
    fail(
      'DUNNING_LEVEL_ZERO_FEE',
      'Level 0 is the fee-free payment reminder; no fee may be set.',
    );
  }
  if (privateFee > 0 && entry.consumer_fee_agb_confirmed !== true) {
    fail(
      'DUNNING_CONSUMER_FEE_UNCONFIRMED',
      'A consumer fee greater than 0 requires consumer_fee_agb_confirmed.',
    );
  }
}

/** Validates the whole level set (422) and returns it sorted by level. */
export function validateDunningLevels(
  levels: readonly DunningLevelInputDto[],
): DunningLevelInputDto[] {
  const sorted = [...levels].sort((a, b) => a.level - b.level);
  assertContiguousLevels(sorted);
  assertAscendingDays(sorted);
  sorted.forEach(assertLevelFees);
  return sorted;
}
