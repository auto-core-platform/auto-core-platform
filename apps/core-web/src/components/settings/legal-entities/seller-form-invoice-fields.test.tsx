import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { LegalEntityRecord } from '@/api/site-admin'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { LegalEntitySellerForm } from './seller-form'

vi.mock('@/api/site-admin', () => ({ useUpdateLegalEntity: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('../legal-entity-bank-accounts', () => ({ LegalEntityBankAccounts: () => null }))
vi.mock('../useAutoSaveLeaveGuard', () => ({ useAutoSaveLeaveGuard: () => ({ dialogOpen: false }) }))
vi.mock('@/pages/vehicle-stock/use-purchase-leave-guard', () => ({ PurchaseLeaveDialog: () => null }))

function renderForm(overrides: Partial<LegalEntityRecord> = {}) {
  const entity = {
    id: 'le-1',
    name: 'Muster GmbH',
    country_iso: 'AT',
    payment_terms_days: 14,
    payment_terms_text: null,
    seller_readiness: { is_ready: false, missing_fields: ['address_street'] },
    ...overrides,
  } as LegalEntityRecord
  render(
    <TooltipProvider>
      <LegalEntitySellerForm entity={entity} onSaved={vi.fn()} />
    </TooltipProvider>,
  )
}

const field = (name: string) => screen.getByRole(name === 'days' ? 'spinbutton' : 'textbox', {
  name: new RegExp(`^${name === 'days' ? 'Zahlungsziel' : name}`),
})
const text = () => screen.getByRole('textbox', { name: /^Zahlungsbedingungen/ })

describe('LegalEntitySellerForm invoice fields (AUT-3404)', () => {
  it('marks every field an AT invoice needs as required', async () => {
    await i18n.changeLanguage('de')
    renderForm()

    for (const name of ['Firmenname', 'Straße', 'Postleitzahl', 'Ort', 'UID', 'days']) {
      expect(field(name)).toHaveAttribute('aria-required', 'true')
    }
    expect(field('Steuernummer')).not.toHaveAttribute('aria-required')
    expect(text()).not.toHaveAttribute('aria-required')
  })

  it('asks a DE company for one of tax number and VAT ID', async () => {
    await i18n.changeLanguage('de')
    renderForm({ country_iso: 'DE' })

    expect(field('Steuernummer')).toHaveAttribute('aria-required', 'true')
    expect(field('USt-IdNr')).toHaveAttribute('aria-required', 'true')
    expect(screen.getByText('Eine der beiden Angaben genügt.')).toBeInTheDocument()

    fireEvent.change(field('Steuernummer'), { target: { value: '12/345/67890' } })
    expect(field('USt-IdNr')).not.toHaveAttribute('aria-required')
  })

  it.each([
    ['de', '14', 'Zahlbar innerhalb von 14 Tagen ohne Abzug.'],
    ['de', '1', 'Zahlbar innerhalb von 1 Tag ohne Abzug.'],
    ['de', '0', 'Zahlbar sofort ohne Abzug.'],
    ['en', '30', 'Payable within 30 days without deduction.'],
  ])('shows the standard text of an empty field (%s, %s days)', async (language, days, standard) => {
    await i18n.changeLanguage(language)
    await ensureNamespaceLoaded('settings')
    renderForm({ payment_terms_days: Number(days) })

    expect(screen.getByPlaceholderText(standard)).toHaveValue('')
  })

  it('uses the singular in the hint for one day', async () => {
    await i18n.changeLanguage('de')
    await ensureNamespaceLoaded('settings')
    renderForm({ payment_terms_text: 'Zahlbar in 1 Tag.' })

    expect(screen.getByText('Text nennt 1 Tag, Zahlungsziel ist 14.')).toBeInTheDocument()
  })

  it('hints when an own text names other days than the payment term', async () => {
    await i18n.changeLanguage('de')
    renderForm({ payment_terms_text: 'Zahlbar in 14 Tagen.' })
    expect(screen.queryByText(/Text nennt/)).not.toBeInTheDocument()

    fireEvent.change(field('days'), { target: { value: '30' } })
    expect(screen.getByText('Text nennt 14 Tage, Zahlungsziel ist 30.')).toBeInTheDocument()
    expect(text()).toHaveAccessibleDescription('Text nennt 14 Tage, Zahlungsziel ist 30.')

    fireEvent.change(text(), { target: { value: 'Zahlbar in {tage} Tagen.' } })
    expect(screen.queryByText(/Text nennt/)).not.toBeInTheDocument()
  })
})
