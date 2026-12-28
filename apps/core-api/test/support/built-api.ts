import { execFileSync, spawn, type ChildProcess } from 'node:child_process';

/**
 * Builds the API and serves it on `port` for benchmarks that measure over HTTP: Jest's VM context slows Prisma row
 * decoding many times over.
 */
export async function startBuiltApi(port: number): Promise<ChildProcess> {
  execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });
  const server = spawn(process.execPath, ['dist/main.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      NOTIFICATION_EMAIL_MODE: 'fake',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && server.exitCode === null) {
    const health = await fetch(`http://127.0.0.1:${port}/api/health`).catch(
      () => null,
    );
    if (health?.ok) return server;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  server.kill();
  throw new Error('The built API did not start');
}
