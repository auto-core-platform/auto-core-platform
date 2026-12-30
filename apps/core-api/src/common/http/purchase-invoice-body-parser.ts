import type { INestApplication } from '@nestjs/common';
import { json, type RequestHandler } from 'express';

/** Hundreds of lines with a description of up to 500 characters each. */
export const PURCHASE_INVOICE_BODY_LIMIT = '1mb';

const PURCHASE_INVOICE_PATH = /^\/api\/purchase-invoices(?:\/[^/]+)?\/?$/;
const WRITE_METHODS = ['POST', 'PATCH'];

/**
 * A collective supplier bill (AUT-4880) does not fit into Nest's default 100 KB. Only authenticated create and
 * update requests get the larger limit, as for the loaner protocols. Call before `init()`.
 */
export function configurePurchaseInvoiceBodyParser(
  app: INestApplication,
): void {
  const parser = json({ limit: PURCHASE_INVOICE_BODY_LIMIT });
  // Nest skips its global parser when a middleware named `jsonParser` exists; this wrapper must not carry that name.
  const purchaseInvoiceJsonParser: RequestHandler = (req, res, next) => {
    const isBillWrite =
      WRITE_METHODS.includes(req.method) &&
      PURCHASE_INVOICE_PATH.test(req.path);
    if (isBillWrite && req.headers.authorization) {
      parser(req, res, next);
    } else {
      next();
    }
  };
  app.use(purchaseInvoiceJsonParser);
}
