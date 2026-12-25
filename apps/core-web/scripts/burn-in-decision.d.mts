export type BurnInTest = {
  project: string
  file: string
  title: string
  planned: number
  runs: number
  failures: number
  error: string | null
  unmocked?: Record<string, number>
}
export type BurnInTestName = Pick<BurnInTest, 'project' | 'file' | 'title'>
export type BurnInBase = { listed: BurnInTestName[]; tests: BurnInTest[] }
export type BurnInDecision = {
  wouldBlock: boolean
  limit: number
  problem?: string
  tests: (BurnInTestName & {
    failures: number
    runs: number
    error: string | null
    verdict: 'new' | 'introduced' | 'inherited' | 'unknown' | 'rare' | 'unfinished'
    base: { failures: number; runs: number } | null
  })[]
}
export declare const BLOCK_LIMIT: number
export declare const FULL_RUNS: number
export declare function testKey(test: BurnInTestName): string
export declare function findCandidates(tests: readonly BurnInTest[], limit?: number): BurnInTest[]
export declare function decideBurnIn(input: { tests: readonly BurnInTest[]; base?: BurnInBase | null; limit?: number }): BurnInDecision
export declare function toDecisionSummary(decision: BurnInDecision): string
export declare function readLimit(env: Record<string, string | undefined>): number | undefined
export declare function cell(text: string): string
