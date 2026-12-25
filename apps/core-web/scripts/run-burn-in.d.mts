export declare const BUDGET_SECONDS: number
export declare function planBurnIn(
  changedSpecs: readonly string[],
  weights: Record<string, number>,
  budget?: number,
): { selected: string[]; leftOut: string[] }
export declare function planParts(specs: readonly string[], weights: Record<string, number>): { runs: number; shard: string }[]
export declare function readPart(dir: string, number: number): BurnInResults | null
export declare function unknownSpecs(value: string | undefined, knownSpecs: readonly string[]): string[]
type BurnInResults = {
  errors: string[]
  tests: { project: string; file: string; title: string; planned: number; runs: number; failures: number; error: string | null; unmocked?: Record<string, number> }[]
}
export declare function mergeResults(parts: readonly (BurnInResults | null)[]): BurnInResults
export declare function toBurnInSummary(results: BurnInResults, plan: { selected: readonly string[]; leftOut: readonly string[] }): string
