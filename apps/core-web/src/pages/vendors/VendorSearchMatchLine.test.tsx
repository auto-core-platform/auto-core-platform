import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { VendorSearchMatchLine } from './VendorSearchMatchLine'

describe('VendorSearchMatchLine (AUT-3706)', () => {
    afterEach(async () => {
        await changeUiLanguage('de')
    })

    it.each([
        ['de', 'Ansprechpartner Petra Huber'] as const,
        ['en', 'Contact Petra Huber'] as const,
    ])('WHEN a contact matched in %s THEN the row says why', async (language, text) => {
        await changeUiLanguage(language)
        render(<VendorSearchMatchLine match={{ field: 'contact', value: 'Petra Huber' }} />)
        expect(screen.getByText(text)).toBeInTheDocument()
    })

    it('WHEN the name explains the hit THEN no line is shown', () => {
        const { container } = render(<VendorSearchMatchLine match={null} />)
        expect(container).toBeEmptyDOMElement()
    })
})
