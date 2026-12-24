/** Most slices one donut draws; with more values the last one collects the rest. */
const MAX_SLICES = 6

/** One colour per slice, so none repeats in a chart: the five theme chart tokens and a pale neutral for the sixth. */
const SLICE_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'color-mix(in oklab, var(--muted-foreground) 40%, var(--card))',
]

export type DonutGroup = { raw: string; name: string; value: number }

export type DonutSlice = DonutGroup & {
  color: string
  /** The groups behind the "other" slice; absent on a slice of a single value. */
  rest?: DonutGroup[]
}

/**
 * Up to six groups keep their order (a status diagram follows the server's). With more, the largest are slices of
 * their own and the others are summed into one last slice named by `otherName`.
 */
export function buildDonutSlices(groups: DonutGroup[], otherName: (count: number) => string): DonutSlice[] {
  const fits = groups.length <= MAX_SLICES
  const sorted = fits ? groups : [...groups].sort((left, right) => right.value - left.value)
  const own = fits ? sorted : sorted.slice(0, MAX_SLICES - 1)
  const slices: DonutSlice[] = own.map((group, index) => ({ ...group, color: SLICE_COLORS[index] }))
  const rest = sorted.slice(own.length)
  if (rest.length > 0) {
    slices.push({
      raw: '',
      name: otherName(rest.length),
      value: rest.reduce((sum, group) => sum + group.value, 0),
      color: SLICE_COLORS[MAX_SLICES - 1],
      rest,
    })
  }
  return slices
}
