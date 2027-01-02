import { ImportJobStatus } from '@prisma/client';
import { describe, expect, it, vi, type Mock } from 'vitest';
import {
  enqueueImportWorkerContinuation,
  handoffImportWorkerAfterBatch,
  requeueImportWorkerAfterLeaseSkip,
} from './import-worker.flow.js';
import { importWorkerTaskIdForParams } from './import-worker-enqueue.js';
import type { ImportWorkerTaskIdentity } from './import-worker-task-identity.js';

type EnqueueImportWorkerArgs = {
  taskIdentity: ImportWorkerTaskIdentity;
  delaySeconds?: number;
};

describe('import worker task identity dedup', () => {
  const leaseUntil = new Date(Date.now() + 30_000).toISOString();
  const job = {
    id: 'job-1',
    tenant_id: 'tenant-1',
    status: ImportJobStatus.APPLYING,
    worker_claim_seq: 4,
    worker_recovery_seq: 0,
    options_json: {
      worker: {
        phase: 'apply',
        lease_token: 'lease',
        lease_until: leaseUntil,
        processed_rows: 10,
        last_committed_apply_seq: 10,
        started_at: new Date().toISOString(),
      },
    },
  };

  function buildDeps(
    enqueueImportWorker: Mock<
      (args: EnqueueImportWorkerArgs) => Promise<void>
    >,
  ) {
    return {
      jobStore: {
        findJob: vi.fn(async () => job),
        releaseWorkerLeaseForHandoff: vi.fn(async () => true),
        touchWorkerHandoff: vi.fn(async () => ({ count: 1 })),
      },
      cloudTasks: {
        isEnabled: () => true,
        enqueueImportWorker: enqueueImportWorker as never,
      },
      targetBaseUrl: 'http://127.0.0.1:3000/api/',
      nodeEnv: 'test',
      runInline: vi.fn(),
    };
  }

  it('uses one task name for duplicate lease-skips and the holder handoff', async () => {
    const enqueueImportWorker = vi.fn(
      async (_args: EnqueueImportWorkerArgs) => undefined,
    );
    const deps = buildDeps(enqueueImportWorker);

    await requeueImportWorkerAfterLeaseSkip(deps as never, {
      tenantId: 'tenant-1',
      jobId: 'job-1',
      phase: 'apply',
    });
    await requeueImportWorkerAfterLeaseSkip(deps as never, {
      tenantId: 'tenant-1',
      jobId: 'job-1',
      phase: 'apply',
    });
    await handoffImportWorkerAfterBatch(deps as never, {
      tenantId: 'tenant-1',
      jobId: 'job-1',
      phase: 'apply',
      leaseToken: 'lease',
      nextChunkSeq: 10,
    });

    expect(enqueueImportWorker).toHaveBeenCalledTimes(3);
    const names = enqueueImportWorker.mock.calls.map((call) => {
      const identity = call[0]?.taskIdentity;
      return importWorkerTaskIdForParams({
        tenantId: 'tenant-1',
        jobId: 'job-1',
        phase: 'apply',
        chunkSeq: identity?.chunkSeq ?? 0,
        claimSeq: identity?.claimSeq ?? 0,
        recoverySeq: identity?.recoverySeq ?? 0,
      });
    });
    expect(new Set(names).size).toBe(1);
  });

  it('uses a different task name after a retryable error handoff', async () => {
    const enqueueImportWorker = vi.fn(
      async (_args: EnqueueImportWorkerArgs) => undefined,
    );
    const deps = buildDeps(enqueueImportWorker);

    await requeueImportWorkerAfterLeaseSkip(deps as never, {
      tenantId: 'tenant-1',
      jobId: 'job-1',
      phase: 'apply',
    });
    const claimedJob = { ...job, worker_claim_seq: 5 };
    deps.jobStore.findJob = vi.fn(async () => claimedJob);
    await enqueueImportWorkerContinuation(deps as never, {
      tenantId: 'tenant-1',
      jobId: 'job-1',
      phase: 'apply',
      claimSeq: claimedJob.worker_claim_seq,
      recoverySeq: claimedJob.worker_recovery_seq,
      delaySeconds: 30,
    });

    const skipName = importWorkerTaskIdForParams({
      tenantId: 'tenant-1',
      jobId: 'job-1',
      phase: 'apply',
      chunkSeq: 10,
      claimSeq: 5,
      recoverySeq: 0,
    });
    const retryName = importWorkerTaskIdForParams({
      tenantId: 'tenant-1',
      jobId: 'job-1',
      phase: 'apply',
      chunkSeq: 10,
      claimSeq: 6,
      recoverySeq: 0,
    });
    expect(skipName).not.toBe(retryName);
  });
});
