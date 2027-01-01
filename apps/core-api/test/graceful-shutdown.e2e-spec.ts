import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const arrived = deferred();
const gate = deferred();

@Controller()
class SlowController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly systemPrisma: SystemPrismaService,
  ) {}

  /** Uses each database connection only after the shutdown has started. */
  @Get('slow')
  async slow(): Promise<{ finished: boolean }> {
    arrived.resolve();
    await gate.promise;
    await this.prisma.$queryRaw`SELECT 1`;
    await this.systemPrisma.tenant.findFirst({ select: { id: true } });
    await this.systemPrisma.withCronJobLock('shutdown-request', async () => {
      await this.prisma.$queryRaw`SELECT 1`;
    });
    return { finished: true };
  }
}

describe('Shutdown order (AUT-4950)', () => {
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      controllers: [SlowController],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
    url = `http://127.0.0.1:${port}/slow`;
  });

  it('keeps the database open for the requests and cron jobs in progress', async () => {
    const prisma = app.get(PrismaService);
    const request = fetch(url);
    await arrived.promise;
    const jobStarted = deferred();
    const job = app
      .get(SystemPrismaService)
      .withCronJobLock('shutdown-job', async () => {
        jobStarted.resolve();
        await gate.promise;
        // Still working after the request is answered and the server is closed.
        await new Promise((resolve) => setTimeout(resolve, 300));
        await prisma.$queryRaw`SELECT 1`;
      });
    await jobStarted.promise;

    const closed = app.close();
    // Long enough for every hook that runs before the HTTP server closes.
    await new Promise((resolve) => setTimeout(resolve, 200));
    gate.resolve();

    const response = await request;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ finished: true });
    expect(await job).toBe(true);
    await closed;
    await expect(prisma.$queryRaw`SELECT 1`).rejects.toThrow();
  });
});
