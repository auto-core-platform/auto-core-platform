import { createContext, useContext } from 'react'

export type ThemeChoice = 'light' | 'dark' | 'system'

export interface ThemeContextValue {
  theme: ThemeChoice
  setTheme: (theme: string) => void
}

export const ThemeContext = createContext<ThemeContextValue>({ theme: 'system', setTheme: () => {} })

/** The chosen theme (Hell / Dunkel / System) and its setter. */
export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext)
}
