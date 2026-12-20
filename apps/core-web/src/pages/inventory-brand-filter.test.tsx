import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { InventoryBrandFilterChip } from './inventory-brand-filter'

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, options?: { brand?: string }) => (options?.brand ? `${key}:${options.brand}` : key),
    }),
}))

describe('InventoryBrandFilterChip', () => {
    it('shows the active brand and removes it on click', () => {
        const onRemove = vi.fn()
        render(<InventoryBrandFilterChip brand="Porsche" onRemove={onRemove} />)
        expect(screen.getByText('partsList.brandFilterChip:Porsche')).toBeTruthy()
        fireEvent.click(screen.getByTestId('inventory-brand-filter-chip'))
        expect(onRemove).toHaveBeenCalledTimes(1)
    })

    it('renders nothing without a brand filter', () => {
        const { container } = render(<InventoryBrandFilterChip brand={undefined} onRemove={() => undefined} />)
        expect(container.firstChild).toBeNull()
    })
})
