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
