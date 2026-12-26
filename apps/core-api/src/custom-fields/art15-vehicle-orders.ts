import type { Readable } from 'node:stream';
import type { PdfStorage } from '../common/pdf/pdf-storage.js';
import type { PrismaService } from '../prisma/prisma.service.js';

type Scope = {
  prisma: PrismaService;
  storage: Pick<PdfStorage, 'getPdfStream'>;
  tenantId: string;
  customerId: string;
  /** Every site of the tenant: an export covers them all. */
  siteIds: string[];
};

async function readBase64(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString('base64');
}

/**
 * Art. 15 section of vehicle orders (AUT-4548): the customer's orders, also the ones they withdrew from or that were
 * cancelled, with the signed PDFs they signed. What a later customer agreed on the same order stays out, and so does
 * the expected purchase price.
 */
export async function fetchArt15VehicleOrders({
  prisma,
  storage,
  tenantId,
  customerId,
  siteIds,
}: Scope) {
  const own = { tenant_id: tenantId, customer_id: customerId };
  const [changes, documents] = await Promise.all([
    prisma.vehicleOrderCustomerChange.findMany({
      where: own,
      select: {
        vehicle_order_id: true,
        kind: true,
        reason: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.vehicleOrderDocument.findMany({
      where: own,
      select: {
        vehicle_order_id: true,
        version: true,
        signed_on: true,
        storage_bucket: true,
        storage_key: true,
      },
      orderBy: { version: 'asc' },
    }),
  ]);
  const orders = await prisma.vehicleOrder.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      OR: [
        { customer_id: customerId },
        { id: { in: changes.map((change) => change.vehicle_order_id) } },
      ],
    },
    include: {
      options: {
        select: { code: true, text: true, list_price_net: true },
        orderBy: { position: 'asc' },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  // One PDF after the other: each can have 10 MB.
  const sections = [];
  for (const order of orders) {
    const signed_orders = [];
    for (const document of documents.filter(
      (d) => d.vehicle_order_id === order.id,
    )) {
      const { stream } = await storage.getPdfStream({
        bucket: document.storage_bucket ?? undefined,
        key: document.storage_key,
      });
      signed_orders.push({
        version: document.version,
        signed_on: document.signed_on,
        content_type: 'application/pdf',
        content_base64: await readBase64(stream),
      });
    }
    const current = order.customer_id === customerId;
    sections.push({
      order_number: order.order_number,
      status: order.status,
      make: order.make,
      model: order.model,
      variant: order.variant,
      color: order.color,
      interior: order.interior,
      model_year: order.model_year,
      ...(current && {
        options: order.options,
        agreed_price_gross: order.agreed_price_gross,
        contract_date: order.contract_date,
        promised_date: order.promised_date,
        expected_date: order.expected_date,
        deposit_note: order.deposit_note,
      }),
      history: changes
        .filter((change) => change.vehicle_order_id === order.id)
        .map(({ kind, reason, createdAt }) => ({ kind, reason, createdAt })),
      signed_orders,
    });
  }
  return sections;
}
