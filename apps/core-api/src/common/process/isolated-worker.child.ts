const MEMORY_REPORT_MS = 100;

/** `code` names the reason for the caller; the default says nothing about the input. */
type WorkerFailure = { code?: string; message: string };

/**
 * The child side of `runIsolatedWorker`: answers the one request with a result or an error and
 * reports its memory use until then. Only for files that run as their own process.
 */
export function serveIsolatedWorker<Request>(
  work: (request: Request) => Promise<object>,
  describeError: (error: unknown) => WorkerFailure = () => ({
    message: 'The worker could not process its input.',
  }),
): void {
  const memoryReporter = setInterval(() => {
    const { rss, heapUsed, external } = process.memoryUsage();
    process.send?.({ type: 'memory', rss, heapUsed, external });
  }, MEMORY_REPORT_MS);
  const fail = (error: unknown): void => {
    process.send?.({ type: 'error', ...describeError(error) });
  };

  process.once('message', (request: Request) => {
    void work(request)
      .then((result) => process.send?.({ type: 'result', ...result }))
      .catch(fail)
      .finally(() => {
        clearInterval(memoryReporter);
        process.disconnect?.();
      });
  });
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);
}
