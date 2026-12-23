import * as playwright from '@playwright/test'

/**
 * How many times slower than normal the page runs: 1, and 3 in the UI burn-in, whose stand-in for '@playwright/test' exports
 * the rate. For a test that measures the app's own computing time: `toBeLessThan(1_000 * CPU_SLOWDOWN)` keeps the limit
 * exact in normal runs. Not for waiting, there the burn-in config already doubles the limits.
 */
export const CPU_SLOWDOWN = 'CPU_SLOWDOWN' in playwright ? Number(playwright.CPU_SLOWDOWN) : 1
