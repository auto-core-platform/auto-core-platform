import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractBuildStep } from './check-cloudrun-env-contract.js';

const read = (file: string) =>
  readFileSync(join(import.meta.dirname, '../../..', file), 'utf8');

/** All steps that have finished before `stepId` starts. Without `waitFor`, Cloud Build waits for every earlier step. */
function finishedBefore(cloudBuild: string, stepId: string): Set<string> {
  const ids = [...cloudBuild.matchAll(/^ {2}- id: (\S+)$/gm)].map(
    (match) => match[1],
  );
  const finished = new Set<string>();
  const visit = (id: string) => {
    const step = extractBuildStep(cloudBuild, id);
    const waitFor = step.match(/^ {4}waitFor: \[([^\]]*)\]$/m);
    // Any other notation must not pass as "no waitFor", which means "wait for all".
    expect(waitFor !== null).toBe(/^ {4}waitFor:/m.test(step));
    const direct = waitFor
      ? waitFor[1].split(',').map((entry) => entry.trim())
      : ids.slice(0, ids.indexOf(id));
    for (const previous of direct) {
      // Cloud Build only accepts ids of steps that stand earlier in the file.
      expect(ids.slice(0, ids.indexOf(id))).toContain(previous);
      if (!finished.has(previous)) {
        finished.add(previous);
        visit(previous);
      }
    }
  };
  visit(stepId);
  return finished;
}

describe('cloudbuild.yaml step order (AUT-4936)', () => {
  const cloudBuild = read('cloudbuild.yaml');

  it('builds both images and the web app before it migrates the database', () => {
    expect(finishedBefore(cloudBuild, 'migrate-db')).toEqual(
      new Set(['build-api-image', 'build-pdf-worker-image', 'build-frontend']),
    );
  });

  it('checks the web app chunks in the step that migrate-db waits for', () => {
    expect(extractBuildStep(cloudBuild, 'build-frontend')).toMatch(
      /npm run build --workspace=core-web\n\s+node tools\/verify-build-chunks\.mjs/,
    );
  });

  it('migrates before every deploy and deploys hosting last', () => {
    for (const step of ['deploy-pdf-worker', 'deploy-cloud-run']) {
      expect(finishedBefore(cloudBuild, step)).toContain('migrate-db');
    }
    expect(finishedBefore(cloudBuild, 'deploy-firebase-hosting')).toEqual(
      new Set([
        'build-api-image',
        'build-pdf-worker-image',
        'build-frontend',
        'migrate-db',
        'deploy-pdf-worker',
        'export-pdf-worker-url',
        'deploy-cloud-run',
      ]),
    );
  });

  it('runs migrate-db on the packages and the Node image of build-frontend', () => {
    const nodeImage = /^ {4}name: (node:\S+)$/m;
    const frontend = extractBuildStep(cloudBuild, 'build-frontend');
    const migrate = extractBuildStep(cloudBuild, 'migrate-db');

    expect(frontend).toMatch(/^ {8}npm ci$/m);
    expect(migrate).not.toMatch(/^ {8}npm ci$/m);
    expect(migrate.match(nodeImage)?.[1]).toBe(frontend.match(nodeImage)?.[1]);
  });
});

describe('cloudbuild.staging.yaml migrate-db', () => {
  it('installs its own packages, because no web build runs before it', () => {
    const migrate = extractBuildStep(
      read('cloudbuild.staging.yaml'),
      'migrate-db',
    );
    expect(migrate).toMatch(/^ {8}npm ci$/m);
  });
});
