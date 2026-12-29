import { createContext } from "react"
import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs))
}

export { formatCurrency } from '@/lib/format'

/**
 * Where a card stands. The page frame says it once; every `Card` below takes the right size by itself, so no card needs
 * a switch for "narrow". `page`: free on a page (default). `main`: in the main column. `side`: a line of the side panel.
 * It lives here because cards and dialogs share it: a file of its own would be one more file at the start of the app.
 */
export type CardPlace = 'page' | 'main' | 'side'

export const CardPlaceContext = createContext<CardPlace>('page')
