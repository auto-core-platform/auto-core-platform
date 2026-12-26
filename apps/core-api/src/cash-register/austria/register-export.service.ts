import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LegalEntityCountry, type CashRegister } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { parseCalendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';
import { CashRegisterSiteService } from '../cash-register-site.service.js';
import {
  AUSTRIAN_SETUP_ERROR_CODES,
  conflictStep,
  toSetupHttpError,
} from './austrian-setup.errors.js';
import {
  AUSTRIAN_SETUP_PROVIDER,
  type AtAccountCredentials,
  type AustrianSetupProvider,
} from './austrian-setup.types.js';
import { FiscalProviderAccountService } from './fiscal-provider-account.service.js';
import { buildReceiptContents } from './register-archive.js';
import { viennaDayEnd, viennaDayStart } from './register-periods.js';

export type RegisterArchive = {
  dataLog: string;
  receipts: string;
  unmatched: number;
};

export type ExportPart = 'log' | 'receipts';

export function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

function calendarDay(value: string): string {
  if (!parseCalendarDateInTimeZone(value)) {
    throw new BadRequestException('Not a calendar date.');
  }
  return value;
}

/** The data log of a register with its receipt contents: archived, and downloaded for a period. */
@Injectable()
export class RegisterExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sites: CashRegisterSiteService,
    private readonly accounts: FiscalProviderAccountService,
    @Inject(AUSTRIAN_SETUP_PROVIDER)
    private readonly provider: AustrianSetupProvider,
  ) {}

  /** One of the two files for an auditor, for the days `from` to `to` (Austrian time). */
  async download(
    siteId: string,
    registerId: string,
    query: { from: string; to: string; part: ExportPart },
  ): Promise<{ filename: string; content: string }> {
    const from = calendarDay(query.from);
    const to = calendarDay(query.to);
    if (from > to) {
      throw new BadRequestException('The period ends before it starts.');
    }
    const { tenantId } = await this.sites.loadSite(siteId);
    const register = await this.prisma.cashRegister.findFirst({
      where: {
        id: registerId,
        tenant_id: tenantId,
        site_id: siteId,
        country: LegalEntityCountry.AT,
      },
    });
    if (!register) throw new NotFoundException('Cash register not found');
    const account = await this.accounts.find(
      tenantId,
      register.legal_entity_id,
    );
    if (!account || !register.serial_number) {
      throw conflictStep(
        AUSTRIAN_SETUP_ERROR_CODES.STATE_CONFLICT,
        'The register is not set up yet.',
      );
    }
    let archive: RegisterArchive;
    try {
      archive = await this.build(
        register,
        this.accounts.credentialsOf(account),
        { from: viennaDayStart(from), to: viennaDayEnd(to) },
      );
    } catch (error) {
      throw toSetupHttpError(error);
    }
    const name = query.part === 'log' ? 'dep' : 'belege';
    return {
      filename: `${name}-${register.serial_number}-${from}-${to}.json`,
      content: query.part === 'log' ? archive.dataLog : archive.receipts,
    };
  }

  /** Without a period: everything up to now. */
  async build(
    register: CashRegister,
    credentials: AtAccountCredentials,
    period?: { from: Date; to: Date },
  ): Promise<RegisterArchive> {
    const providerRegisterId = register.provider_register_id!;
    const dataLog = await this.provider.exportDataLog(
      credentials,
      providerRegisterId,
      period,
    );
    const providerReceipts = await this.provider.listAllReceipts(
      credentials,
      providerRegisterId,
    );
    const movements = await this.prisma.cashMovement.findMany({
      where: {
        tenant_id: register.tenant_id,
        register_id: register.id,
        signing_state: { notIn: ['DRAFT', 'CANCELLED'] },
      },
      orderBy: { number: 'asc' },
      include: {
        lines: {
          where: { tenant_id: register.tenant_id },
          include: {
            invoice: { select: { invoice_number: true } },
            credit_note: { select: { credit_number: true } },
          },
        },
        tenders: { where: { tenant_id: register.tenant_id } },
        corrects_movement: { select: { number: true } },
      },
    });
    const contents = buildReceiptContents({
      dataLog,
      providerReceipts,
      movements,
      inPeriod: (time) =>
        !period ||
        (time >= period.from && time.getTime() < period.to.getTime() + 1000),
    });
    const company = await this.prisma.legalEntity.findFirstOrThrow({
      where: { id: register.legal_entity_id, tenant_id: register.tenant_id },
      select: { name: true },
    });
    return {
      dataLog,
      receipts: JSON.stringify({
        company: company.name,
        register: register.name,
        registerNumber: register.serial_number,
        from: period?.from.toISOString() ?? null,
        to: period?.to.toISOString() ?? null,
        createdAt: new Date().toISOString(),
        ...contents,
      }),
      unmatched: contents.unmatchedReceipts.length,
    };
  }
}
