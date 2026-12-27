import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { setupStatus } from '@/features/onboarding-checklist/setup-status.test-fixture'
import { OnboardingChecklist } from './PlatformTenantOnboarding'

afterEach(cleanup)

describe('platform tenant setup list (AUT-3229)', () => {
  it('shows the same seven steps as settings and dashboard, as status without links', () => {
    render(<OnboardingChecklist onboarding={setupStatus(['company', 'site'])} />)

    expect(screen.getByRole('heading', { name: 'Einrichtung 2/7' })).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((item) => item.querySelector('span')?.textContent)).toEqual([
      'Firma vollständig',
      'Standort',
      'Team',
      'Arbeitsplätze',
      'Buchhaltung bereit',
      'Erster Auftrag',
      'Erste Rechnung',
    ])
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
