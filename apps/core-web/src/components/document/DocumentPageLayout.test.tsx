import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { DocumentPageLayout } from './DocumentPageLayout'

afterEach(cleanup)

describe('DocumentPageLayout', () => {
  it('renders header, facts, notices, main, aside and footer in reading order (main before aside)', () => {
    render(
      <DocumentPageLayout
        header={<div>header</div>}
        facts={<div>facts</div>}
        notices={<div>notices</div>}
        aside={<p>context</p>}
        asideLabel="Kontext"
        below={<div>below</div>}
      >
        <p>main</p>
      </DocumentPageLayout>,
    )
    const text = screen.getByTestId('document-page').textContent
    expect(text).toBe('headerfactsnoticesmaincontextbelow')
    expect(screen.getByRole('complementary', { name: 'Kontext' })).toHaveTextContent('context')
  })

  it('switches columns by a container query on the page content, not the viewport', () => {
    render(
      <DocumentPageLayout header={<div />} aside={<p>context</p>} asideLabel="Kontext">
        <p>main</p>
      </DocumentPageLayout>,
    )
    expect(screen.getByTestId('document-page')).toHaveClass('@container/doc')
    const grid = screen.getByTestId('document-main').parentElement!
    expect(grid.className).toContain('@min-[60rem]/doc:grid-cols-')
    expect(grid.className).not.toMatch(/(^|\s)(sm|md|lg|xl):/)
  })

  it('gives a wide table more room: narrower context column, later side by side, cards in pairs while stacked', () => {
    render(
      <DocumentPageLayout header={<div />} aside={<p>context</p>} asideLabel="Kontext" wideMain>
        <p>main</p>
      </DocumentPageLayout>,
    )
    const grid = screen.getByTestId('document-main').parentElement!
    expect(grid.className).toContain('@min-[68rem]/doc:grid-cols-[minmax(0,1fr)_16.5rem]')
    expect(grid.className).not.toContain('@min-[60rem]/doc:grid-cols-')
    expect(screen.getByTestId('document-aside').className).toContain('@min-[40rem]/doc:grid-cols-2')
  })

  it('keeps the context element when it moves between beside and below', () => {
    const page = (asideBelow: boolean) => (
      <DocumentPageLayout header={<div />} aside={<input />} asideLabel="Kontext" asideBelow={asideBelow} wideMain>
        <p>main</p>
      </DocumentPageLayout>
    )
    const { rerender } = render(page(true))
    const field = screen.getByRole('textbox')
    const grid = screen.getByTestId('document-main').parentElement!
    expect(grid.className).not.toContain('grid-cols-[')

    rerender(page(false))
    expect(grid.className).toContain('@min-[68rem]/doc:grid-cols-[')
    expect(screen.getByRole('textbox')).toBe(field)
  })

  it('stays one column without an aside', () => {
    render(
      <DocumentPageLayout header={<div />}>
        <p>main</p>
      </DocumentPageLayout>,
    )
    expect(screen.queryByTestId('document-aside')).toBeNull()
    expect(screen.getByTestId('document-main').parentElement!.className).not.toContain('grid-cols-[')
  })
})
