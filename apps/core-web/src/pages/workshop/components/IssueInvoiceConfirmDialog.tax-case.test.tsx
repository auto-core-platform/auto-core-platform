import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initI18n } from '@/lib/i18n'
import type { InvoiceSettingsNotice } from '@/lib/invoice-settings-notice'
import { deCommon } from '@/test/de-common'
import deErrors from '../../../../../../locales/de/errors.json'
import { executeIssueInvoiceWithDiscounts } from '../hooks/useWorkshopCheckout.logic'
import { IssueInvoiceConfirmDialog } from './IssueInvoiceConfirmDialog'

/** What the checkout hands to the dialog after the API refused to issue the invoice. */
async function noticeAfterRefusal(params: Record<string, string>): Promise<InvoiceSettingsNotice | null> {
  let notice: InvoiceSettingsNotice | null = null
  const refusal = Object.assign(new Error('api'), {
    status: 422,
    data: { statusCode: 422, code: 'ACCOUNTING_MAPPING_INCOMPLETE', params },
  })
  await executeIssueInvoiceWithDiscounts({
    activeInvoiceId: 'inv-1',
    fetchedInvoice: null,
    lineDiscountOverrides: {},
    checkoutLineRowByRowKey: new Map(),
    updateInvoiceDiscount: { mutateAsync: vi.fn() },
    issueInvoice: { mutateAsync: vi.fn().mockRejectedValue(refusal) },
    onSettingsNotice: (next) => {
      notice = next
    },
  })
  return notice
}

describe('IssueInvoiceConfirmDialog: tax case without an account (AUT-4866)', () => {
  beforeEach(async () => {
    await initI18n()
  })
  afterEach(cleanup)

  it('names the tax case and links to its row', async () => {
    const settingsNotice = await noticeAfterRefusal({ taxCase: 'REVERSE_CHARGE', legalEntityId: 'le-1' })
    render(
      <IssueInvoiceConfirmDialog
        open
        invoice={null}
        totals={{ discount: 0, net: 50, tax: 0, gross: 50 }}
        isIssuing={false}
        settingsNotice={settingsNotice}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
      { wrapper: MemoryRouter },
    )

    expect(screen.getByText(deErrors.taxCaseAccountMissing.REVERSE_CHARGE)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: deCommon.taxCaseAccount.open })).toHaveAttribute(
      'href',
      '/settings/finance?subtab=accounting-export&legalEntityId=le-1#mapping-rev-tax_case:REVERSE_CHARGE:STANDARD:0.00',
    )
  })
})
