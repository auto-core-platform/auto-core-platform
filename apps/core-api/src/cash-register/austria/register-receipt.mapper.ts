import type { CashRegister, RegisterReceipt } from '@prisma/client';
import type { RegisterReceiptDto } from '../dto/austrian-register.dto.js';

function qrCodeData(answer: unknown): string | null {
  const value = (answer as { qr_code_data?: unknown } | null)?.qr_code_data;
  return typeof value === 'string' && value ? value : null;
}

/** The fields a receipt prints; the provider answer itself stays on the server. */
export function toRegisterReceiptDto(
  row: RegisterReceipt,
  register: Pick<CashRegister, 'name' | 'serial_number'>,
  companyName: string,
): RegisterReceiptDto {
  return {
    id: row.id,
    type: row.receipt_type,
    companyName,
    registerName: register.name,
    registerNumber: register.serial_number,
    receiptNumber: row.receipt_number,
    signedAt: row.signed_at.toISOString(),
    check: row.check_result,
    qrCodeData: qrCodeData(row.answer),
    printedAt: row.printed_at?.toISOString() ?? null,
  };
}
