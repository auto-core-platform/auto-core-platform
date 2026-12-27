import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { i18n } from '@/lib/i18n'
import { IntakeOdometerField } from './IntakeOdometerField'

afterEach(() => cleanup())

describe('IntakeOdometerField last reading (AUT-3636)', () => {
  it('dates a value typed in the vehicle file without an empty order number', async () => {
    await i18n.loadNamespaces('workshop')
    await i18n.changeLanguage('de')
    render(
      <IntakeOdometerField
        value=''
        onChange={() => undefined}
        last={{ odometer: 112500, recordedAt: '2026-03-20T08:00:00.000Z', orderNumber: null, source: 'VEHICLE' }}
        warning={null}
        confirmed={false}
      />,
    )

    expect(screen.getByTestId('odometer-last-known').textContent).toMatch(/^Zuletzt: 112\.500 km am [\d.]+$/)
  })
})
