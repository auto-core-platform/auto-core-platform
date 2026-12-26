import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { formatCustomerName } from '../agent-proposal/agent-proposal-order-summary.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  PayerProposalDto,
  WarrantyPayerOptionsDto,
} from './dto/warranty-payer-options.dto.js';
import {
  loadPayerBook,
  PAID_BY_THIRD_PARTY,
} from './warranty-payer.helpers.js';

const POSSIBLE_PAYER_LIMIT = 50;

const NAME_SELECT = {
  id: true,
  type: true,
  company_name: true,
  first_name: true,
  last_name: true,
} as const;

type NamedRow = { id: string } & Parameters<typeof formatCustomerName>[0];

const nameOf = (row: NamedRow) => formatCustomerName(row) ?? row.id;

function proposalOf(
  book: Awaited<ReturnType<typeof loadPayerBook>>,
  bearer: (typeof PAID_BY_THIRD_PARTY)[number],
  fromRecall: boolean,
) {
  try {
    return book.propose(bearer, fromRecall);
  } catch (error) {
    if (error instanceof ConflictException) return null;
    throw error;
  }
}

/** AUT-4587: who warranty and goodwill work of an order would be billed to, shown at the selection. */
@Injectable()
export class WarrantyPayerOptionsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async getOptions(orderId: string): Promise<WarrantyPayerOptionsDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.workshopOrder.findFirst({
        where: {
          id: orderId,
          tenant_id: tenantId,
          site_id: { in: authorizedSiteIds },
        },
        select: {
          site_id: true,
          vehicle_id: true,
          vehicle: { select: { make_brand_id: true } },
          tasks: { select: { id: true, payer_customer_id: true } },
        },
      });
      if (!order?.site_id) {
        throw new NotFoundException(`Workshop order ${orderId} not found`);
      }
      const book = await loadPayerBook(tx, {
        tenantId,
        siteId: order.site_id,
        vehicleId: order.vehicle_id,
        brandId: order.vehicle?.make_brand_id ?? null,
      });
      const proposalsFor = (fromRecall: boolean) =>
        PAID_BY_THIRD_PARTY.map((bearer) => ({
          bearer,
          proposal: proposalOf(book, bearer, fromRecall),
        }));
      const proposed = proposalsFor(false);
      const recallProposed = proposalsFor(true);
      const wanted = [
        ...[...proposed, ...recallProposed].flatMap(
          (p) => p.proposal?.payerCustomerId ?? [],
        ),
        ...order.tasks.flatMap((task) => task.payer_customer_id ?? []),
      ];
      const [named, marked] = await Promise.all([
        tx.customer.findMany({
          where: { tenant_id: tenantId, id: { in: wanted } },
          select: NAME_SELECT,
        }),
        tx.customer.findMany({
          where: { tenant_id: tenantId, is_warranty_payer: true },
          select: NAME_SELECT,
          orderBy: [{ company_name: 'asc' }, { last_name: 'asc' }],
          take: POSSIBLE_PAYER_LIMIT,
        }),
      ]);
      const names = new Map(named.map((row) => [row.id, nameOf(row)]));
      const toDto = ({
        bearer,
        proposal,
      }: (typeof proposed)[number]): PayerProposalDto => ({
        cost_bearer: bearer,
        payer_customer_id: proposal?.payerCustomerId ?? null,
        payer_name: proposal
          ? (names.get(proposal.payerCustomerId) ?? null)
          : null,
        source: proposal?.source ?? null,
      });
      return {
        proposals: proposed.map(toDto),
        recall_proposals: recallProposed.map(toDto),
        task_payers: order.tasks.flatMap((task) =>
          task.payer_customer_id
            ? {
                task_id: task.id,
                payer_customer_id: task.payer_customer_id,
                payer_name:
                  names.get(task.payer_customer_id) ?? task.payer_customer_id,
              }
            : [],
        ),
        possible_payers: marked.map((row) => ({
          id: row.id,
          name: nameOf(row),
        })),
      };
    });
  }
}
