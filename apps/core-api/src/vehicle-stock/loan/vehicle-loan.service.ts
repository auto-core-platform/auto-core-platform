import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleAcquisitionKind,
  VehiclePurchaseStatus,
} from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { viennaToday } from '../../finance/receivables/receivables-bucket.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import { lockPurchaseRow } from '../payables/vehicle-payable.queries.js';
import { VehicleCostVisibility } from '../vehicle-cost-visibility.js';
import { vehiclePurchaseScope } from '../vehicle-purchase-scope.js';
import type { SaveVehicleLoanDto } from './dto/vehicle-loan.dto.js';
import {
  LOAN_PURCHASE_INCLUDE,
  toLoanView,
  owedForCar,
  showsPurchasePrice,
  withoutPriceParts,
  type LoanPurchase,
} from './vehicle-loan.mapper.js';
import { resettleTradeInCredit } from './vehicle-loan-trade-in.js';
import { sellerShare } from './vehicle-loan.split.js';

import Decimal = Prisma.Decimal;

export const VEHICLE_LOAN_ERROR_CODES = {
  ALREADY_PAID: 'VEHICLE_LOAN_ALREADY_PAID',
  AMOUNT_REQUIRED: 'VEHICLE_LOAN_AMOUNT_REQUIRED',
  SELLER_OVERPAID: 'VEHICLE_LOAN_SELLER_OVERPAID',
  PURCHASE_CANCELLED: 'VEHICLE_LOAN_PURCHASE_CANCELLED',
  NOT_PAID: 'VEHICLE_LOAN_NOT_PAID',
  DATE_INVALID: 'VEHICLE_LOAN_DATE_INVALID',
  MISSING: 'VEHICLE_LOAN_MISSING',
} as const;

function reject(
  code: (typeof VEHICLE_LOAN_ERROR_CODES)[keyof typeof VEHICLE_LOAN_ERROR_CODES],
  message: string,
): never {
  throw new BadRequestException({ code, message });
}

const asDay = (day: string | undefined) =>
  day ? new Date(`${day}T00:00:00.000Z`) : null;

type Scope = { tenantId: string; siteIds: string[] };

/** Open financing of a bought or traded-in car (AUT-4601). The bank payment is a purchase payment. */
@Injectable()
export class VehicleLoanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly costVisibility: VehicleCostVisibility,
  ) {}

  async view(id: string) {
    const scope = await this.scope();
    const purchase = await this.load(this.prisma, scope, id);
    const view = toLoanView(purchase);
    if (
      !showsPurchasePrice(purchase) ||
      (await this.costVisibility.canRead())
    ) {
      return view;
    }
    return withoutPriceParts(view);
  }

  async save(id: string, dto: SaveVehicleLoanDto, now = new Date()) {
    await this.change(id, now, async (tx, purchase, userId) => {
      this.assertBankUnpaid(purchase);
      const amount = dto.amount == null ? null : new Decimal(dto.amount);
      this.assertAmountAllowed(purchase, amount);
      const data = {
        bank: dto.bank,
        contract_number: dto.contract_number,
        amount,
        valid_until: asDay(dto.valid_until),
      };
      const { tenant_id: tenantId } = purchase;
      const loan = purchase.loan
        ? await tx.vehiclePurchaseLoan.update({
            where: { id: purchase.loan.id, tenant_id: tenantId },
            data,
          })
        : await tx.vehiclePurchaseLoan.create({
            data: {
              ...data,
              tenant_id: tenantId,
              vehicle_purchase_id: purchase.id,
            },
          });
      if (amount && !purchase.loan?.amount?.equals(amount)) {
        await tx.vehiclePurchaseLoanAmount.create({
          data: {
            tenant_id: tenantId,
            loan_id: loan.id,
            amount,
            valid_until: data.valid_until,
            recorded_by_user_id: userId,
          },
        });
      }
      await this.resettle(tx, purchase, { loan }, userId, now);
    });
    return this.view(id);
  }

  async remove(id: string, now = new Date()) {
    await this.change(id, now, async (tx, purchase, userId) => {
      this.assertBankUnpaid(purchase);
      if (!purchase.loan) return;
      await tx.vehiclePurchaseLoan.deleteMany({
        where: { id: purchase.loan.id, tenant_id: purchase.tenant_id },
      });
      await this.resettle(tx, purchase, { loan: null }, userId, now);
    });
    return this.view(id);
  }

  async receivePapers(id: string, receivedOn: string, now = new Date()) {
    if (receivedOn > viennaToday(now)) {
      reject(
        VEHICLE_LOAN_ERROR_CODES.DATE_INVALID,
        'The date must not be in the future.',
      );
    }
    await this.change(id, now, async (tx, purchase) => {
      if (!purchase.loan || purchase.payments.length === 0) {
        reject(
          VEHICLE_LOAN_ERROR_CODES.NOT_PAID,
          'Pay the bank first; the papers follow.',
        );
      }
      await tx.vehiclePurchaseLoan.updateMany({
        where: { id: purchase.loan.id, tenant_id: purchase.tenant_id },
        data: { papers_received_on: asDay(receivedOn) },
      });
    });
    return this.view(id);
  }

  /** A trade-in already invoiced credits the new seller part. */
  private async resettle(
    tx: Prisma.TransactionClient,
    purchase: LoanPurchase,
    next: { loan: { amount: Decimal | null } | null },
    userId: string,
    now: Date,
  ) {
    if (purchase.acquisition_kind !== VehicleAcquisitionKind.TRADE_IN) return;
    // An unknown amount keeps the credit of the invoice until the bank names it.
    if (next.loan && !next.loan.amount) return;
    await resettleTradeInCredit(tx, {
      tenantId: purchase.tenant_id,
      purchaseId: purchase.id,
      siteId: purchase.site_id!,
      credit: sellerShare(owedForCar(purchase), next),
      userId,
      now,
    });
  }

  private assertBankUnpaid(purchase: LoanPurchase) {
    if (purchase.payments.length > 0) {
      reject(
        VEHICLE_LOAN_ERROR_CODES.ALREADY_PAID,
        'The bank is already paid. Cancel that payment first.',
      );
    }
  }

  private assertAmountAllowed(
    purchase: ChangedPurchase,
    amount: Decimal | null,
  ) {
    if (!amount) {
      if (purchase.loan?.amount) {
        reject(
          VEHICLE_LOAN_ERROR_CODES.AMOUNT_REQUIRED,
          'The amount is known and cannot be removed.',
        );
      }
      return;
    }
    if (purchase.acquisition_kind === VehicleAcquisitionKind.TRADE_IN) return;
    const sellerPaid = purchase.sellerPayments.reduce(
      (sum, payment) => sum.plus(payment.amount),
      new Decimal(0),
    );
    if (
      sellerPaid.gt(sellerShare(owedForCar(purchase), { loan: { amount } }))
    ) {
      reject(
        VEHICLE_LOAN_ERROR_CODES.SELLER_OVERPAID,
        'The seller was already paid more than their part.',
      );
    }
  }

  private scope(): Promise<Scope> {
    return vehiclePurchaseScope(this.tenantContext, this.siteContext);
  }

  private async load(
    db: Prisma.TransactionClient | PrismaService,
    scope: Scope,
    id: string,
  ): Promise<LoanPurchase> {
    const purchase = await db.vehiclePurchase.findFirst({
      where: {
        id,
        tenant_id: scope.tenantId,
        site_id: { in: scope.siteIds },
      },
      include: LOAN_PURCHASE_INCLUDE,
    });
    if (!purchase)
      throw new NotFoundException({
        code: 'VEHICLE_PURCHASE_NOT_FOUND',
        message: 'Vehicle purchase not found',
      });
    return purchase;
  }

  /** Runs one change under the site and purchase lock, so it cannot race a payment. */
  private async change(
    id: string,
    now: Date,
    apply: (
      tx: Prisma.TransactionClient,
      purchase: ChangedPurchase,
      userId: string,
    ) => Promise<void>,
  ) {
    const scope = await this.scope();
    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      scope.tenantId,
    );
    await this.prisma.$transaction(async (tx) => {
      const found = await this.load(tx, scope, id);
      await lockPurchaseRow(tx, scope.tenantId, found, now);
      const purchase = await this.load(tx, scope, id);
      if (purchase.status === VehiclePurchaseStatus.CANCELLED) {
        reject(
          VEHICLE_LOAN_ERROR_CODES.PURCHASE_CANCELLED,
          'The purchase is cancelled.',
        );
      }
      const sellerPayments = await tx.vehiclePurchasePayment.findMany({
        where: {
          tenant_id: scope.tenantId,
          vehicle_purchase_id: id,
          to_bank: false,
          cancelled_at: null,
        },
        select: { amount: true },
      });
      await apply(tx, { ...purchase, sellerPayments }, userId);
    });
  }
}

type ChangedPurchase = LoanPurchase & {
  sellerPayments: { amount: Decimal }[];
};
