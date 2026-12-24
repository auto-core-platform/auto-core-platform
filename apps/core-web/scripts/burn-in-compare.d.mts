import type { BurnInTestName } from './burn-in-decision.mjs'

export declare function toBaseTestList(
  listed: readonly (BurnInTestName & { titlePath: string[] })[],
  candidates: readonly BurnInTestName[],
): string[]
