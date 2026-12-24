import { createContext } from 'react'

/** VAT rates a line of the shown order may carry (AUT-4368); undefined hides the VAT field. */
export const LineTaxRatesContext = createContext<readonly number[] | undefined>(undefined)
