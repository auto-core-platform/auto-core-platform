import { beforeAll, describe, expect, it } from '@jest/globals';
import QRCode from 'qrcode';
import {
  inspectPdf,
  installTypst,
} from '../../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import type {
  ReceiptSnapshot,
  StoredTseTransaction,
} from './receipt-snapshot.js';
import {
  buildRegisterReceiptDocument,
  type ReceiptInput,
} from './register-receipt.document.js';

const SNAPSHOT: ReceiptSnapshot = {
  company: {
    name: 'Demo Autohaus GmbH',
    addressStreet: 'Musterweg 1',
    addressZip: '80331',
    addressCity: 'München',
    taxNumber: null,
    vatId: 'DE123456789',
  },
  registerSerial: 'ACP-REG-0001',
  env: 'LIVE',
  cashierName: 'Erika Musterfrau',
  invoices: [
    { number: 'RE-0007', date: '2026-04-07', amount: '100.00' },
    { number: 'RE-0008', date: '2026-04-08', amount: '50.00' },
  ],
  tenders: [
    { kind: 'CASH', amount: '120.00' },
    { kind: 'CARD', amount: '30.00' },
  ],
  cashGiven: '200.00',
  change: '80.00',
  paper: null,
  correction: null,
};

const TSE: StoredTseTransaction = {
  id: 'tx-1',
  state: 'FINISHED',
  number: 4711,
  startedAt: '2026-04-08T09:15:00.000Z',
  endedAt: '2026-04-08T09:16:30.000Z',
  clientSerialNumber: 'ACP-REG-0001',
  tssSerialNumber: 'TSS-SERIAL-9',
  signature: { value: 'PRUEFWERT123', counter: '815' },
  qrCodeData: 'V0;ACP-REG-0001;Kassenbeleg-V1',
};

describe('German register receipt (AUT-4489)', () => {
  const renderer = new TypstRenderer();
  let qrCode: Buffer;

  beforeAll(async () => {
    installTypst();
    qrCode = await QRCode.toBuffer(TSE.qrCodeData!, { width: 400 });
  }, 120_000);

  async function render(overrides: Partial<ReceiptInput> = {}) {
    const document = buildRegisterReceiptDocument('tenant-a', {
      number: 12,
      registerName: 'Theke',
      snapshot: SNAPSHOT,
      tse: TSE,
      startedAt: new Date('2026-04-08T09:14:00.000Z'),
      endedAt: new Date('2026-04-08T09:17:00.000Z'),
      copy: false,
      format: 'THERMAL',
      qrCode,
      ...overrides,
    });
    const { pages } = await inspectPdf(
      await renderer.render({ tenantId: 'tenant-a', ...document }),
    );
    return {
      pages: pages.length,
      images: pages.reduce((sum, page) => sum + page.images, 0),
      // Words may break over lines on receipt paper.
      text: pages
        .map((page) => page.text)
        .join(' ')
        .replace(/\s/g, ''),
    };
  }

  const squeezed = (value: string) => value.replace(/\s/g, '');

  it.each(['THERMAL', 'A4'] as const)(
    'prints every required point on %s',
    async (format) => {
      const receipt = await render({ format });

      for (const expected of [
        'Demo Autohaus GmbH',
        'Musterweg 1',
        '80331 München',
        'Kassenbeleg',
        '08.04.2026',
        '11:15:00',
        '11:16:30',
        'Zahlung zu Rechnung RE-0007 vom 07.04.2026, Umsatzsteuer siehe Rechnung',
        'Zahlung zu Rechnung RE-0008 vom 08.04.2026',
        '100,00 €',
        '50,00 €',
        '150,00 €',
        'Bar 120,00 €',
        'Karte 30,00 €',
        'Bar gegeben 200,00 €',
        'Rückgeld 80,00 €',
        'Transaktion Nr.: 4711',
        'Signaturzähler: 815',
        'Prüfwert: PRUEFWERT123',
        'Seriennummer Kasse: ACP-REG-0001',
        'Seriennummer TSE: TSS-SERIAL-9',
      ]) {
        expect(receipt.text).toContain(squeezed(expected));
      }
      expect(receipt.images).toBe(1);
      expect(receipt.text).not.toContain('Kopie');
      expect(receipt.text).not.toContain('TEST');
      expect(receipt.text).not.toContain(squeezed('TSE ausgefallen'));
    },
  );

  it('case 9/25: marks an outage, a test register and a reprint, without signature or QR code', async () => {
    const receipt = await render({
      tse: null,
      qrCode: null,
      copy: true,
      snapshot: { ...SNAPSHOT, env: 'TEST' },
    });

    expect(receipt.text).toContain(squeezed('TSE ausgefallen'));
    expect(receipt.text).toContain(squeezed('TEST – kein gültiger Beleg'));
    expect(receipt.text).toContain('Kopie');
    expect(receipt.text).not.toContain(squeezed('Signaturzähler'));
    expect(receipt.images).toBe(0);
  });

  const refund = {
    number: 'GS-0001',
    date: '2026-04-08',
    amount: '-30.00',
    refund: true,
  };

  it('AUT-4490: a payout on a credit note names it and the old invoice', async () => {
    const receipt = await render({
      snapshot: {
        ...SNAPSHOT,
        invoices: [{ ...refund, oldInvoice: 'RE-0007' }],
      },
    });

    expect(receipt.text).toContain(
      squeezed(
        'Auszahlung zu Gutschrift GS-0001 vom 08.04.2026, Rechnung RE-0007',
      ),
    );
  });

  it('AUT-4490: an overpayment names only the invoice, never as a credit note', async () => {
    const receipt = await render({
      snapshot: {
        ...SNAPSHOT,
        invoices: [{ ...refund, number: 'RE-0007', overpayment: true }],
      },
    });

    expect(receipt.text).toContain(
      squeezed('Auszahlung Guthaben zu Rechnung RE-0007 vom 08.04.2026'),
    );
    expect(receipt.text).not.toContain('Gutschrift');
  });
});
