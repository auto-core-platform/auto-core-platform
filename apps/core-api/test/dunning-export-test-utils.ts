import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { PrismaService } from '../src/prisma/prisma.service.js';

/** Switches dunning on and dates the invoice so it is overdue; call before the first export. */
export async function makeInvoiceDunnable(
  tenantPrisma: PrismaService,
  input: {
    tenantId: string;
    invoiceId: string;
    invoiceDay: string;
  },
): Promise<void> {
  await tenantPrisma.financeSettings.update({
    where: { tenant_id: input.tenantId },
    data: { dunning_enabled: true },
  });
  await tenantPrisma.invoice.update({
    where: { id: input.invoiceId },
    data: {
      date_day: new Date(`${input.invoiceDay}T00:00:00.000Z`),
      due_date: new Date(`${input.invoiceDay}T12:00:00.000Z`),
    },
  });
}

/** Approves the invoice's proposed notice over the API. */
export async function approveDunningNotice(
  app: INestApplication,
  input: { authToken: string; legalEntityId: string; invoiceId: string },
): Promise<void> {
  const proposal = await request(app.getHttpServer())
    .get('/api/finance/dunning/proposal')
    .query({ legalEntityId: input.legalEntityId })
    .set('Authorization', `Bearer ${input.authToken}`)
    .expect(200);
  const positions = (
    proposal.body.notices as Array<{
      positions: Array<{ invoiceId: string; level: number }>;
    }>
  )
    .flatMap((notice) => notice.positions)
    .filter((position) => position.invoiceId === input.invoiceId)
    .map(({ invoiceId, level }) => ({ invoiceId, level }));
  const approval = await request(app.getHttpServer())
    .post('/api/finance/dunning/approve')
    .set('Authorization', `Bearer ${input.authToken}`)
    .set('Idempotency-Key', randomUUID())
    .send({ legalEntityId: input.legalEntityId, positions })
    .expect(200);
  expect(approval.body.notices).toHaveLength(1);
}
