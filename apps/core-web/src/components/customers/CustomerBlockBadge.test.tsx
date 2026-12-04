import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import enEnums from '../../../../../locales/en/enums.json'
import { i18n } from '@/lib/i18n'
import { CustomerBlockBadge } from './CustomerBlockBadge'
import { CustomerBlockOverrideControl } from './CustomerBlockOverrideControl'

describe('CustomerBlockBadge (AUT-639)', () => {
  afterEach(async () => {
    cleanup()
    await i18n.changeLanguage('de')
  })

  it('renders nothing when blockLevel is NONE', () => {
    const { container } = render(<CustomerBlockBadge blockLevel="NONE" blockReason="Alt" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders German red badge with reason for INVOICING and ALL', () => {
    render(<CustomerBlockBadge blockLevel="INVOICING" blockReason="Offene Rechnung" />)
    expect(screen.getByText('Rechnungssperre')).toBeInTheDocument()
    expect(screen.getByText('Offene Rechnung')).toBeInTheDocument()

    cleanup()
    render(<CustomerBlockBadge blockLevel="ALL" blockReason="Zahlungsverzug" />)
    expect(screen.getByText('Vollsperre')).toBeInTheDocument()
    expect(screen.getByText('Zahlungsverzug')).toBeInTheDocument()
  })

  it('renders English badge labels when language is en', async () => {
    i18n.addResourceBundle('en', 'enums', enEnums, true, true)
    await i18n.changeLanguage('en')
    render(<CustomerBlockBadge blockLevel="INVOICING" blockReason="Overdue invoice" />)
    expect(screen.getByText('Invoicing blocked')).toBeInTheDocument()
    expect(screen.getByText('Overdue invoice')).toBeInTheDocument()
  })
})

describe('CustomerBlockOverrideControl (AUT-639)', () => {
  afterEach(() => {
    cleanup()
  })

  it('shows override checkbox and reason input only for OWNER', () => {
    render(
      <CustomerBlockOverrideControl
        blockLevel="ALL"
        blockReason="Zahlungsverzug"
        isOwner={true}
        overrideEnabled={true}
        onOverrideEnabledChange={() => {}}
        overrideReason=""
        onOverrideReasonChange={() => {}}
      />,
    )
    expect(screen.getByLabelText('Sperre als Inhaber übersteuern')).toBeInTheDocument()
    expect(screen.getByLabelText('Grund für Aufhebung')).toBeInTheDocument()

    cleanup()
    render(
      <CustomerBlockOverrideControl
        blockLevel="ALL"
        blockReason="Zahlungsverzug"
        isOwner={false}
        overrideEnabled={false}
        onOverrideEnabledChange={() => {}}
        overrideReason=""
        onOverrideReasonChange={() => {}}
      />,
    )
    expect(screen.queryByLabelText('Sperre als Inhaber übersteuern')).not.toBeInTheDocument()
    expect(screen.getByText('Nur Inhaber dürfen eine Sperre aufheben.')).toBeInTheDocument()
  })
})
