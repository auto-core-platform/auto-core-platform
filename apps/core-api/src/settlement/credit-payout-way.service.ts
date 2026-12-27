import { ConflictException, Injectable } from '@nestjs/common';
import {
  CashRegisterState,
  PaymentMethod,
  PaymentStatus,
  PayoutWay,
  RksvMode,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreditPayoutOptionsDto } from './dto/credit-payout-options.dto.js';
import { usesCashRegister } from './settlement-register-gate.js';
import type { RecordCreditPayoutDto } from './dto/transfer-payment.dto.js';

type Scope = { tenantId: string; siteId: string };

export type PayoutRoute = 'BANK' | 'ACP_REGISTER' | 'OWN_REGISTER';

function refuse(code: string, message: string) {
  return new ConflictException({ code, message });
}

const PAID_WITH: Partial<Record<PaymentMethod, PayoutWay>> = {
  [PaymentMethod.CASH]: PayoutWay.CASH,
  [PaymentMethod.CARD]: PayoutWay.CARD,
  [PaymentMethod.BANK_TRANSFER]: PayoutWay.BANK_TRANSFER,
};

/** AUT-4490: bank transfer or register, and whether that needs a reason. */
@Injectable()
export class CreditPayoutWayService {
  constructor(private readonly prisma: PrismaService) {}

  async options(
    scope: Scope,
    legalEntityId: string | null,
    invoiceId: string,
  ): Promise<CreditPayoutOptionsDto> {
    const register = await this.registerKind(scope, legalEntityId);
    const registers =
      register === 'ACP_REGISTER'
        ? await this.prisma.cashRegister.findMany({
            where: {
              tenant_id: scope.tenantId,
              site_id: scope.siteId,
              state: {
                notIn: [
                  CashRegisterState.PENDING_SETUP,
                  CashRegisterState.DECOMMISSIONED,
                ],
              },
            },
            orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
            select: { id: true, name: true },
          })
        : [];
    return {
      register,
      registers,
      paidBy: await this.paidBy(scope.tenantId, invoiceId),
    };
  }

  /** Where the money goes; refuses a payout that does not say enough. */
  async route(
    scope: Scope,
    legalEntityId: string | null,
    invoiceId: string,
    dto: RecordCreditPayoutDto,
  ): Promise<PayoutRoute> {
    const paidBy = await this.paidBy(scope.tenantId, invoiceId);
    if (paidBy.length && !paidBy.includes(dto.payoutWay) && !dto.reason) {
      throw refuse(
        'CASH_REFUND_REASON_REQUIRED',
        'Paid back another way than it was paid: give a reason.',
      );
    }
    if (dto.payoutWay === PayoutWay.BANK_TRANSFER) return 'BANK';
    const register = await this.registerKind(scope, legalEntityId);
    if (register === 'NOT_AVAILABLE') {
      throw refuse(
        'CASH_PAYOUT_REGISTER_NOT_AVAILABLE',
        'The register cannot pay out here yet. Use bank transfer.',
      );
    }
    if (register === 'ACP_REGISTER' && !dto.registerId) {
      throw refuse('CASH_PAYOUT_REGISTER_REQUIRED', 'Choose the register.');
    }
    if (
      register === 'OWN_REGISTER' &&
      !(dto.receiptNumber && dto.receiptDate)
    ) {
      throw refuse(
        'CASH_PAYOUT_RECEIPT_REQUIRED',
        'Enter the receipt number and date of the register.',
      );
    }
    return register;
  }

  /** ACP's register signs the refund; Austria has one once the site set it up (AUT-4499). */
  private async registerKind(
    { tenantId, siteId }: Scope,
    legalEntityId: string | null,
  ): Promise<CreditPayoutOptionsDto['register']> {
    const entity = await this.prisma.legalEntity.findFirst({
      where: { tenant_id: tenantId, id: legalEntityId ?? '' },
      select: { rksv_mode: true },
    });
    const mode = entity?.rksv_mode ?? RksvMode.OFF;
    if (await usesCashRegister(this.prisma, { tenantId, siteId, mode })) {
      return 'ACP_REGISTER';
    }
    return mode === RksvMode.REQUIRED_ACP_RKSV
      ? 'NOT_AVAILABLE'
      : 'OWN_REGISTER';
  }

  private async paidBy(
    tenantId: string,
    invoiceId: string,
  ): Promise<PayoutWay[]> {
    const rows = await this.prisma.payment.findMany({
      where: {
        tenant_id: tenantId,
        invoice_id: invoiceId,
        amount: { gt: 0 },
        status: {
          in: [PaymentStatus.SETTLED, PaymentStatus.SETTLED_EXTERNAL],
        },
      },
      select: { method: true },
    });
    return [
      ...new Set(
        rows.flatMap((row) => {
          const way = PAID_WITH[row.method];
          return way ? [way] : [];
        }),
      ),
    ];
  }
}
