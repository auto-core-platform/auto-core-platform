import type {
  CashRegister,
  RegisterOutage,
  GermanTseUnit,
  RegisterReceipt,
} from '@prisma/client';
import {
  annualReceiptState,
  missingMonthlyReceipts,
} from './austria/register-periods.js';
import type {
  CashRegisterDto,
  RegisterDutiesDto,
} from './dto/cash-register.dto.js';

export type CashRegisterRow = CashRegister & {
  receipts?: Pick<
    RegisterReceipt,
    'receipt_type' | 'signed_at' | 'check_result'
  >[];
  outages?: Pick<
    RegisterOutage,
    'started_at' | 'ended_at' | 'reported_at' | 'reported_manually'
  >[];
};

/** The owner is warned after this; before twice as long the outage must be reported. */
export const OUTAGE_REPORT_DUE_MS = 24 * 60 * 60_000;

function outage(register: CashRegisterRow): CashRegisterDto['outage'] {
  const open = register.outages?.[0];
  if (!open) return undefined;
  const lasted =
    (open.ended_at ?? new Date()).getTime() - open.started_at.getTime();
  return {
    startedAt: open.started_at.toISOString(),
    endedAt: open.ended_at?.toISOString() ?? null,
    reportDue: !open.reported_at && lasted >= OUTAGE_REPORT_DUE_MS,
    reportedAt: open.reported_at?.toISOString() ?? null,
    reportedManually: open.reported_manually,
  };
}

function duties(register: CashRegisterRow): RegisterDutiesDto | undefined {
  const inUseFrom = register.in_use_from;
  if (
    register.country !== 'AT' ||
    !inUseFrom ||
    register.state === 'DECOMMISSIONED'
  ) {
    return undefined;
  }
  const receipts = register.receipts ?? [];
  const now = new Date();
  return {
    annualReceipt: annualReceiptState(inUseFrom, receipts, now),
    missingMonths: missingMonthlyReceipts(inUseFrom, receipts, now),
    receiptFailure:
      register.receipt_failure as RegisterDutiesDto['receiptFailure'],
    receiptFailedAt: register.receipt_failed_at?.toISOString() ?? null,
    exportFailure:
      register.export_failure as RegisterDutiesDto['exportFailure'],
    exportFailedAt: register.export_failed_at?.toISOString() ?? null,
  };
}

function tseStatus(
  register: CashRegisterRow,
  unit?: Pick<GermanTseUnit, 'serial_number'> | null,
): CashRegisterDto['tse'] {
  if (register.country !== 'DE' || !register.provider_unit_id) return undefined;
  return {
    serialNumber: unit?.serial_number ?? null,
    endPending:
      register.state === 'DECOMMISSIONED' && !register.tse_released_at,
  };
}

/** `receipts` newest first: the newest start receipt carries the result of its check. */
export function toCashRegisterDto(
  register: CashRegisterRow,
  unit?: Pick<GermanTseUnit, 'serial_number'> | null,
): CashRegisterDto {
  const start = register.receipts?.find(
    (receipt) => receipt.receipt_type === 'INITIALIZATION',
  );
  return {
    id: register.id,
    name: register.name,
    country: register.country,
    serialNumber: register.serial_number,
    env: register.env,
    state: register.state,
    startCheck: start?.check_result ?? null,
    duties: duties(register),
    outage: outage(register),
    tse: tseStatus(register, unit),
  };
}
