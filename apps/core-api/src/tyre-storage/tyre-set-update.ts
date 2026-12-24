import { Prisma, type TyreSet } from '@prisma/client';
import type { UpdateTyreSetDto } from './dto/tyre-set.dto.js';
import { normalizeTyreSetLabel } from './tyre-set-input.js';
import {
  derivePlannedSwapOn,
  type TyreSwapSettingsSlice,
} from './tyre-storage-season.helpers.js';

export function normalizeBinLabel(
  value: string | null | undefined,
): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed.toUpperCase() : null;
}

/** A sent date wins; a season change derives one; otherwise the stored date stays. */
function plannedSwapOnAfterUpdate(
  dto: UpdateTyreSetDto,
  existing: Pick<TyreSet, 'season' | 'planned_swap_on'>,
  settings: TyreSwapSettingsSlice,
  now: Date,
): Date | null {
  if (dto.plannedSwapOn !== undefined) {
    return dto.plannedSwapOn ? new Date(dto.plannedSwapOn) : null;
  }
  if (dto.season && dto.season !== existing.season) {
    return derivePlannedSwapOn(dto.season, settings, now);
  }
  return existing.planned_swap_on;
}

function treadDepthValue(value: UpdateTyreSetDto['treadDepthMm']) {
  if (value === undefined) return undefined;
  return value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}

/** The set's own columns for a PATCH; an absent field stays as it is. The owner is written separately. */
export function buildTyreSetUpdateData(
  dto: UpdateTyreSetDto,
  existing: Pick<TyreSet, 'season' | 'planned_swap_on'>,
  settings: TyreSwapSettingsSlice,
  now: Date,
): Prisma.TyreSetUncheckedUpdateInput {
  return {
    vehicle_id: dto.vehicleId,
    label:
      dto.label === undefined ? undefined : normalizeTyreSetLabel(dto.label),
    season: dto.season,
    tyre_count: dto.tyreCount,
    rim_type: dto.rimType,
    brand: dto.brand,
    model: dto.model,
    dimension: dto.dimension,
    dot_codes: dto.dotCodes,
    tread_depth_mm_json: treadDepthValue(dto.treadDepthMm),
    condition_notes: dto.conditionNotes,
    bin_label:
      dto.binLabel === undefined ? undefined : normalizeBinLabel(dto.binLabel),
    planned_swap_on: plannedSwapOnAfterUpdate(dto, existing, settings, now),
  };
}
