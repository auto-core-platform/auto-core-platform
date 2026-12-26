import { createContext } from 'react'

/** VAT rates a line of the shown order may carry (AUT-4368); undefined hides the VAT field. */
export const LineTaxRatesContext = createContext<readonly number[] | undefined>(undefined)

/** AUT-644: which core and Altteil lines the shown order offers; undefined offers none. */
export type CoreLineSettings = { country: 'AT' | 'DE'; coreValueAt: boolean; flatRateFarmer: boolean }
export const CoreLineSettingsContext = createContext<CoreLineSettings | undefined>(undefined)

/** AUT-644: all lines of the task, to see which linked lines a part already has. */
export const TaskCoreLinesContext = createContext<readonly { id: string; linkedLineId?: string | null; lineKind?: string | null }[]>([])
