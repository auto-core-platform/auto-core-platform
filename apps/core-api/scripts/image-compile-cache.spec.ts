import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readCacheLog, startEnv } from './image-compile-cache.mjs';

const read = (file: string) =>
  `[compile cache] reading cache from /cache/tag/1 for ESM file:///app/${file}.js...`;
const accepted = (file: string) =>
  `[compile cache] V8 code cache for ESM file:///app/${file}.js was accepted, keeping the in-memory entry`;
const compiled = (file: string) =>
  `[compile cache] V8 code cache for ESM file:///app/${file}.js was not initialized, initializing the in-memory entry`;

describe('image compile cache', () => {
  it('passes when the files are read from the cache', () => {
    const log = ['a', 'b'].flatMap((file) => [read(file), accepted(file)]);
    expect(readCacheLog(log.join('\n'))).toEqual({
      loaded: 2,
      accepted: 2,
      ok: true,
    });
  });

  it('fails when files are compiled, and when Node logs nothing about the cache', () => {
    const log = [read('a'), accepted('a'), read('b'), compiled('b')];
    expect(readCacheLog(log.join('\n')).ok).toBe(false);
    expect(readCacheLog('').ok).toBe(false);
  });

  it('starts the entry point without secrets of the build environment', () => {
    const env = startEnv({
      PATH: '/bin',
      NODE_COMPILE_CACHE: '/cache',
      ACP_WORKER_MODE: 'pdf',
      DATABASE_URL: 'postgresql://secret',
      NODE_OPTIONS: '--enable-source-maps',
    });
    expect(Object.keys(env).sort()).toEqual([
      'ACP_WORKER_MODE',
      'FRONTEND_URL',
      'NODE_COMPILE_CACHE',
      'NODE_ENV',
      'PATH',
    ]);
  });

  it.each(['worker', 'api'])(
    'fills the cache in the %s image as the runtime user and checks it with the start command',
    (target) => {
      const dockerfile = readFileSync(
        join(import.meta.dirname, '../Dockerfile'),
        'utf8',
      );
      const stage = dockerfile
        .split(/^FROM /m)
        .find((part) => part.split('\n')[0].endsWith(` AS ${target}`));
      const steps = [
        'ENV NODE_COMPILE_CACHE=',
        'setpriv --reuid=node --regid=node --init-groups node scripts/image-compile-cache.mjs fill',
        'chown -R root:root "$NODE_COMPILE_CACHE"',
        'USER node',
        'RUN node scripts/image-compile-cache.mjs check',
        // Other Node flags than in the script would select another, empty cache.
        'CMD ["node", "dist/main.js"]',
      ].map((step) => stage?.indexOf(step) ?? -1);

      expect(steps).not.toContain(-1);
      expect(steps).toEqual([...steps].sort((a, b) => a - b));
      expect(stage).not.toContain('NODE_OPTIONS');
    },
  );
});
