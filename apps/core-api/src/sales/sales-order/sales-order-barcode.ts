import { code128Svg } from '../../common/pdf/code128.js';
import { salesContractNumber } from '../../integrations/autoscan/orders/order-number.js';

export type SalesOrderBarcode = {
  /** The contract `Number` the scanner reads: `S:` plus the order number (ADR-0044 section 10). */
  scanner_number: string;
  /** Code 128 of that number; null when it has characters Code 128 B cannot hold. */
  scanner_barcode_svg: string | null;
};

export function salesOrderBarcode(orderNumber: string): SalesOrderBarcode {
  const scannerNumber = salesContractNumber(orderNumber);
  try {
    return {
      scanner_number: scannerNumber,
      scanner_barcode_svg: code128Svg(scannerNumber, {
        height: 48,
        moduleWidth: 1.6,
      }),
    };
  } catch {
    return { scanner_number: scannerNumber, scanner_barcode_svg: null };
  }
}
