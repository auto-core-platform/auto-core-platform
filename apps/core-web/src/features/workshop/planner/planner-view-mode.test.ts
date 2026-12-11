// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  PLANNER_VIEW_MODE_STORAGE_KEY,
  persistPlannerRowMode,
  isPlannerViewModeParam,
  persistPlannerViewMode,
  readPlannerRowMode,
  readPlannerViewMode,
  resolvePlannerViewMode,
} from './planner-view-mode'

describe('planner-view-mode', () => {
  afterEach(() => {
    window.localStorage.clear()
  })

  it('defaults to day when storage is empty', () => {
    expect(readPlannerViewMode()).toBe('day')
  })

  it('reads week from localStorage', () => {
    window.localStorage.setItem(PLANNER_VIEW_MODE_STORAGE_KEY, 'week')
    expect(readPlannerViewMode()).toBe('week')
  })

  it('ignores invalid stored values', () => {
    window.localStorage.setItem(PLANNER_VIEW_MODE_STORAGE_KEY, 'month')
    expect(readPlannerViewMode()).toBe('day')
  })

  it('persists day and week modes', () => {
    persistPlannerViewMode('week')
    expect(window.localStorage.getItem(PLANNER_VIEW_MODE_STORAGE_KEY)).toBe('week')
    persistPlannerViewMode('day')
    expect(window.localStorage.getItem(PLANNER_VIEW_MODE_STORAGE_KEY)).toBe('day')
  })

  it('uses the URL view over the remembered one', () => {
    expect(resolvePlannerViewMode('week', false, 'day')).toBe('week')
    expect(resolvePlannerViewMode('day', true, 'week')).toBe('day')
  })

  it('shows one day for a date and bay link without a view', () => {
    expect(resolvePlannerViewMode(null, true, 'week')).toBe('day')
  })

  it('falls back to the remembered mode for a missing or invalid view', () => {
    expect(resolvePlannerViewMode(null, false, 'week')).toBe('week')
    expect(resolvePlannerViewMode('month', false, 'day')).toBe('day')
  })

  it('accepts only day and week as view params', () => {
    expect(isPlannerViewModeParam('week')).toBe(true)
    expect(isPlannerViewModeParam('x')).toBe(false)
    expect(isPlannerViewModeParam(null)).toBe(false)
  })
})

describe('planner row mode', () => {
  afterEach(() => {
    window.localStorage.clear()
  })

  it('defaults to bay rows and remembers the mechanic choice', () => {
    expect(readPlannerRowMode()).toBe('bay')
    persistPlannerRowMode('mechanic')
    expect(readPlannerRowMode()).toBe('mechanic')
  })
})
