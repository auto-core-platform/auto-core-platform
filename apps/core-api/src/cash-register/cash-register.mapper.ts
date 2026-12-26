import type { CashRegister, RegisterReceipt } from '@prisma/client';
import type { CashRegisterDto } from './dto/cash-register.dto.js';

export type CashRegisterRow = CashRegister & {
  receipts?: Pick<RegisterReceipt, 'check_result'>[];
};

export function toCashRegisterDto(register: CashRegisterRow): CashRegisterDto {
  return {
    id: register.id,
    name: register.name,
    country: register.country,
    serialNumber: register.serial_number,
    env: register.env,
    state: register.state,
    startCheck: register.receipts?.[0]?.check_result ?? null,
  };
}
