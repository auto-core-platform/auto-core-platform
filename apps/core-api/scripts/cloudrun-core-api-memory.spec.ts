import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractBuildStep } from './check-cloudrun-env-contract.js';

const repoRoot = join(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(join(repoRoot, path), 'utf8');

/** HEIC conversion alone may use 650 MB next to the API (vehicle-media-heic.ts). */
describe('core-api Cloud Run memory', () => {
  it.each([
    ['cloudbuild.yaml', 'deploy-cloud-run'],
    ['cloudbuild.staging.yaml', 'deploy-staging-cloud-run'],
  ])('is 2 GiB in %s', (file, step) => {
    expect(extractBuildStep(read(file), step)).toContain('--memory 2Gi ');
  });

  it('leaves the PDF worker at 1 GiB', () => {
    const step = extractBuildStep(read('cloudbuild.yaml'), 'deploy-pdf-worker');
    expect(step).toContain('--memory 1Gi ');
  });

  it('is the same in Terraform, so that an apply does not lower it', () => {
    expect(read('infra/main.tf')).toContain('memory = "2Gi"');
  });
});
