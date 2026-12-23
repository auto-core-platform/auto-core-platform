import type { TyreSeason, TyreSetStatus } from '@prisma/client';

export type DepotWheelView = {
  dot: string;
  /** Middle tread value of the latest measurement; null when the set has none. */
  profileDepth: string | null;
  damages: string[];
};

/** What the contract's `DepotOrder` needs from a tyre set and its latest measurement. */
export type DepotOrderView = {
  id: string;
  number: string;
  label: string;
  season: TyreSeason;
  status: TyreSetStatus;
  dotCodes: string[];
  createdAt: Date;
  storageCode: string;
  /** Last event other than `INSPECTED`. */
  storageChangedAt: Date | null;
  notes: string | null;
  /** Note of the latest `INSPECTED` event: the scanner's additional damage notes. */
  damageNotes: string;
  customerName: string;
  vehicle: { vin: string; plate: string; model: string } | null;
  brand: string | null;
  model: string | null;
  dimension: string | null;
  rimType: 'NONE' | 'STEEL' | 'ALLOY' | null;
  wheels: Record<'FL' | 'FR' | 'RL' | 'RR', DepotWheelView>;
  allowRemoveFromStorage: boolean;
  related: DepotOrderView | null;
};
