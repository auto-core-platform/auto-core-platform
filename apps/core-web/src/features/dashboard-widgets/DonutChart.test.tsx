import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DonutChart } from './DonutChart'
import { buildDonutSlices } from './donut-slices'

function renderChart(values: number[]) {
  const onSlicePress = vi.fn()
  const groups = values.map((value, index) => ({ raw: `r${index}`, name: `Wert ${index}`, value }))
  render(<DonutChart label="Aufträge" slices={buildDonutSlices(groups, (count) => `Weitere (${count})`)} onSlicePress={onSlicePress} />)
  return onSlicePress
}

const slices = () => screen.getAllByTestId('widget-donut-slice')
const chart = () => screen.getByRole('application', { name: 'Aufträge' })
const tooltip = () => screen.getByTestId('widget-donut-tooltip')

/** The numbers of "M x y A r r 0 large sweep x y L 0 0 Z", rounded. */
const pathNumbers = (index: number) => (slices()[index].getAttribute('d')?.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map((n) => Math.round(Number(n)) + 0)

describe('DonutChart', () => {
  it('WHEN values are drawn THEN the slices run counter-clockwise from three o’clock by their share', () => {
    renderChart([2, 1, 1])
    expect(pathNumbers(0)).toEqual([85, 0, 85, 85, 0, 0, 0, -85, 0, 0, 0])
    expect(pathNumbers(1)).toEqual([-85, 0, 85, 85, 0, 0, 0, 0, 85, 0, 0])
    expect(pathNumbers(2)).toEqual([0, 85, 85, 85, 0, 0, 0, 85, 0, 0, 0])
    expect(slices()[0]).toHaveAttribute('fill', 'var(--chart-1)')
  })

  it('WHEN one value has everything THEN the whole circle is drawn', () => {
    renderChart([4])
    const [fromX, fromY, , , , large, , toX, toY] = pathNumbers(0)
    expect([fromX, fromY, large, toX, toY]).toEqual([85, 0, 1, 85, 0])
    expect(slices()[0].getAttribute('d')).not.toMatch(/^M 85 0 A 85 85 0 1 0 85 0 /)
  })

  it('WHEN a value is zero THEN it has no slice and the next one keeps its own press', () => {
    const onSlicePress = renderChart([0, 3, 0, 1])
    expect(slices()).toHaveLength(2)
    fireEvent.click(slices()[1])
    expect(onSlicePress).toHaveBeenCalledWith(expect.objectContaining({ raw: 'r3' }))
  })

  it('WHEN all values are zero THEN the chart stays empty and the keyboard does nothing', () => {
    renderChart([0, 0])
    expect(screen.queryByTestId('widget-donut-slice')).not.toBeInTheDocument()
    fireEvent.focus(chart())
    fireEvent.keyDown(chart(), { key: 'ArrowRight' })
    expect(tooltip()).toBeEmptyDOMElement()
  })

  it('WHEN the pointer is on a slice THEN the tooltip names it, until the pointer leaves or Escape is pressed', () => {
    renderChart([5, 3])
    fireEvent.mouseEnter(slices()[1])
    expect(tooltip()).toHaveTextContent('Wert 1 : 3')
    expect(tooltip()).toHaveClass('visible')
    fireEvent.mouseLeave(slices()[1])
    expect(tooltip()).toBeEmptyDOMElement()
    expect(tooltip()).toHaveClass('invisible')
    fireEvent.mouseEnter(slices()[0])
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(tooltip()).toBeEmptyDOMElement()
  })

  it('WHEN the chart has the focus THEN the arrow keys go through the slices and Enter switches the tooltip', () => {
    renderChart([5, 3, 2])
    const press = (key: string, modifiers = {}) => fireEvent.keyDown(chart(), { key, ...modifiers })
    fireEvent.focus(chart())
    expect(tooltip()).toHaveTextContent('Wert 0 : 5')
    press('ArrowLeft')
    expect(tooltip()).toHaveTextContent('Wert 0 : 5')
    press('ArrowRight')
    press('ArrowRight')
    press('ArrowRight')
    expect(tooltip()).toHaveTextContent('Wert 2 : 2')
    press('Enter')
    expect(tooltip()).toBeEmptyDOMElement()
    press('Enter')
    expect(tooltip()).toHaveTextContent('Wert 2 : 2')
    expect(press('ArrowLeft', { altKey: true })).toBe(true) // the browser shortcut is not consumed
    expect(tooltip()).toHaveTextContent('Wert 2 : 2')
    fireEvent.blur(chart())
    expect(tooltip()).toBeEmptyDOMElement()
  })

  it('WHEN a pressed slice takes the focus THEN its own tooltip stays', () => {
    renderChart([5, 3, 2])
    fireEvent.mouseEnter(slices()[2])
    act(() => (slices()[2] as unknown as SVGElement).focus())
    expect(slices()[2]).toHaveFocus()
    expect(tooltip()).toHaveTextContent('Wert 2 : 2')
  })

  it('WHEN there is no room after the slice THEN the tooltip opens before it, inside the chart', () => {
    const size = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this === tooltip() ? new DOMRect(0, 0, 100, 70) : new DOMRect(0, 0, 200, 200)
    })
    renderChart([1, 1, 1, 1])
    fireEvent.mouseEnter(slices()[1]) // upper left: room on the right and below
    expect(tooltip().style.transform).toMatch(/^translate\(79\.9\d*px, 79\.9\d*px\)$/)
    fireEvent.mouseEnter(slices()[3]) // lower right: neither fits after the point
    expect(tooltip().style.transform).toMatch(/^translate\(20\.0\d*px, 50\.0\d*px\)$/)
    size.mockRestore()
  })
})
