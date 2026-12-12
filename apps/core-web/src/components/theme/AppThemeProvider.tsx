import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ThemeContext, type ThemeChoice } from './useTheme'
import { setPrintJobLight } from '@/hooks/useForceLightTheme'

/** localStorage key of the chosen theme (Hell / Dunkel / System). */
export const THEME_STORAGE_KEY = 'acp-theme'

/** Printing is always light: the page switches to the light tokens for the duration of the print job. */
function useLightWhilePrinting() {
  useEffect(() => {
    const start = () => setPrintJobLight(true)
    const end = () => setPrintJobLight(false)
    window.addEventListener('beforeprint', start)
    window.addEventListener('afterprint', end)
    return () => {
      window.removeEventListener('beforeprint', start)
      window.removeEventListener('afterprint', end)
    }
  }, [])
}

const DARK_QUERY = '(prefers-color-scheme: dark)'

function readStoredTheme(): ThemeChoice {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    return stored === 'light' || stored === 'dark' ? stored : 'system'
  } catch {
    return 'system'
  }
}

/** Flips the `dark` class on `<html>` with transitions paused, so a switch does not animate every colour. */
function applyDarkClass(dark: boolean) {
  const root = document.documentElement
  if (root.classList.contains('dark') === dark) return
  const style = document.createElement('style')
  style.appendChild(document.createTextNode('*,*::before,*::after{transition:none!important}'))
  document.head.appendChild(style)
  root.classList.toggle('dark', dark)
  // Reading a style forces the flip to be painted before transitions come back.
  void window.getComputedStyle(document.body).opacity
  window.setTimeout(() => style.remove(), 1)
}

/**
 * Theme for the whole app: the `dark` class on `<html>`, remembered in localStorage, `system` by default.
 * No inline script is rendered here (React 19 logs an error for scripts in components); the pre-paint
 * script in `index.html` sets the class before the first paint, this provider keeps it in step afterwards.
 * `color-scheme` comes from `index.css` (`.dark`, `.theme-light`), not from an inline style that a forced-light page could not override.
 */
export function AppThemeProvider({ children }: { children: ReactNode }) {
  useLightWhilePrinting()
  const [theme, setThemeState] = useState<ThemeChoice>(readStoredTheme)

  useEffect(() => {
    const media = window.matchMedia(DARK_QUERY)
    const apply = () => applyDarkClass(theme === 'dark' || (theme === 'system' && media.matches))
    apply()
    if (theme !== 'system') return
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])

  const setTheme = useCallback((next: string) => {
    const choice: ThemeChoice = next === 'light' || next === 'dark' ? next : 'system'
    setThemeState(choice)
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, choice)
    } catch {
      // Storage may be blocked; the choice still applies for this visit.
    }
  }, [])

  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
