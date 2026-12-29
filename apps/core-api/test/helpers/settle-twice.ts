import { randomUUID } from 'node:crypto';
import type request from 'supertest';
import { viennaToday } from '../../src/finance/receivables/receivables-bucket.js';

/** The dialog repeats a payment with the same key: it is booked once (AUT-4731, AUT-4738). */
export async function payCashTwice(
  post: (path: string, body: object) => request.Test,
  invoiceId: string,
  amount: string,
) {
  const payment = {
    idempotencyKey: randomUUID(),
    method: 'CASH',
    amount,
    externalReceiptNumber: 'K-1',
    externalReceiptDate: viennaToday(),
  };
  const settle = () =>
    post(`/invoices/${invoiceId}/settlement`, payment).expect(201);
  await settle();
  await settle();
}
