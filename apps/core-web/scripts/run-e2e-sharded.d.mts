export declare const UI_SMOKE_PROJECTS: readonly string[]
export declare function discoverUiSmokeSpecs(webRoot?: string): string[]
export declare function loadShardWeights(weightsPath?: string): Record<string, number>
export declare function assignBalancedShards(
  files: readonly string[],
  shardCount: number,
  weights?: Record<string, number>,
  defaultWeight?: number,
): string[][]
export declare function toTestListEntries(files: readonly string[]): string[]
export declare function parseShardArgs(argv: readonly string[]): {
  index: number
  count: number
  extraArgs: string[]
}
export declare function parseChangedSpecs(value: string | undefined, knownSpecs: readonly string[]): string[]
export declare function selectPullRequestUnits(
  report: unknown,
  changedSpecs: readonly string[],
  fileWeights?: Record<string, number>,
  defaultWeight?: number,
): { units: string[]; weights: Record<string, number>; testCount: number }
export declare function planShard(options: {
  mode: string
  index: number
  count: number
  changedSpecs?: string
  webRoot?: string
  weights: Record<string, number>
  listTests: (webRoot: string) => unknown
}): { entries: string[]; estimatedSec: number; summary: string }
