export type StartupBundleMetrics = {
  startupFiles: number
  startupAssetFiles: number
  startupRawBytes: number
  startupGzipBytes: number
  entryFile: string
  entryRawBytes: number
  entryGzipBytes: number
}

export declare function measureStartupBundle(distDir: string): StartupBundleMetrics
