import { fireEvent, screen } from '@testing-library/react'

export const TREAD_LABEL = 'Geringste Profiltiefe (mm)'
export const WHEEL_LABELS = ['Vorne links', 'Vorne rechts', 'Hinten links', 'Hinten rechts'] as const

/** Types one lowest tread value into every wheel of the (German) measurement form. */
export function fillTreads(value = '5,25') {
  for (const wheel of WHEEL_LABELS) {
    fireEvent.change(screen.getByLabelText(`${wheel} ${TREAD_LABEL}`), { target: { value } })
  }
}

/** Picks the season once when the form asks for it (no tyre set provides it). */
export function selectSeason(season: 'SUMMER' | 'WINTER' | 'ALL_SEASON' = 'SUMMER') {
  const select = screen.queryByLabelText('Saison')
  if (select) fireEvent.change(select, { target: { value: season } })
}
