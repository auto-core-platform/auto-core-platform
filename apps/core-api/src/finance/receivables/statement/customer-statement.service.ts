import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../../../common/i18n/customer-document-language.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { DocumentBrandingAssetStorage } from '../../../document-branding/document-branding-asset-storage.js';
import { resolveLegalEntityBrandingAndLogo } from '../../../invoices/invoice-pdf-branding.helpers.js';
import {
  buildCustomerSnapshot,
  buildSellerSnapshot,
} from '../../../invoices/invoice-snapshot-v2.helpers.js';
import { TypstRenderer } from '../../../pdf-typst/typst-renderer.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { sumCustomerCredit } from '../customer-credit.js';
import { loadMemberSiteIds } from '../member-site-ids.js';
import { viennaToday } from '../receivables-bucket.js';
import {
  customerName,
  loadOpenBalances,
  withDisplay,
  type OpenItem,
} from '../receivables-items.js';
import { listableBalances } from '../receivables-queries.js';
import { buildCustomerStatementDocument } from './customer-statement.document.js';
import type { CustomerStatementListDto } from './customer-statement.dto.js';

/** One legal entity of the customer with what its statement shows. */
type EntityStatement = {
  entity: Prisma.LegalEntityGetPayload<object>;
  items: OpenItem[];
  credit: string;
};

const slug = (value: string): string =>
  value.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');

const statementFilename = (day: string, entityName: string): string =>
  `Kontoauszug-${day}-${slug(entityName)}.pdf`;

const byDueDay = (a: OpenItem, b: OpenItem): number =>
  a.dueDay.localeCompare(b.dueDay) ||
  (a.invoiceNumber ?? '').localeCompare(b.invoiceNumber ?? '');

/**
 * Account statements (AUT-4210), rendered on demand: nothing is stored, booked or sent. Balances come from
 * the same reads as the receivables page, over the caller's sites, split by legal entity.
 */
@Injectable()
export class CustomerStatementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly brandingStorage: DocumentBrandingAssetStorage,
    private readonly typst: TypstRenderer,
  ) {}

  async list(
    customerId: string,
    now: Date = new Date(),
  ): Promise<CustomerStatementListDto> {
    const { statements, today } = await this.load(customerId, now);
    return {
      statements: statements.map(({ entity }) => ({
        legalEntityId: entity.id,
        legalEntityName: entity.name,
        filename: statementFilename(today, entity.name),
      })),
    };
  }

  /** Without `legalEntityId` only a customer with exactly one statement has a PDF. */
  async render(
    customerId: string,
    legalEntityId: string | undefined,
    now: Date = new Date(),
  ): Promise<{ filename: string; pdf: Buffer }> {
    const { tenantId, customer, statements, today } = await this.load(
      customerId,
      now,
    );
    const matches = legalEntityId
      ? statements.filter(({ entity }) => entity.id === legalEntityId)
      : statements;
    if (matches.length !== 1) {
      throw new UnprocessableEntityException({
        code: 'RECEIVABLES_STATEMENT_EMPTY',
        message: 'There is nothing to state for this customer.',
      });
    }
    const [{ entity, items, credit }] = matches;
    const total = items
      .filter((item) => item.currency === 'EUR')
      .reduce((sum, item) => sum.plus(item.outstanding), new Prisma.Decimal(0));
    if (total.gt(0) && !entity.iban?.trim()) {
      throw new UnprocessableEntityException({
        code: 'RECEIVABLES_STATEMENT_BANK_DETAILS_MISSING',
        message: "The legal entity's bank details (IBAN) are missing.",
      });
    }
    const { branding, logoPng } = await resolveLegalEntityBrandingAndLogo(
      this.prisma,
      this.brandingStorage,
      tenantId,
      entity.id,
    );
    const document = buildCustomerStatementDocument(
      {
        statementDay: today,
        language: resolveCustomerDocumentLanguage(
          customer,
          await loadTenantDefaultLocale(this.prisma, tenantId),
        ),
        customer: buildCustomerSnapshot(customer),
        seller: buildSellerSnapshot(entity),
        branding,
        rows: items.map((item) => ({
          invoiceNumber: item.invoiceNumber,
          invoiceDay: item.invoiceDay,
          dueDay: item.dueDay,
          currency: item.currency,
          gross: item.gross.toFixed(2),
          credited: item.credited.toFixed(2),
          paid: item.paid.toFixed(2),
          outstanding: item.outstanding.toFixed(2),
        })),
        total: total.toFixed(2),
        credit,
      },
      { tenantId, logoPng },
    );
    return {
      filename: statementFilename(today, entity.name),
      pdf: await this.typst.render({ tenantId, ...document }),
    };
  }

  /** The legal entities that have an open invoice or credit of this customer, by name. */
  private async load(customerId: string, now: Date) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await loadMemberSiteIds(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const customer = await this.prisma.customer.findFirst({
      where: { tenant_id: tenantId, id: customerId },
    });
    if (!customer) throw new NotFoundException();
    const today = viennaToday(now);
    // AUT-3368: the walk-in customer stands for many people, so it gets no statement.
    const statements = customer.is_walk_in
      ? []
      : await this.entityStatements(tenantId, siteIds, customerId, today);
    return {
      tenantId,
      customer: { ...customer, name: customerName(customer) },
      statements,
      today,
    };
  }

  private async entityStatements(
    tenantId: string,
    siteIds: string[],
    customerId: string,
    today: string,
  ): Promise<EntityStatement[]> {
    const sites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId, id: { in: siteIds } },
      select: { id: true, legal_entity_id: true },
    });
    const entityOfSite = new Map(
      sites.map((site) => [site.id, site.legal_entity_id]),
    );
    const balances = await loadOpenBalances(this.prisma, {
      tenantId,
      siteIds,
      today,
      filter: { customerId },
    });
    const items = await withDisplay(
      this.prisma,
      tenantId,
      listableBalances(balances, false),
    );
    const entityOfItem = (item: OpenItem): string | undefined =>
      item.legalEntityId ?? entityOfSite.get(item.siteId ?? '');
    const ids = [
      ...new Set([
        ...entityOfSite.values(),
        ...items.flatMap((item) => entityOfItem(item) ?? []),
      ]),
    ];
    const entities = await this.prisma.legalEntity.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const statements = await Promise.all(
      entities.map(async (entity) => ({
        entity,
        items: items
          .filter((item) => entityOfItem(item) === entity.id)
          .sort(byDueDay),
        credit: await sumCustomerCredit(
          this.prisma,
          tenantId,
          customerId,
          sites
            .filter((site) => site.legal_entity_id === entity.id)
            .map((site) => site.id),
        ),
      })),
    );
    return statements.filter(
      (statement) => statement.items.length > 0 || Number(statement.credit) > 0,
    );
  }
}
