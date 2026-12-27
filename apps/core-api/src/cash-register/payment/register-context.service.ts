import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import {
  CashRegisterState,
  FiscalRegisterEnv,
  LegalEntityCountry,
  RksvMode,
  type CashRegister,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { testRegistersAllowed } from '../../settlement/settlement-register-gate.js';
import { CashActorService } from '../cash-actor.service.js';
import { CashRegisterSiteService } from '../cash-register-site.service.js';

export type RegisterActor = Awaited<ReturnType<CashActorService['atRegister']>>;

/** A German register the TSE adapter can address. */
export function hasTse(register: CashRegister): boolean {
  return (
    register.country === LegalEntityCountry.DE &&
    register.state !== CashRegisterState.PENDING_SETUP &&
    register.state !== CashRegisterState.DECOMMISSIONED &&
    !!register.provider_unit_id &&
    !!register.provider_register_id &&
    !!register.secret_ref
  );
}

/** An Austrian register the provider can sign for; one in OUTAGE takes money and signs later. */
export function signsInAustria(register: CashRegister): boolean {
  return (
    register.country === LegalEntityCountry.AT &&
    (register.state === CashRegisterState.ACTIVE ||
      register.state === CashRegisterState.OUTAGE)
  );
}

/** A register of either country that can take payments. */
export function canSign(register: CashRegister): boolean {
  return hasTse(register) || signsInAustria(register);
}

const SIGNING_MODE: Partial<Record<LegalEntityCountry, RksvMode>> = {
  [LegalEntityCountry.DE]: RksvMode.REQUIRED_ACP_TSE,
  [LegalEntityCountry.AT]: RksvMode.REQUIRED_ACP_RKSV,
};

/** AUT-4489: who is at which register, and whether it may take money. */
@Injectable()
export class RegisterContextService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly actors: CashActorService,
    private readonly sites: CashRegisterSiteService,
  ) {}

  /** A site of another tenant, or one the member does not work at, is not found. */
  site(siteId: string) {
    return this.sites.loadSite(siteId);
  }

  async atRegister(siteId: string, registerId: string) {
    const actor = await this.actors.atRegister(siteId, registerId);
    const register = await this.prisma.cashRegister.findFirstOrThrow({
      where: { id: registerId, tenant_id: actor.tenantId },
    });
    return { actor, register };
  }

  /**
   * AUT-4490: whether cash may move at this register. Germany signs, so the TSE must be there; an
   * Austrian cash movement is no sale and only goes into the cash book.
   */
  async assertRecordsCash(
    actor: RegisterActor,
    register: CashRegister,
  ): Promise<void> {
    if (register.country === LegalEntityCountry.DE) {
      return this.assertTakesPayments(actor, register);
    }
    if (
      actor.site.legal_entity.rksv_mode !== RksvMode.REQUIRED_ACP_RKSV ||
      register.state === CashRegisterState.PENDING_SETUP ||
      register.state === CashRegisterState.DECOMMISSIONED
    ) {
      throw new UnprocessableEntityException({
        code: 'CASH_REGISTER_NOT_AVAILABLE',
        message: 'This register cannot record cash.',
      });
    }
  }

  /** Mode, setup and environment; checked again right before money is taken. */
  async assertTakesPayments(
    actor: RegisterActor,
    register: CashRegister,
  ): Promise<void> {
    if (actor.site.legal_entity.rksv_mode !== SIGNING_MODE[register.country]) {
      throw new UnprocessableEntityException({
        code: 'CASH_REGISTER_NOT_AVAILABLE',
        message: 'The fiscal mode of this company does not use the register.',
      });
    }
    if (!canSign(register)) {
      throw new UnprocessableEntityException(
        register.country === LegalEntityCountry.AT
          ? {
              code: 'CASH_REGISTER_NOT_READY',
              message:
                'The start receipt of the cash register has not passed the FinanzOnline check.',
            }
          : {
              code: 'REGISTER_PAYMENT_TSE_NOT_CONFIGURED',
              message: 'The TSE of this register is not set up.',
            },
      );
    }
    if (
      register.env === FiscalRegisterEnv.TEST &&
      !(await testRegistersAllowed(this.prisma, actor.tenantId))
    ) {
      throw new UnprocessableEntityException({
        code: 'FISCAL_REGISTER_NOT_LIVE',
        message: 'A test register takes no payment in a production company.',
      });
    }
  }
}
