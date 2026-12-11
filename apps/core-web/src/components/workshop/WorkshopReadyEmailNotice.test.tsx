import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { WorkshopReadyEmailNotice as NoticeDto } from '@/api/workshop-ready-email'
import { WorkshopReadyEmailNotice } from './WorkshopReadyEmailNotice'
import de from '../../../../../locales/de/workshop.json'

const CODES = [
  'BLOCKED_NO_CUSTOMER',
  'BLOCKED_EMAIL_NOT_CONFIRMED',
  'BLOCKED_EMAIL_MISSING',
  'BLOCKED_EMAIL_INVALID',
  'BLOCKED_VEHICLE_INCOMPLETE',
  'BLOCKED_SELLER_INCOMPLETE',
  'NOT_QUEUED',
  'QUEUED',
  'SENT',
  'FAILED',
  'SUPPRESSED',
] as const

function renderNotice(code: NoticeDto['code']) {
  const client = new QueryClient()
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <WorkshopReadyEmailNotice
          orderId="o1"
          notice={{ code, message: 'English backend text' }}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

describe('WorkshopReadyEmailNotice', () => {
  it.each(CODES)('shows translated text for %s, not backend message', (code) => {
    renderNotice(code)
    expect(screen.getByText(de.readyEmail.notice[code])).toBeTruthy()
    expect(screen.queryByText('English backend text')).toBeNull()
  })

  it('shows generic text for unknown code', () => {
    renderNotice('SOMETHING_NEW' as NoticeDto['code'])
    expect(screen.getByText(de.readyEmail.notice.unknown)).toBeTruthy()
    expect(screen.queryByText('English backend text')).toBeNull()
  })
})
