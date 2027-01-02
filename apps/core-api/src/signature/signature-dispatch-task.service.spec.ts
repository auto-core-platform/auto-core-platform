import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudTasksService } from '../common/services/cloud-tasks.service.js';
import { SignatureDispatchTaskService } from './signature-dispatch-task.service.js';
import { REQUEST_ID, TENANT_ID } from './signature.spec.support.js';

const TARGET = 'https://core-api.example.test';

describe('SignatureDispatchTaskService', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  function create(cloudTasksEnabled: boolean) {
    const cloudTasks = {
      isEnabled: vi.fn().mockReturnValue(cloudTasksEnabled),
      enqueueSignatureDispatch: vi.fn().mockResolvedValue({ taskId: 't1' }),
    };
    const service = new SignatureDispatchTaskService(
      cloudTasks as unknown as CloudTasksService,
    );
    return { service, cloudTasks };
  }

  it('hands exactly this request and tenant to the shared queue with the configured target', async () => {
    process.env.CLOUD_TASKS_TARGET_BASE_URL = TARGET;
    const { service, cloudTasks } = create(true);

    expect(service.isEnabled()).toBe(true);
    await expect(
      service.enqueue({
        signatureRequestId: REQUEST_ID,
        tenantId: TENANT_ID,
        delaySeconds: 60,
      }),
    ).resolves.toBe(true);
    expect(cloudTasks.enqueueSignatureDispatch).toHaveBeenCalledWith({
      signatureRequestId: REQUEST_ID,
      tenantId: TENANT_ID,
      delaySeconds: 60,
      targetBaseUrl: TARGET,
    });
  });

  it.each([
    ['the target is not configured', true, undefined],
    ['Cloud Tasks is disabled', false, TARGET],
  ])('queues nothing when %s', async (_name, enabled, target) => {
    if (target) process.env.CLOUD_TASKS_TARGET_BASE_URL = target;
    else delete process.env.CLOUD_TASKS_TARGET_BASE_URL;
    const { service, cloudTasks } = create(enabled);

    expect(service.isEnabled()).toBe(false);
    await expect(
      service.enqueue({ signatureRequestId: REQUEST_ID, tenantId: TENANT_ID }),
    ).resolves.toBe(false);
    expect(cloudTasks.enqueueSignatureDispatch).not.toHaveBeenCalled();
  });
});
