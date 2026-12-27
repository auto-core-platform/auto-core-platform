import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import de from '../../../../../../locales/de/finance.json'
import { MissingDocumentNotice } from './MissingDocumentNotice'

registerGermanUiForTests()

describe('post dialog document notice (AUT-3266)', () => {
  afterEach(cleanup)

  it('WHEN the bill has no document THEN the dialog says so', () => {
    render(<MissingDocumentNotice invoice={{ document: null }} />)

    expect(screen.getByRole('status')).toHaveTextContent(de.purchaseBills.document.postWithout)
  })

  it('WHEN a document is attached THEN there is no notice', () => {
    render(
      <MissingDocumentNotice
        invoice={{ document: { filename: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1, uploadedAt: '2026-12-09T10:00:00.000Z' } }}
      />,
    )

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
