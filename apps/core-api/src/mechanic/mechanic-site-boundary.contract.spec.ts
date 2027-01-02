import { describe, expect, it } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { MechanicController } from './mechanic.controller.js';
import { MechanicExecutionService } from './mechanic-execution.service.js';
import { MechanicFindingService } from './mechanic-finding.service.js';
import { MechanicMediaService } from './mechanic-media.service.js';
import { MechanicPartHandoverService } from './mechanic-part-handover.service.js';
import { MechanicPartSuggestionService } from './mechanic-part-suggestion.service.js';
import { MechanicCheckInService } from './mechanic-check-in.service.js';
import { MechanicVehicleFileService } from './mechanic-vehicle-file.service.js';
import { MechanicSiteAccessService } from './mechanic-site-access.service.js';
import { MechanicVoiceNoteService } from './mechanic-voice-note.service.js';
import { InMemoryRateLimitStore } from './rate-limit/in-memory-rate-limit.store.js';

/**
 * AUT-2705 / ADR-0022 contract: every handler of the mechanic controller goes through the one site guard
 * (`assertTaskAccessible`). The handlers are collected from the controller metadata, so a new endpoint without an
 * entry in `CALLS` fails this spec, and each handler is run against both cases of the rule:
 *  - the order's site has no active membership (or the task is not assigned) -> 404, never 403;
 *  - the order's site is a member site that is not the session's active site -> the guard lets the call through.
 */

const TASK_ID = '11111111-1111-4111-8111-111111111111';
const LINE_ID = '22222222-2222-4222-8222-222222222222';
const MECHANIC_ID = 'mechanic-1';
const ACTIVE_SITE = 'site-active';
const MEMBER_SITE = 'site-member';
const FOREIGN_SITE = 'site-foreign';

type Scenario = { orderSite: string; assignedTo?: string | null };

/** Any property or call yields another fake, so code behind the guard cannot crash on a missing mock. */
function deepFake(): any {
  const fn = () => deepFake();
  return new Proxy(fn, {
    get: (_target, key) => (key === 'then' ? undefined : deepFake()),
    apply: () => Promise.resolve(deepFake()),
  });
}

function buildController(scenario: Scenario) {
  const task = {
    id: TASK_ID,
    status: 'IN_PROGRESS',
    title: 'Task',
    mechanic_id: scenario.assignedTo ?? MECHANIC_ID,
    bay_id: null,
    mechanic_notes: 'notes',
    workshop_order_id: 'order-1',
    workshop_order: {
      id: 'order-1',
      site_id: scenario.orderSite,
      status: 'IN_PROGRESS',
      purpose: null,
      mechanic_id: null,
      bay_id: null,
      tasks: [],
      vehicle: {
        id: 'v1',
        make: 'VW',
        model: 'Golf',
        year: 2018,
        vin: 'VIN',
        plate: 'W-1',
      },
      stagingLocation: null,
      bay: null,
      odometer: 1,
      reported_issue: null,
    },
    line_items: [],
  };
  const queueWheres: unknown[] = [];
  const models = new Map<string, unknown>();
  const model = (name: string) => {
    if (!models.has(name)) {
      models.set(
        name,
        new Proxy(
          {},
          {
            get: (_t, method) => {
              if (name === 'workshopTask' && method === 'findFirst') {
                return () => Promise.resolve(task);
              }
              if (name === 'workshopTask' && method === 'findMany') {
                return (args: unknown) => {
                  queueWheres.push(args);
                  return Promise.resolve([]);
                };
              }
              if (name === 'vehicle' && method === 'findFirst') {
                return () => Promise.resolve(task.workshop_order.vehicle);
              }
              if (name === 'siteMembership' && method === 'findMany') {
                return () => Promise.resolve([{ site_id: MEMBER_SITE }]);
              }
              return method === 'findMany'
                ? () => Promise.resolve([])
                : () => Promise.resolve(null);
            },
          },
        ),
      );
    }
    return models.get(name);
  };
  const prisma: any = new Proxy(
    {},
    {
      get: (_t, key) => {
        if (key === '$transaction') {
          return (fn: (tx: unknown) => unknown) => fn(prisma);
        }
        return typeof key === 'string' && !key.startsWith('$')
          ? model(key)
          : deepFake();
      },
    },
  );
  const tenantContext: any = {
    getTenantId: () => Promise.resolve('tenant-1'),
    getAuthenticatedUser: () => ({
      userId: 'firebase-1',
      tenantId: 'tenant-1',
      email: 'tech@example.test',
      role: 'TECH',
      activeSiteId: ACTIVE_SITE,
    }),
  };
  const siteAccess = new MechanicSiteAccessService(prisma, tenantContext);
  const execution = new MechanicExecutionService(
    prisma,
    tenantContext,
    deepFake(),
    deepFake(),
    deepFake(),
    { getSiteId: () => Promise.resolve(ACTIVE_SITE) } as never,
    deepFake(),
    deepFake(),
    deepFake(),
    siteAccess,
  );
  const controller = new MechanicController(
    { resolveMechanic: () => Promise.resolve(MECHANIC_ID) } as never,
    execution,
    new MechanicMediaService(prisma, tenantContext, deepFake(), siteAccess),
    new MechanicVoiceNoteService(
      prisma,
      tenantContext,
      deepFake(),
      new InMemoryRateLimitStore(),
      siteAccess,
    ),
    {
      getTaskChecklistForMechanic: () =>
        Promise.resolve({ id: 'inspection-1' }),
      updateTaskChecklistForMechanic: () =>
        Promise.resolve({ id: 'inspection-1' }),
      addTaskChecklistForMechanic: () =>
        Promise.resolve({ id: 'inspection-1' }),
    } as never,
    new MechanicFindingService(
      prisma,
      tenantContext,
      siteAccess,
      deepFake(),
      deepFake(),
    ),
    new MechanicPartHandoverService(
      prisma,
      tenantContext,
      siteAccess,
      deepFake(),
    ),
    new MechanicPartSuggestionService(prisma, tenantContext, siteAccess),
    new MechanicVehicleFileService(prisma, tenantContext, siteAccess),
    new MechanicCheckInService(prisma, tenantContext, siteAccess, deepFake()),
  );
  return { controller, queueWheres };
}

const audio = {
  buffer: Buffer.alloc(4000),
  mimetype: 'audio/webm',
} as Express.Multer.File;

/** One call per controller handler that takes a `:taskId`. */
const CALLS: Record<string, (c: MechanicController) => Promise<unknown>> = {
  getTaskDetail: (c) => c.getTaskDetail(TASK_ID),
  getTaskVehicleFile: (c) => c.getTaskVehicleFile(TASK_ID),
  getTaskCheckIn: (c) => c.getTaskCheckIn(TASK_ID),
  getTaskChecklist: (c) => c.getTaskChecklist(TASK_ID),
  updateTaskChecklist: (c) => c.updateTaskChecklist(TASK_ID, {} as never),
  addTaskChecklist: (c) => c.addTaskChecklist(TASK_ID),
  startTask: (c) => c.startTask(TASK_ID, undefined),
  switchTask: (c) =>
    c.switchTask(TASK_ID, { previousPauseReason: 'BREAK' } as never),
  pauseTask: (c) => c.pauseTask(TASK_ID, { pauseReason: 'BREAK' } as never),
  completeTask: (c) => c.completeTask(TASK_ID),
  undoTaskAction: (c) => c.undoTaskAction(TASK_ID, { action: 'START' }),
  saveDiagnostics: (c) => c.saveDiagnostics(TASK_ID, {}),
  submitFinding: (c) => c.submitFinding(TASK_ID, {}),
  suggestParts: (c) => c.suggestParts(TASK_ID, 'brake pad'),
  requestPart: (c) => c.requestPart(TASK_ID, { description: 'Pad', qty: 1 }),
  receivePart: (c) => c.receivePart(TASK_ID, LINE_ID),
  receiveAllParts: (c) => c.receiveAllParts(TASK_ID),
  cancelPartRequest: (c) => c.cancelPartRequest(TASK_ID, LINE_ID),
  createMediaUploadPolicy: (c) =>
    c.createMediaUploadPolicy(TASK_ID, {
      mimeType: 'image/jpeg',
      sizeBytes: 10,
    } as never),
  saveMediaMetadata: (c) => c.saveMediaMetadata(TASK_ID, {} as never),
  uploadVoiceNote: (c) => c.uploadVoiceNote(TASK_ID, audio),
  listTaskMedia: (c) => c.listTaskMedia(TASK_ID),
  removeTaskMedia: (c) => c.removeTaskMedia(TASK_ID, LINE_ID),
};

function controllerHandlers(): { name: string; paths: string }[] {
  const proto = MechanicController.prototype as unknown as Record<
    string,
    unknown
  >;
  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor')
    .filter(
      (name) =>
        Reflect.getMetadata(METHOD_METADATA, proto[name] as object) !==
        undefined,
    )
    .map((name) => ({
      name,
      paths: String(Reflect.getMetadata(PATH_METADATA, proto[name] as object)),
    }));
}

const GUARD_MESSAGE = `Task ${TASK_ID} not found.`;

async function outcome(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
    return null;
  } catch (error) {
    return error;
  }
}

describe('mechanic endpoints site boundary (AUT-2705)', () => {
  const handlers = controllerHandlers();

  it('collects the real mechanic handlers', () => {
    expect(handlers.length).toBeGreaterThan(15);
  });

  it('has a contract call for every task handler, so a new endpoint cannot slip through', () => {
    const taskHandlers = handlers
      .filter((handler) => handler.paths.startsWith('tasks/:taskId'))
      .map((handler) => handler.name)
      .sort();
    expect(Object.keys(CALLS).sort()).toEqual(taskHandlers);
    const others = handlers
      .filter((handler) => !handler.paths.startsWith('tasks/:taskId'))
      .map((handler) => handler.name);
    expect(others).toEqual(['getQueue']);
  });

  describe.each(Object.keys(CALLS))('%s', (name) => {
    it.each([
      ['a site without an active membership', { orderSite: FOREIGN_SITE }],
      [
        'a member site, but the task is assigned to another mechanic',
        { orderSite: MEMBER_SITE, assignedTo: 'someone-else' },
      ],
    ] as [string, Scenario][])(
      'answers 404 for %s',
      async (_label, scenario) => {
        const { controller } = buildController(scenario);
        const error = await outcome(() => CALLS[name](controller));
        expect(error).toBeInstanceOf(NotFoundException);
        expect((error as NotFoundException).message).toBe(GUARD_MESSAGE);
      },
    );

    it('lets the call through the guard at a member site that is not the active site', async () => {
      const { controller } = buildController({ orderSite: MEMBER_SITE });
      const error = await outcome(() => CALLS[name](controller));
      // Never the guard's 404 (the order's site is a member site); the checklist handlers are asserted to answer 200 below.
      expect(
        error instanceof NotFoundException && error.message === GUARD_MESSAGE,
      ).toBe(false);
    });
  });

  it.each(['getTaskChecklist', 'updateTaskChecklist'])(
    '%s answers 200 at a member site that is not the active site (AUT-2705)',
    async (name) => {
      const { controller } = buildController({ orderSite: MEMBER_SITE });
      await expect(CALLS[name](controller)).resolves.toEqual({
        id: 'inspection-1',
      });
    },
  );

  it('limits the queue to the sites with an active membership', async () => {
    const { controller, queueWheres } = buildController({
      orderSite: MEMBER_SITE,
    });
    await controller.getQueue();
    // The queue and the done-today list (AUT-3205) both read tasks.
    expect(queueWheres).toHaveLength(2);
    for (const args of queueWheres) {
      expect(args).toMatchObject({
        where: {
          workshop_order: { site_id: { in: [MEMBER_SITE] } },
        },
      });
    }
  });
});
