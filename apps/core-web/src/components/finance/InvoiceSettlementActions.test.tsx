import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { accessForRole } from '@/access/test-access'
import { useInvoiceSettlement } from '@/api/useInvoiceSettlement'
import { InvoiceSettlementActions } from './InvoiceSettlementActions'
import { InvoiceSettlementPanel } from './InvoiceSettlementPanel'
import type { SettlementPaymentSummary } from '@/api/useInvoiceSettlement'
import deFinance from '../../../../../locales/de/finance.json'

vi.mock('@/api/useInvoiceSettlement', () => ({
  SettlementMutationError: class extends Error {},
  settlementSuccessToastMessageKey: () => undefined,
  useCancelFiscalReceipt: () => ({ mutate: vi.fn(), isPending: false }),
  useInvoiceSettlement: vi.fn(),
  useRecordSettlement: () => ({ mutate: vi.fn(), isPending: false }),
  useReconcileSettlement: () => ({ mutate: vi.fn(), isPending: false }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('fiscal settlement disabled (AUT-844)', () => {
  it('shows the compact fiscal-off line to settlement managers', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    render(<MemoryRouter><InvoiceSettlementActions invoiceId="inv-1" invoiceStatus="ISSUED" access={accessForRole('OWNER')} /></MemoryRouter>)

    expect(screen.getByText(deFinance.settlement.fiscalOff)).toBeInTheDocument()
    expect(screen.getByText(deFinance.settlement.fiscalOffNext)).toBeInTheDocument()
  })

  it('AUT-1601: links ADMIN to the legal entity setting', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    render(<MemoryRouter><InvoiceSettlementActions invoiceId="inv-1" invoiceStatus="ISSUED" access={accessForRole('ADMIN')} /></MemoryRouter>)

    const link = screen.getByRole('link', { name: deFinance.settlement.fiscalOffSettings })
    expect(link.getAttribute('href')).toContain('legal-entities')
  })

  it('AUT-1601: shows no settings link without member.update', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)
    const base = accessForRole('ADMIN')
    const permissions = new Set(base.permissions)
    permissions.delete('member.update')

    render(<MemoryRouter><InvoiceSettlementActions invoiceId="inv-1" invoiceStatus="ISSUED" access={{ ...base, permissions }} /></MemoryRouter>)

    expect(screen.getByText(deFinance.settlement.fiscalOff)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('renders nothing for roles that cannot issue invoices while fiscal settlement is off', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    const { container } = render(
      <InvoiceSettlementActions invoiceId="inv-1" invoiceStatus="ISSUED" access={accessForRole('TECH')} />,
    )

    expect(container).toBeEmptyDOMElement()
  })

  it('keeps the settlement panel hidden while fiscal settlement is off', () => {
    render(<InvoiceSettlementPanel outstanding={100} payment={null} rksvMode="OFF" />)

    expect(screen.queryByText(deFinance.settlement.title)).not.toBeInTheDocument()
  })
})

describe('ACCOUNTING without settlement record permission (AUT-1352)', () => {
  it('renders no payment panel although it may create credit notes', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    const { container } = render(
      <InvoiceSettlementActions invoiceId="inv-1" invoiceStatus="ISSUED" access={accessForRole('ACCOUNTING')} />,
    )

    expect(container).toBeEmptyDOMElement()
  })
})

describe('SALES may issue but not collect (AUT-1602)', () => {
  it.each(['ISSUED', 'FINALIZED'])('shows the cashier/admin hint and no record button on a %s invoice', (status) => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    render(<InvoiceSettlementActions invoiceId="inv-1" invoiceStatus={status} access={accessForRole('SALES')} />)

    expect(screen.getByText(deFinance.settlement.adminOnly)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows no hint on a paid invoice', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    const { container } = render(
      <InvoiceSettlementActions invoiceId="inv-1" invoiceStatus="PAID" access={accessForRole('SALES')} />,
    )

    expect(container).toBeEmptyDOMElement()
  })
})

describe('role without invoice permissions (AUT-852)', () => {
  it('renders no settlement block and no empty card while settlement data is still loading', () => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: undefined,
      isLoading: true,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    const { container } = render(
      <InvoiceSettlementActions invoiceId="inv-1" invoiceStatus="PAID" access={accessForRole('SALES')} />,
    )

    expect(container).toBeEmptyDOMElement()
  })
})

describe('compact settlement card (AUT-1036)', () => {
  it('shows the outstanding EUR amount without the explanatory sentence', () => {
    render(
      <InvoiceSettlementPanel
        outstanding={96}
        payment={null}
        rksvMode="REQUIRED_EXTERNAL_KASSE"
      />,
    )

    expect(screen.getByText('Offen: € 96,00')).toBeInTheDocument()
    expect(screen.queryByText(/für die Werkstattrechnung/)).not.toBeInTheDocument()
  })
})

describe('outstanding amount after a finalized credit note (AUT-1069)', () => {
  it('labels the outstanding amount, not the invoice gross, on the settlement panel', () => {
    render(<InvoiceSettlementPanel outstanding={100} payment={null} rksvMode="REQUIRED_EXTERNAL_KASSE" />)

    expect(screen.getByText('Offen: € 100,00')).toBeInTheDocument()
    expect(screen.queryByText(/120,00/)).not.toBeInTheDocument()
  })

  it('shows a short status label instead of an amount when nothing is outstanding', () => {
    render(<InvoiceSettlementPanel outstanding={0} payment={null} rksvMode="REQUIRED_EXTERNAL_KASSE" />)

    expect(screen.getByText(deFinance.settlement.nothingOutstanding)).toBeInTheDocument()
    expect(screen.queryByText(/Offen:/)).not.toBeInTheDocument()
  })

  it.each([
    ['0.00', false],
    ['100.00', true],
  ])('with outstanding %s the settle action is offered: %s', (outstanding, offered) => {
    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'REQUIRED_EXTERNAL_KASSE', payment: null, outstanding },
      isLoading: false,
    } as unknown as ReturnType<typeof useInvoiceSettlement>)

    render(<InvoiceSettlementActions invoiceId="inv-1" invoiceStatus="ISSUED" access={accessForRole('OWNER')} />)

    const record = screen.queryByRole('button', { name: deFinance.actions.recordSettlement })
    expect(record !== null).toBe(offered)
  })
})

const fullEurPayment: SettlementPaymentSummary = {
  id: 'pay-1',
  idempotencyKey: 'idem-1',
  status: 'SETTLED',
  method: 'CASH',
  amount: '96.00',
  currency: 'EUR',
  externalReceiptNumber: '42',
  externalReceiptDate: '2026-09-21',
  fiscalReceipts: [],
}

describe('full EUR settlement card (AUT-1091)', () => {
  it('WHEN the settlement card shows a full EUR payment THEN the amount is not a helper sentence under the title', () => {
    render(
      <InvoiceSettlementPanel outstanding={0} payment={fullEurPayment} rksvMode="REQUIRED_EXTERNAL_KASSE" />,
    )

    expect(screen.getByRole('heading', { name: deFinance.settlement.title })).toBeInTheDocument()
    expect(screen.getByText('Zahlung Abgerechnet')).toBeInTheDocument()
    expect(screen.queryByText(/96,00/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Volle EUR|EUR-Abrechnung/)).not.toBeInTheDocument()
    expect(screen.queryByText(deFinance.settlement.nothingOutstanding)).not.toBeInTheDocument()
  })

  it('WHEN external Kasse and an open receipt apply THEN those hints still render', () => {
    render(
      <InvoiceSettlementPanel
        outstanding={0}
        payment={{
          ...fullEurPayment,
          externalReceiptNumber: null,
          externalReceiptDate: null,
          fiscalReceipts: [
            {
              id: 'rcpt-1',
              providerReceiptId: 'prov-1',
              receiptType: 'NORMAL',
              state: 'PENDING',
              receiptNumber: null,
              timeSignature: null,
              cashRegisterSerialNumber: null,
              qrCodeData: null,
              signed: null,
              hints: null,
              providerRequestId: null,
            },
          ],
        }}
        rksvMode="REQUIRED_EXTERNAL_KASSE"
      />,
    )

    expect(screen.getByText(deFinance.settlement.externalKasseHint)).toBeInTheDocument()
    expect(screen.getByText(deFinance.settlement.openReceiptHint)).toBeInTheDocument()
    expect(screen.queryByText(/96,00/)).not.toBeInTheDocument()
  })
})

describe('settlement payment details (AUT-2381)', () => {
  it('WHEN a card payment is settled externally THEN method, receipt number, Austrian date and recorder show and the input hint is gone', () => {
    render(
      <InvoiceSettlementPanel
        outstanding={0}
        payment={{
          ...fullEurPayment,
          method: 'CARD',
          externalReceiptNumber: 'K-4711',
          externalReceiptDate: '2026-12-09',
          recordedByName: 'Anna Berger',
        }}
        rksvMode="REQUIRED_EXTERNAL_KASSE"
      />,
    )

    expect(screen.getByTestId('settlement-payment-details')).toHaveTextContent(
      'Karte · Kassenbeleg K-4711 vom 09.12.2026 · erfasst von Anna Berger',
    )
    expect(screen.queryByText(deFinance.settlement.externalKasseHint)).not.toBeInTheDocument()
  })

  it('WHEN the payment has no receipt data or recorder THEN only the method shows', () => {
    render(
      <InvoiceSettlementPanel
        outstanding={0}
        payment={{ ...fullEurPayment, externalReceiptNumber: null, externalReceiptDate: null }}
        rksvMode="REQUIRED_EXTERNAL_KASSE"
      />,
    )

    expect(screen.getByTestId('settlement-payment-details')).toHaveTextContent(/^Bar$/)
  })
})
