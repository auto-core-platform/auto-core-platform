import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CORE_API_CRON_JOB_NAMES } from './core-api-cron-job-names.js';

const CRON_TF_PATH = resolve(
  process.cwd(),
  '..',
  '..',
  'infra',
  'cron_scheduler.tf',
);

function terraformCronJobNames(): string[] {
  const source = readFileSync(CRON_TF_PATH, 'utf8');
  const block = /cron_jobs\s*=\s*\{([\s\S]*?)\n {2}\}/.exec(source)?.[1] ?? '';
  return [...block.matchAll(/^\s{4}"([a-z0-9-]+)"\s*=\s*\{/gm)].map(
    (match) => match[1],
  );
}

describe('Cloud Scheduler Terraform job list', () => {
  it('has exactly one scheduler job per CORE_API_CRON_JOB_NAMES entry', () => {
    expect([...terraformCronJobNames()].sort()).toEqual(
      [...CORE_API_CRON_JOB_NAMES].sort(),
    );
  });

  it('uses Europe/Vienna for both shift-close jobs', () => {
    const source = readFileSync(CRON_TF_PATH, 'utf8');
    for (const name of ['hr-shift-close', 'mechanic-shift-close']) {
      expect(source).toMatch(
        new RegExp(`"${name}"\\s*=\\s*\\{[^}]*time_zone = "Europe/Vienna"`),
      );
    }
  });
});
