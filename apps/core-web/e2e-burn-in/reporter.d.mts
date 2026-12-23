export default class BurnInReporter {
  constructor(options: { outputFile: string })
  onBegin(config: unknown, suite: { allTests(): unknown[] }): void
  onError(error: { message?: string; value?: string }): void
  onEnd(): void
}
