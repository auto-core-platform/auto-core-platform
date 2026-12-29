import { createContext, useContext } from 'react'

/**
 * Where a card stands. The page frame says it once; every `Card` below takes the right size by itself, so no card needs
 * a switch for "narrow". `page`: free on a page (default). `main`: in the main column. `side`: a line of the side panel.
 */
export type CardPlace = 'page' | 'main' | 'side'

export const CardPlaceContext = createContext<CardPlace>('page')

export const useCardPlace = () => useContext(CardPlaceContext)
