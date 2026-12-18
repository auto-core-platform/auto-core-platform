import { CloudTasksService } from '../common/services/cloud-tasks.service.js';
import { verifySignatureDispatchTask } from './signature-dispatch-task.js';
import { SignatureDispatchTaskService } from './signature-dispatch-task.service.js';
import { REQUEST_ID, TENANT_ID } from './signature.spec.support.js';

const SECRET = 'worker-secret';

describe('SignatureDispatchTaskService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.CLOUD_TASKS_WORKER_SECRET = SECRET;
    process.env.CLOUD_TASKS_LOCATION = 'europe-west3';
    process.env.CLOUD_TASKS_QUEUE = 'pdf-queue';
    process.env.CLOUD_TASKS_ENABLED = 'true';
    process.env.CLOUD_TASKS_INVOKER_SA = 'invoker@example.iam.gserviceaccount.com';
    process.env.GOOGLE_CLOUD_PROJECT = 'test-project';
    process.env.CLOUD_TASKS_TARGET_BASE_URL = 'https://core-api.example.test';
  });
  afterEach(() => {
    process.env = { ...originalEnv };
  });

  function create() {
    const cloudTasks = new CloudTasksService();
    const createTask = jest
      .fn()
      .mockResolvedValue([{ name: 'projects/p/locations/l/queues/q/tasks/t1' }]);
    (cloudTasks as unknown as { client: unknown }).client = {
      createTask,
      queuePath: jest.fn().mockReturnValue('projects/p/locations/l/queues/q'),
    };
    return { service: new SignatureDispatchTaskService(cloudTasks), createTask };
  }

  it('queues a worker call with a signed payload for exactly this request and tenant', async () => {
    const { service, createTask } = create();

    await expect(
      service.enqueue({
        signatureRequestId: REQUEST_ID,
        tenantId: TENANT_ID,
        delaySeconds: 60,
      }),
    ).resolves.toBe(true);

    const { task } = createTask.mock.calls[0][0] as {
      task: {
        scheduleTime?: unknown;
        httpRequest: {
          url: string;
          headers: Record<string, string>;
          body: Buffer;
        };
      };
    };
    expect(task.httpRequest.url).toBe(
      `https://core-api.example.test/signature/requests/${REQUEST_ID}/dispatch/worker`,
    );
    expect(task.httpRequest.headers['x-tenant-id']).toBe(TENANT_ID);
    expect(task.httpRequest.headers['x-cloud-tasks-secret']).toBe(SECRET);
    expect(task.scheduleTime).toBeDefined();
    const body: unknown = JSON.parse(task.httpRequest.body.toString('utf8'));
    expect(verifySignatureDispatchTask(body, SECRET)).toEqual({
      signatureRequestId: REQUEST_ID,
      tenantId: TENANT_ID,
    });
  });

  it('queues nothing when Cloud Tasks or the target is not configured', async () => {
    const { service, createTask } = create();
    delete process.env.CLOUD_TASKS_TARGET_BASE_URL;
    await expect(
      service.enqueue({ signatureRequestId: REQUEST_ID, tenantId: TENANT_ID }),
    ).resolves.toBe(false);
    process.env.CLOUD_TASKS_TARGET_BASE_URL = 'https://core-api.example.test';
    process.env.CLOUD_TASKS_ENABLED = 'false';
    await expect(
      service.enqueue({ signatureRequestId: REQUEST_ID, tenantId: TENANT_ID }),
    ).resolves.toBe(false);
    expect(createTask).not.toHaveBeenCalled();
  });
});
