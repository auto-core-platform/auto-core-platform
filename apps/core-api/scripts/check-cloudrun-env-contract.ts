import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDirectRun } from './is-direct-run.mjs';

export const REQUIRED_CORE_API_PRODUCTION_ENV_KEYS = [
  'NODE_ENV',
  'FRONTEND_URL',
  'SENTRY_RELEASE',
  'FIREBASE_PROJECT_ID',
  'DATABASE_URL',
  'DATABASE_URL_POOLED',
  'SENTRY_DSN',
  'INVOICE_PDF_BUCKET',
  'WORKSHOP_MEDIA_BUCKET',
  'SECRET_ENCRYPTION_KEY',
  'CATALOG_HIT_HMAC_SECRET',
  'CLOUD_TASKS_ENABLED',
  'CLOUD_TASKS_LOCATION',
  'CLOUD_TASKS_QUEUE',
  'CLOUD_TASKS_TARGET_BASE_URL',
  'CLOUD_TASKS_INVOKER_SA',
  'CLOUD_TASKS_WORKER_SECRET',
  'REDIS_URL',
  'INVOICE_BRANDING_WRITER_ENABLED',
] as const;

/** Literal env values required on production core-api deploys (not secrets). */
export const REQUIRED_CORE_API_PRODUCTION_ENV_VALUES: Readonly<
  Record<string, string>
> = {
  INVOICE_BRANDING_WRITER_ENABLED: 'true',
};

export const REQUIRED_PDF_WORKER_BOOT_ENV_KEYS = [
  'DATABASE_URL',
  'SECRET_ENCRYPTION_KEY',
  'CATALOG_HIT_HMAC_SECRET',
] as const;

/** HTTP startup probe for core-api; keep in sync with infra/main.tf startup_probe. */
export const CORE_API_STARTUP_PROBE = {
  httpGetPath: '/api/health',
  httpGetPort: 8080,
  initialDelaySeconds: 10,
  timeoutSeconds: 5,
  periodSeconds: 10,
  failureThreshold: 12,
} as const;

export function formatCoreApiStartupProbeGcloud(): string {
  const probe = CORE_API_STARTUP_PROBE;
  return [
    `httpGet.path=${probe.httpGetPath}`,
    `httpGet.port=${probe.httpGetPort}`,
    `initialDelaySeconds=${probe.initialDelaySeconds}`,
    `timeoutSeconds=${probe.timeoutSeconds}`,
    `periodSeconds=${probe.periodSeconds}`,
    `failureThreshold=${probe.failureThreshold}`,
  ].join(',');
}

export type CloudRunDeployEnvironment = Map<string, string>;

export interface CloudBuildDeployContracts {
  readonly coreApi: CloudRunDeployEnvironment;
  readonly pdfWorker: CloudRunDeployEnvironment;
}

const DEPLOY_STEP_PATTERN = /^ {2}- id: ([^\r\n]+)\r?$/gm;
const SET_ARGUMENT_PATTERN = /--set-(?:env-vars|secrets)\s+"([^"]+)"/g;

export function parseCloudBuildDeployStep(
  cloudBuild: string,
  stepId: string,
): CloudRunDeployEnvironment {
  return parseDeployEnvironment(extractBuildStep(cloudBuild, stepId));
}

export function parseCloudBuildDeployContracts(
  cloudBuild: string,
): CloudBuildDeployContracts {
  return {
    coreApi: parseCloudBuildDeployStep(cloudBuild, 'deploy-cloud-run'),
    pdfWorker: parseCloudBuildDeployStep(cloudBuild, 'deploy-pdf-worker'),
  };
}

export function extractBuildStep(cloudBuild: string, stepId: string): string {
  const steps = [...cloudBuild.matchAll(DEPLOY_STEP_PATTERN)];
  const step = steps.find((match) => match[1] === stepId);
  if (!step || step.index === undefined) {
    throw new Error(`Cloud Build step not found: ${stepId}`);
  }

  const contentStart = step.index + step[0].length;
  const followingStep = steps.find(
    (candidate) =>
      candidate.index !== undefined && candidate.index > step.index,
  );
  const contentEnd = followingStep?.index ?? cloudBuild.length;
  return cloudBuild.slice(contentStart, contentEnd);
}

/** Substitution keys from the top-level `substitutions:` block (release-tag-deploy). */
export function parseCloudBuildSubstitutions(
  cloudBuild: string,
): Map<string, string> {
  const substitutions = new Map<string, string>();
  const lines = cloudBuild.split('\n');
  let inSubstitutions = false;

  for (const line of lines) {
    if (line === 'substitutions:') {
      inSubstitutions = true;
      continue;
    }
    if (!inSubstitutions) {
      continue;
    }
    if (/^[a-zA-Z]/.test(line)) {
      break;
    }
    const match = line.match(/^ {2}(_[A-Z0-9_]+):\s*(.*)$/);
    if (!match) {
      continue;
    }
    let value = match[2].trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    substitutions.set(match[1], value);
  }

  return substitutions;
}

export function resolveCloudBuildSubstitutionRefs(
  environment: CloudRunDeployEnvironment,
  substitutions: Map<string, string>,
): CloudRunDeployEnvironment {
  const resolved = new Map<string, string>();
  for (const [key, value] of environment) {
    resolved.set(
      key,
      value.replace(
        /\$\{(_[A-Z0-9_]+)\}/g,
        (full, subKey: string) => substitutions.get(subKey) ?? full,
      ),
    );
  }
  return resolved;
}

function parseDeployEnvironment(deployStep: string): CloudRunDeployEnvironment {
  const environment = new Map<string, string>();
  const setArguments = [...deployStep.matchAll(SET_ARGUMENT_PATTERN)];

  if (setArguments.length === 0) {
    throw new Error('Cloud Run deploy step has no environment arguments');
  }

  for (const setArgument of setArguments) {
    for (const entry of setArgument[1].split(',')) {
      const separatorIndex = entry.indexOf('=');
      if (separatorIndex <= 0) {
        throw new Error(`Invalid Cloud Run environment entry: ${entry}`);
      }
      const key = entry.slice(0, separatorIndex);
      const value = entry.slice(separatorIndex + 1);
      environment.set(key, value);
    }
  }

  return environment;
}

function hasMissingEnvironmentKeys(
  environment: CloudRunDeployEnvironment,
  requiredKeys: readonly string[],
): boolean {
  return requiredKeys.some((key) => !environment.has(key));
}

export function getIncorrectEnvironmentValues(
  environment: CloudRunDeployEnvironment,
  requiredValues: Readonly<Record<string, string>>,
): string[] {
  return Object.entries(requiredValues)
    .filter(([key, expectedValue]) => environment.get(key) !== expectedValue)
    .map(
      ([key, expectedValue]) =>
        `${key}=${environment.get(key) ?? '(missing)'} (expected ${expectedValue})`,
    );
}

function main(): void {
  const cloudBuildPath = join(import.meta.dirname, '../../../cloudbuild.yaml');
  const source = readFileSync(cloudBuildPath, 'utf8');
  const { coreApi, pdfWorker } = parseCloudBuildDeployContracts(source);

  if (
    hasMissingEnvironmentKeys(
      coreApi,
      REQUIRED_CORE_API_PRODUCTION_ENV_KEYS,
    )
  ) {
    console.error(
      'Cloud Run core-api environment contract is missing required keys. See REQUIRED_CORE_API_PRODUCTION_ENV_KEYS in check-cloudrun-env-contract.ts.',
    );
    process.exitCode = 1;
    return;
  }

  const incorrectCoreApiValues = getIncorrectEnvironmentValues(
    coreApi,
    REQUIRED_CORE_API_PRODUCTION_ENV_VALUES,
  );
  if (incorrectCoreApiValues.length > 0) {
    console.error(
      'Cloud Run core-api environment contract has incorrect values:',
      incorrectCoreApiValues.join(', '),
    );
    process.exitCode = 1;
    return;
  }

  if (
    hasMissingEnvironmentKeys(pdfWorker, REQUIRED_PDF_WORKER_BOOT_ENV_KEYS)
  ) {
    console.error(
      'Cloud Run pdf-worker environment contract is missing required keys. See REQUIRED_PDF_WORKER_BOOT_ENV_KEYS in check-cloudrun-env-contract.ts.',
    );
    process.exitCode = 1;
    return;
  }

  console.log('Cloud Run environment contract passed.');
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  main();
}
