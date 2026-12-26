import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

import { accessForRole } from '@/access/test-access'
import type { WarrantyClaim } from '@/api/types'
import { WarrantyClaimEditor } from './WarrantyClaimEditor'

/** The editor with the brand fields reading through the (mocked) API. */
export function renderEditorWithRealBrand(claim: WarrantyClaim) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/workshop/orders/order-1/garantie-kulanz']}>
        <WarrantyClaimEditor
          orderId="order-1"
          orderNumber="WO-2026-0007"
          claim={claim}
          tasks={[]}
          lineClaimedElsewhere={new Map()}
          access={accessForRole('SALES')}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
