export declare function collectFileDurations(reports: readonly unknown[]): Record<string, number>
export declare function buildShardWeights(
  specs: readonly string[],
  secondsByFile: Record<string, number>,
  previousWeights?: Record<string, number>,
): Record<string, number>
export declare function expandReportPaths(paths: readonly string[]): string[]
