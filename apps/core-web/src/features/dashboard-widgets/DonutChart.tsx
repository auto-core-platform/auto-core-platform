import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { DonutSlice } from '@/features/dashboard-widgets/donut-slices'
import { cn } from '@/lib/utils'
import { motionDurationClass } from '@/lib/motion-tokens'

const RADIUS = 85
/** Distance of the tooltip from the middle of its slice. */
const TOOLTIP_OFFSET = 10
/** The tooltip keeps this distance from the edge of the chart. */
const EDGE = 5
/** An arc cannot end where it starts, so one value for all stops just before the full circle. */
const MAX_ANGLE = 359.999

type Arc = { slice: DonutSlice; path: string; middle: { x: number; y: number } }

/** Counter-clockwise from three o'clock, with the centre at 0/0. */
function pointAt(angle: number, radius: number) {
  const radians = (angle * Math.PI) / 180
  return { x: radius * Math.cos(radians), y: -radius * Math.sin(radians) }
}

function arcsOf(slices: DonutSlice[]): Arc[] {
  const filled = slices.filter((slice) => slice.value > 0)
  const total = filled.reduce((sum, slice) => sum + slice.value, 0)
  return filled.map((slice, index) => {
    const before = filled.slice(0, index).reduce((sum, { value }) => sum + value, 0)
    const start = (before / total) * 360
    const angle = (slice.value / total) * 360
    const from = pointAt(start, RADIUS)
    const to = pointAt(start + Math.min(angle, MAX_ANGLE), RADIUS)
    return {
      slice,
      path: `M ${from.x} ${from.y} A ${RADIUS} ${RADIUS} 0 ${angle > 180 ? 1 : 0} 0 ${to.x} ${to.y} L 0 0 Z`,
      middle: pointAt(start + angle / 2, RADIUS / 2),
    }
  })
}

/** After the point, or before it when there is no room; inside the chart as far as the tooltip fits. */
function tooltipStart(point: number, size: number, chartSize: number) {
  const after = point + TOOLTIP_OFFSET
  const end = chartSize - EDGE
  const start = after + size > end ? point - size - TOOLTIP_OFFSET : after
  return Math.max(Math.min(start, end - size), EDGE)
}

/** The slice with the tooltip; a hidden one is still where the arrow keys go on. */
type Active = { index: number | null; visible: boolean }

function nextIndex(key: string, index: number | null, count: number) {
  const step = key === 'ArrowRight' ? 1 : -1
  if (index === null) return step === 1 ? 0 : count - 1
  return Math.min(Math.max(index + step, 0), count - 1)
}

type DonutChartProps = {
  label: string
  slices: DonutSlice[]
  onSlicePress: (slice: DonutSlice) => void
}

/** Pie of up to six slices. Hover, tap and the arrow keys show the tooltip of a slice, Escape hides it. */
export function DonutChart({ label, slices, onSlicePress }: DonutChartProps) {
  const chartRef = useRef<HTMLDivElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<Active>({ index: null, visible: false })
  const arcs = arcsOf(slices)
  const shown = active.visible && active.index !== null ? arcs[active.index] : undefined
  const text = shown ? `${shown.slice.name} : ${shown.slice.value}` : null
  const middleX = shown?.middle.x
  const middleY = shown?.middle.y

  const hide = () => setActive((current) => ({ ...current, visible: false }))

  useLayoutEffect(() => {
    const chart = chartRef.current
    const tooltip = tooltipRef.current
    if (!chart || !tooltip || middleX === undefined || middleY === undefined) return
    const room = chart.getBoundingClientRect()
    const size = tooltip.getBoundingClientRect()
    const x = tooltipStart(room.width / 2 + middleX, size.width, room.width)
    const y = tooltipStart(room.height / 2 + middleY, size.height, room.height)
    tooltip.style.transform = `translate(${x}px, ${y}px)`
  }, [middleX, middleY, text])

  const visible = shown !== undefined
  useEffect(() => {
    if (!visible) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setActive((current) => ({ ...current, visible: false }))
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [visible])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Enter') {
      event.preventDefault()
      setActive((current) => ({ ...current, visible: !current.visible }))
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      setActive((current) => ({ index: nextIndex(event.key, current.index, arcs.length), visible: true }))
    }
  }

  return (
    <div ref={chartRef} className="relative h-[200px] cursor-default" data-testid="widget-donut-chart">
      <svg
        viewBox="-100 -100 200 200"
        className="size-full"
        role="application"
        aria-label={label}
        tabIndex={0}
        // Also for a pressed slice, whose tooltip is already open and stays.
        onFocus={() => setActive((current) => (current.visible ? current : { index: current.index ?? 0, visible: true }))}
        onBlur={hide}
        onKeyDown={onKeyDown}
      >
        <g data-testid="widget-donut-circle">
          {arcs.map(({ slice, path }, index) => (
            <path
              key={slice.rest ? 'rest' : `value-${slice.raw}`}
              d={path}
              fill={slice.color}
              stroke="var(--card)"
              // A pressed slice takes the focus itself, so the chart shows its focus frame for the keyboard only.
              tabIndex={-1}
              className="outline-none"
              data-testid="widget-donut-slice"
              onMouseEnter={() => setActive({ index, visible: true })}
              onMouseLeave={() => setActive({ index: null, visible: false })}
              onClick={() => onSlicePress(slice)}
            />
          ))}
        </g>
      </svg>
      <div
        ref={tooltipRef}
        aria-live="assertive"
        className={cn(
          'pointer-events-none absolute left-0 top-0 whitespace-nowrap rounded-lg border bg-popover px-2.5 py-3.5 text-popover-foreground transition-transform motion-reduce:transition-none',
          motionDurationClass.overlay,
          shown ? 'visible' : 'invisible',
        )}
        data-testid="widget-donut-tooltip"
      >
        {text}
      </div>
    </div>
  )
}
