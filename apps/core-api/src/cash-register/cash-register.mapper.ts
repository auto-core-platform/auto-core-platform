import type { CashRegister, RegisterReceipt } from '@prisma/client';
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
};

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

/** `receipts` newest first: the newest start receipt carries the result of its check. */
export function toCashRegisterDto(register: CashRegisterRow): CashRegisterDto {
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
  };
}
