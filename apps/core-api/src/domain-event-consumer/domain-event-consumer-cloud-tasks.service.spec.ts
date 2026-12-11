import { InternalServerErrorException } from '@nestjs/common';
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

type ClientMock = {
  createTask: jest.Mock;
  getProjectId: jest.Mock;
};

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
    jest.restoreAllMocks();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  function createService(): {
    service: DomainEventConsumerCloudTasksService;
    client: ClientMock;
  } {
    const service = new DomainEventConsumerCloudTasksService();
    const client = (service as unknown as { client: ClientMock }).client;
    jest.spyOn(client, 'createTask').mockResolvedValue([{ name: 'task' }]);
    jest
      .spyOn(client, 'getProjectId')
      .mockResolvedValue('auto-core-platform-test');
    return { service, client };
  }

  it('is enabled with the full notification queue configuration', () => {
    expect(createService().service.isEnabled()).toBe(true);
  });

  it('is disabled without the notification queue', () => {
    const { service } = createService();
    delete process.env.CLOUD_TASKS_NOTIFICATION_QUEUE;
    expect(service.isEnabled()).toBe(false);
  });

  it('honours an explicit CLOUD_TASKS_ENABLED=false', () => {
    const { service } = createService();
    process.env.CLOUD_TASKS_ENABLED = 'false';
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
    expect(
      task.httpRequest.url.endsWith(
        'domain-event-consumers/workshop_estimate.decided.v1%3Ainternal_notice/worker',
      ),
    ).toBe(true);
    expect(task.httpRequest.headers).toMatchObject({
      'x-tenant-id': 'tenant-1',
    });
    expect(JSON.parse(task.httpRequest.body.toString())).toEqual(
      signDomainEventConsumerTaskPayload(
        { tenantId: 'tenant-1', consumerKey: CONSUMER_KEY },
        'worker-secret-test',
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
