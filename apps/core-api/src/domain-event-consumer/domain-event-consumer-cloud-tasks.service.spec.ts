import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import { InternalServerErrorException } from '@nestjs/common';
import { CloudTasksClient } from '@google-cloud/tasks';
import { DomainEventConsumerCloudTasksService } from './domain-event-consumer-cloud-tasks.service.js';
import { signDomainEventConsumerTaskPayload } from './domain-event-consumer-task.payload.js';

const QUEUE_ENV = {
  CLOUD_TASKS_NOTIFICATION_QUEUE: 'notification-queue',
  CLOUD_TASKS_LOCATION: 'europe-west3',
  CLOUD_TASKS_NOTIFICATION_TARGET_BASE_URL: 'https://worker.example/api',
  CLOUD_TASKS_WORKER_SECRET: 'worker-secret-test',
  CLOUD_TASKS_INVOKER_SA: 'invoker@example.iam.gserviceaccount.com',
  CLOUD_TASKS_ENABLED: 'true',
};
const CONSUMER_KEY = 'workshop_estimate.decided.v1:internal_notice';

describe('DomainEventConsumerCloudTasksService', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of [
      ...Object.keys(QUEUE_ENV),
      'GOOGLE_CLOUD_PROJECT',
      'GCP_CREDENTIALS',
      'NODE_ENV',
    ]) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    Object.assign(process.env, QUEUE_ENV);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  function createService() {
    const createTask = vi.spyOn(
      CloudTasksClient.prototype,
      'createTask',
    ) as unknown as Mock;
    createTask.mockResolvedValue([{ name: 'task' }]);
    const getProjectId = vi.spyOn(
      CloudTasksClient.prototype,
      'getProjectId',
    ) as unknown as Mock;
    getProjectId.mockResolvedValue('auto-core-platform-test');
    return {
      service: new DomainEventConsumerCloudTasksService(),
      client: { createTask, getProjectId },
    };
  }

  it('is enabled with the full notification queue configuration', () => {
    expect(createService().service.isEnabled()).toBe(true);
  });

  it.each([
    ['CLOUD_TASKS_NOTIFICATION_QUEUE', undefined],
    ['CLOUD_TASKS_ENABLED', 'false'],
  ])('is disabled when %s is %s', (key, value) => {
    const { service } = createService();
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    expect(service.isEnabled()).toBe(false);
  });

  it('uses the full client project id without GOOGLE_CLOUD_PROJECT and caches it', async () => {
    const { service, client } = createService();

    await service.enqueueWakeUp({
      tenantId: 'tenant-1',
      consumerKey: CONSUMER_KEY,
    });
    await service.enqueueWakeUp({
      tenantId: 'tenant-1',
      consumerKey: CONSUMER_KEY,
    });

    expect(client.createTask).toHaveBeenCalledTimes(2);
    for (const call of client.createTask.mock.calls) {
      expect((call[0] as { parent: string }).parent).toBe(
        'projects/auto-core-platform-test/locations/europe-west3/queues/notification-queue',
      );
    }
    expect(client.getProjectId).toHaveBeenCalledTimes(1);
  });

  it('prefers GOOGLE_CLOUD_PROJECT over the client lookup', async () => {
    process.env.GOOGLE_CLOUD_PROJECT = 'env-project';
    const { service, client } = createService();

    await service.enqueueWakeUp({
      tenantId: 'tenant-1',
      consumerKey: CONSUMER_KEY,
    });

    expect(client.getProjectId).not.toHaveBeenCalled();
    expect(
      (client.createTask.mock.calls[0][0] as { parent: string }).parent,
    ).toContain('projects/env-project/');
  });

  it('creates a signed wake-up with worker url and tenant header', async () => {
    const { service, client } = createService();
    const calledAt = Math.floor(Date.now() / 1000);

    await service.enqueueWakeUp({
      tenantId: 'tenant-1',
      consumerKey: CONSUMER_KEY,
      delaySeconds: 30,
    });

    const { task } = client.createTask.mock.calls[0][0] as {
      task: {
        httpRequest: {
          url: string;
          headers: Record<string, string>;
          body: Buffer;
        };
      };
    };
    expect(task.httpRequest.url).toBe(
      'https://worker.example/api/domain-event-consumers/workshop_estimate.decided.v1%3Ainternal_notice/worker',
    );
    expect(task.httpRequest.headers).toMatchObject({
      'x-tenant-id': 'tenant-1',
    });
    const body = JSON.parse(task.httpRequest.body.toString()) as {
      iat: number;
    };
    // The window starts at the planned start, 30 s after the call.
    expect(body.iat).toBeGreaterThanOrEqual(calledAt + 30);
    expect(body).toEqual(
      signDomainEventConsumerTaskPayload(
        { tenantId: 'tenant-1', consumerKey: CONSUMER_KEY },
        'worker-secret-test',
        body.iat * 1000,
      ),
    );
  });

  it('refuses to enqueue while the queue is disabled', async () => {
    const { service, client } = createService();
    process.env.CLOUD_TASKS_ENABLED = 'false';

    await expect(
      service.enqueueWakeUp({
        tenantId: 'tenant-1',
        consumerKey: CONSUMER_KEY,
      }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(client.createTask).not.toHaveBeenCalled();
  });
});
