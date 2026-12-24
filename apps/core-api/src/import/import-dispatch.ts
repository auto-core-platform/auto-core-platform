import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { ImportCloudTasksService } from './import-cloud-tasks.service.js';
import type { ImportWorkerPhase } from './import-job.worker-state.js';
import type { ImportWorkerTaskIdentity } from './import-worker-task-identity.js';

export type ImportDispatchMode = 'enqueue' | 'inline';

export function resolveImportDispatch(params: {
  cloudTasksEnabled: boolean;
  targetBaseUrl: string | undefined;
  nodeEnv: string | undefined;
}): ImportDispatchMode {
  const hasTargetBaseUrl = Boolean(params.targetBaseUrl?.trim());
  if (params.cloudTasksEnabled && hasTargetBaseUrl) {
    return 'enqueue';
  }
  if (params.nodeEnv === 'production') {
    throw new InternalServerErrorException(
      'Cloud Tasks is not enabled or not correctly configured for import workers',
    );
  }
  return 'inline';
}

const scheduledInlineWorkers = new Set<ReturnType<typeof setTimeout>>();
const runningInlineWorkers = new Set<Promise<void>>();
const logger = new Logger('ImportDispatch');

/** Nobody awaits a retry that runs from a timer, so its error ends here instead of as an unhandled rejection. */
async function runScheduledInlineWorker(
  runInline: () => Promise<void>,
): Promise<void> {
  try {
    await runInline();
  } catch (error) {
    logger.error(
      `import.inline_retry.failed cause=${error instanceof Error ? error.name : 'unknown'}`,
    );
  }
}

/** Drops inline retries still waiting on a timer. Tests call this before closing the database. */
export function clearScheduledInlineImportWorkers(): void {
  for (const timer of scheduledInlineWorkers) clearTimeout(timer);
  scheduledInlineWorkers.clear();
}

/** Drops scheduled inline retries and waits for running ones, so that none outlives the test file that caused it. */
export async function stopInlineImportWorkers(): Promise<void> {
  clearScheduledInlineImportWorkers();
  while (runningInlineWorkers.size > 0) {
    await Promise.all(runningInlineWorkers);
    clearScheduledInlineImportWorkers();
  }
}

/** Waits until inline retries (a serialization conflict schedules one) have run. For tests that read the result. */
export async function settleInlineImportWorkers(): Promise<void> {
  while (scheduledInlineWorkers.size > 0 || runningInlineWorkers.size > 0) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export async function enqueueOrRunImportWorker(params: {
  tenantId: string;
  jobId: string;
  phase: ImportWorkerPhase;
  cloudTasks: Pick<
    ImportCloudTasksService,
    'isEnabled' | 'enqueueImportWorker'
  >;
  targetBaseUrl: string | undefined;
  nodeEnv?: string;
  taskIdentity: ImportWorkerTaskIdentity;
  delaySeconds?: number;
  runInline: () => Promise<void>;
}): Promise<{ mode: ImportDispatchMode }> {
  const mode = resolveImportDispatch({
    cloudTasksEnabled: params.cloudTasks.isEnabled(),
    targetBaseUrl: params.targetBaseUrl,
    nodeEnv: params.nodeEnv,
  });
  if (mode === 'inline') {
    const delaySeconds = params.delaySeconds ?? 0;
    if (delaySeconds > 0) {
      const timer = setTimeout(() => {
        scheduledInlineWorkers.delete(timer);
        const run = runScheduledInlineWorker(params.runInline).finally(() =>
          runningInlineWorkers.delete(run),
        );
        runningInlineWorkers.add(run);
      }, delaySeconds * 1000);
      timer.unref?.();
      scheduledInlineWorkers.add(timer);
      return { mode };
    }
    await params.runInline();
    return { mode };
  }
  try {
    await params.cloudTasks.enqueueImportWorker({
      tenantId: params.tenantId,
      jobId: params.jobId,
      phase: params.phase,
      taskIdentity: params.taskIdentity,
      delaySeconds: params.delaySeconds,
    });
    return { mode };
  } catch (cause) {
    if (params.nodeEnv === 'production') {
      throw new InternalServerErrorException(
        'Failed to enqueue import background worker',
        { cause },
      );
    }
    throw cause;
  }
}
