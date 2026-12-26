import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { VehicleBankPaymentDto } from '../dto/vehicle-bank-payment.dto.js';

/** The active payment to the bank of a purchase, or undefined (AUT-4601). */
export async function findBankPayment(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
  purchaseId: string,
): Promise<VehicleBankPaymentDto | undefined> {
  const payment = await db.vehiclePurchasePayment.findFirst({
    where: {
      tenant_id: tenantId,
      vehicle_purchase_id: purchaseId,
      to_bank: true,
      cancelled_at: null,
    },
    select: {
      amount: true,
      paid_at: true,
      vehicle_purchase: { select: { loan: { select: { bank: true } } } },
    },
  });
  if (!payment) return undefined;
  return {
    bank: payment.vehicle_purchase.loan?.bank ?? '',
    amount: payment.amount.toFixed(2),
    paidOn: payment.paid_at.toISOString().slice(0, 10),
  };
}

/** The refusal names the payment, so the user knows what to get back first. */
export function bankPaidException(
  code: string,
  payment: VehicleBankPaymentDto,
): ConflictException {
  return new ConflictException({
    code,
    message: `${payment.bank} was paid ${payment.amount} on ${payment.paidOn}. Get it back and cancel that payment first.`,
    bank: payment.bank,
    amount: payment.amount,
    paidOn: payment.paidOn,
  });
}
