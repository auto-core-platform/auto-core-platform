import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  CashRegisterState,
  LegalEntityCountry,
  type CashRegister,
} from '@prisma/client';
import { RequestContextService } from '../../common/services/request-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SystemPrismaService } from '../../prisma/system-prisma.service.js';
import { runForEachTenant } from '../../scheduler/run-for-each-tenant.js';
import {
  AtProviderError,
  AUSTRIAN_SETUP_PROVIDER,
  type AtAccountCredentials,
  type AustrianSetupProvider,
} from './austrian-setup.types.js';
import { FiscalProviderAccountService } from './fiscal-provider-account.service.js';
import { RegisterExportService, sha256 } from './register-export.service.js';
import {
  annualReceiptState,
  monthHasBegun,
  monthToOpen,
  periodReceiptId,
  previousMonth,
  viennaDay,
  viennaDayStart,
} from './register-periods.js';
import { storeProviderReceipts } from './store-provider-receipts.js';
import { WAITING_MOVEMENT } from './waiting-movements.js';

const JOB = 'cash-register-duties';

export type RegisterFailure =
  'PROVIDER' | 'REJECTED' | 'OUTAGE' | 'WAITING' | 'NO_CLOSE' | 'MISMATCH';

class DutyFailure extends Error {
  constructor(readonly reason: RegisterFailure) {
    super(reason);
  }
}

function failureOf(error: unknown): RegisterFailure {
  if (error instanceof DutyFailure) return error.reason;
  return error instanceof AtProviderError && error.kind === 'rejected'
    ? 'REJECTED'
    : 'PROVIDER';
}

/**
 * The duties of an Austrian register that nobody starts by hand: the annual and monthly receipt with their
 * check, and the monthly archive of the data log. Every step can run again; a failure is kept on the
 * register until a later run succeeds.
 */
@Injectable()
export class RegisterDutiesService {
  private readonly logger = new Logger(RegisterDutiesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly systemPrisma: SystemPrismaService,
    private readonly requestContext: RequestContextService,
    private readonly accounts: FiscalProviderAccountService,
    private readonly archives: RegisterExportService,
    @Inject(AUSTRIAN_SETUP_PROVIDER)
    private readonly provider: AustrianSetupProvider,
  ) {}

  @Cron('17 * * * *', { name: JOB })
  async runScheduled(): Promise<void> {
    await this.run();
  }

  async run(): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      JOB,
      () =>
        runForEachTenant(
          {
            systemPrisma: this.systemPrisma,
            requestContext: this.requestContext,
            logger: this.logger,
          },
          JOB,
          (tenantId, now) => this.runForTenant(tenantId, now),
        ),
      this.logger,
    );
  }

  async runForTenant(tenantId: string, now: Date): Promise<void> {
    const registers = await this.prisma.cashRegister.findMany({
      where: {
        tenant_id: tenantId,
        country: LegalEntityCountry.AT,
        state: { in: [CashRegisterState.ACTIVE, CashRegisterState.OUTAGE] },
        in_use_from: { not: null },
      },
    });
    for (const register of registers) {
      await this.attempt(register, 'receipt', () =>
        this.periodReceipts(register, now),
      );
      await this.attempt(register, 'export', () =>
        this.monthlyArchive(register, now),
      );
    }
  }

  private async attempt(
    register: CashRegister,
    duty: 'receipt' | 'export',
    work: () => Promise<void>,
  ) {
    let failure: RegisterFailure | null = null;
    try {
      await work();
    } catch (error) {
      failure = failureOf(error);
      this.logger.warn(`Register ${register.id}: ${duty} failed (${failure})`);
    }
    // The time stays the one of the first failure in a row.
    await this.prisma.cashRegister.updateMany({
      where: {
        id: register.id,
        tenant_id: register.tenant_id,
        ...(failure ? { [`${duty}_failed_at`]: null } : {}),
      },
      data: { [`${duty}_failed_at`]: failure ? new Date() : null },
    });
    await this.prisma.cashRegister.updateMany({
      where: { id: register.id, tenant_id: register.tenant_id },
      data: { [`${duty}_failure`]: failure },
    });
  }

  private async periodReceipts(register: CashRegister, now: Date) {
    const inUseFrom = register.in_use_from!;
    let receipts = await this.closeReceipts(register);
    const annual = annualReceiptState(inUseFrom, receipts, now);
    if (
      !monthToOpen(inUseFrom, receipts, now) &&
      (!annual || annual.check === 'OK')
    ) {
      return;
    }
    const credentials = await this.credentials(register);
    // Read first: a payment may have opened the month, and checks arrive later.
    receipts = await this.refresh(register, credentials);
    const month = monthToOpen(inUseFrom, receipts, now);
    if (!month) return;
    await this.assertCanSign(register);
    await this.provider.signZeroReceipt(
      credentials,
      register.provider_register_id!,
      periodReceiptId(register.id, viennaDay(now)),
      month,
    );
    receipts = await this.refresh(register, credentials);
    if (monthToOpen(inUseFrom, receipts, now)) {
      throw new DutyFailure('NO_CLOSE');
    }
  }

  /** Waiting receipts belong to the old period, so they are signed before anything new. */
  private async assertCanSign(register: CashRegister) {
    if (register.state === CashRegisterState.OUTAGE) {
      throw new DutyFailure('OUTAGE');
    }
    const waiting = await this.prisma.cashMovement.findFirst({
      where: {
        tenant_id: register.tenant_id,
        register_id: register.id,
        ...WAITING_MOVEMENT,
      },
      select: { id: true },
    });
    if (waiting) throw new DutyFailure('WAITING');
  }

  private async monthlyArchive(register: CashRegister, now: Date) {
    const month = viennaDay(now).slice(0, 7);
    // At the same time as the receipts, so that the December archive is taken after the annual receipt.
    if (!monthHasBegun(now)) return;
    if (register.in_use_from! >= viennaDayStart(`${month}-01`)) return;
    const period = previousMonth(month);
    const stored = await this.prisma.registerExport.findFirst({
      where: {
        tenant_id: register.tenant_id,
        register_id: register.id,
        period,
      },
      select: { id: true },
    });
    if (stored) return;
    const archive = await this.archives.build(
      register,
      await this.credentials(register),
    );
    if (archive.unmatched > 0) throw new DutyFailure('MISMATCH');
    await this.prisma.registerExport.createMany({
      data: {
        tenant_id: register.tenant_id,
        site_id: register.site_id,
        register_id: register.id,
        period,
        content: archive.dataLog,
        sha256: sha256(archive.dataLog),
        receipts_content: archive.receipts,
        receipts_sha256: sha256(archive.receipts),
      },
      skipDuplicates: true,
    });
  }

  private closeReceipts(register: CashRegister) {
    return this.prisma.registerReceipt.findMany({
      where: {
        tenant_id: register.tenant_id,
        register_id: register.id,
        receipt_type: { in: ['MONTHLY_CLOSE', 'YEARLY_CLOSE'] },
      },
      select: { receipt_type: true, signed_at: true, check_result: true },
    });
  }

  private async refresh(
    register: CashRegister,
    credentials: AtAccountCredentials,
  ) {
    await storeProviderReceipts(
      this.prisma,
      register,
      await this.provider.listProviderReceipts(
        credentials,
        register.provider_register_id!,
      ),
    );
    return this.closeReceipts(register);
  }

  private async credentials(register: CashRegister) {
    const account = await this.accounts.find(
      register.tenant_id,
      register.legal_entity_id,
    );
    if (!account) throw new DutyFailure('PROVIDER');
    return this.accounts.credentialsOf(account);
  }
}
