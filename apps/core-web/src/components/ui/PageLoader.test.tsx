import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import deCommon from '../../../../../locales/de/common.json'
import { PageLoader } from './PageLoader'

describe('PageLoader', () => {
  it('uses the application loading copy', () => {
    render(<PageLoader />)

    expect(screen.getByText(deCommon.pageLoader.loading)).toBeInTheDocument()
    expect(screen.queryByText('Loading module...')).not.toBeInTheDocument()
  })
  it('moves with CSS and stands still under reduced motion (AUT-4927)', () => {
    const { container } = render(<PageLoader />)

    const animated = container.querySelectorAll('[class*="animate-page-loader"]')
    expect(animated).toHaveLength(2)
    animated.forEach((element) => expect(element).toHaveClass('motion-reduce:animate-none'))
  })
})
