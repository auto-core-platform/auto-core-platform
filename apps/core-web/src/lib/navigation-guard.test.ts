import { describe, expect, it, vi } from 'vitest'
import { guardedNavigation, registerNavigationInterceptor, registerPopStateInterceptor } from './navigation-guard'

describe('navigation guard', () => {
  it('proceeds at once without an interceptor', () => {
    const proceed = vi.fn()
    guardedNavigation(proceed)
    expect(proceed).toHaveBeenCalledOnce()
  })

  it('hands the navigation to the interceptor until it is released', () => {
    const proceed = vi.fn()
    const release = registerNavigationInterceptor(vi.fn())
    guardedNavigation(proceed)
    expect(proceed).not.toHaveBeenCalled()
    release()
    guardedNavigation(proceed)
    expect(proceed).toHaveBeenCalledOnce()
  })
})

describe('registerPopStateInterceptor', () => {
  it('hands popstate events to the active interceptor until released', () => {
    const seen: PopStateEvent[] = []
    const release = registerPopStateInterceptor((event) => seen.push(event))
    window.dispatchEvent(new PopStateEvent('popstate'))
    release()
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(seen).toHaveLength(1)
  })
})
