import { useCallback } from 'react'
import { useNavigate, type NavigateFunction, type NavigateOptions, type To } from 'react-router-dom'
import { guardedNavigation } from '@/lib/navigation-guard'

/**
 * `navigate` that lets the page's leave guard save or ask first, for buttons and Strg+K actions.
 * History steps (`navigate(-1)`) are already held by the guard's popstate handling.
 */
export function useGuardedNavigate(): NavigateFunction {
  const navigate = useNavigate()
  return useCallback(
    (to: To | number, options?: NavigateOptions) => {
      if (typeof to === 'number') return navigate(to)
      guardedNavigation(() => void navigate(to, options))
    },
    [navigate],
  ) as NavigateFunction
}
