import type { DunningLevel } from '@prisma/client';
import { B2B_FLAT_FEE_AMOUNT } from './dunning.constants.js';
import type {
  DunningLevelResponseDto,
  DunningSettingsResponseDto,
} from './dto/dunning-settings.dto.js';

function toNumber(value: { toString(): string } | null): number | null {
  return value === null ? null : Number(value.toString());
}

export function mapDunningSettings(
  b2bFlatFeeEnabled: boolean,
  levels: readonly DunningLevel[],
): DunningSettingsResponseDto {
  const sorted = [...levels].sort((a, b) => a.level - b.level);
  const mapped: DunningLevelResponseDto[] = sorted.map((entry, index) => ({
    level: entry.level,
    days_after_due: entry.days_after_due,
    days_after_previous:
      index === 0
        ? null
        : entry.days_after_due - sorted[index - 1].days_after_due,
    payment_deadline_days: entry.payment_deadline_days,
    min_amount: Number(entry.min_amount.toString()),
    fee_amount_private: toNumber(entry.fee_amount_private),
    postage_amount_private: toNumber(entry.postage_amount_private),
    consumer_fee_agb_confirmed: entry.consumer_fee_agb_confirmed,
    fee_amount_company: toNumber(entry.fee_amount_company),
    text_de: entry.text_de,
    text_en: entry.text_en,
  }));
  return {
    b2b_flat_fee_enabled: b2bFlatFeeEnabled,
    b2b_flat_fee_amount: B2B_FLAT_FEE_AMOUNT,
    levels: mapped,
  };
}
