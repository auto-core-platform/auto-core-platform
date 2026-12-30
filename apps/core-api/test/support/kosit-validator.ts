/**
 * Runs the real validator service for specs (AUT-4290). Needs Java 17+ and curl. The pinned
 * validator jar is provisioned once from Maven Central and checked against its SHA-256; a
 * missing tool or a wrong digest fails the spec, never skips it. Validation runs offline.
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const JAR_URL =
  'https://repo1.maven.org/maven2/org/kosit/validator/1.6.3/validator-1.6.3-standalone.jar';
const JAR_SHA256 =
  '799e64befca97d4080e03608c80b85dd5a5ecc5f4ae4f35d1116ec2855b9a7c9';

export const validatorDirectory = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../einvoice-validator',
);

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function validatorJar(): string {
  const jar = join(tmpdir(), `kosit-validator-${JAR_SHA256.slice(0, 12)}.jar`);
  if (!existsSync(jar) || sha256File(jar) !== JAR_SHA256) {
    const partial = `${jar}.${process.pid}`;
    execFileSync('curl', [
      '-fsSL',
      '--retry',
      '3',
      '--retry-all-errors',
      '-o',
      partial,
      JAR_URL,
    ]);
    if (sha256File(partial) !== JAR_SHA256) {
      throw new Error('KoSIT validator jar has an unexpected SHA-256.');
    }
    renameSync(partial, jar);
  }
  return jar;
}

export type ValidatorProcess = {
  url: string;
  stop: () => void;
  exitCode: Promise<number | null>;
};

export function startValidator(
  options: { bundles?: string; timeoutMs?: number } = {},
): Promise<ValidatorProcess> {
  const child: ChildProcess = spawn(
    'java',
    [
      // Same heap as the Dockerfile.
      '-Xmx512m',
      '-cp',
      validatorJar(),
      join(validatorDirectory, 'KositValidatorService.java'),
      options.bundles ?? join(validatorDirectory, 'bundles'),
    ],
    {
      env: {
        ...process.env,
        PORT: '0',
        VALIDATION_TIMEOUT_MS: String(options.timeoutMs ?? 60_000),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const exitCode = new Promise<number | null>((done) =>
    child.on('exit', (code) => done(code)),
  );
  return new Promise((ready, failed) => {
    let output = '';
    const collect = (chunk: Buffer) => {
      output += chunk.toString();
      const port = /^READY (\d+)$/m.exec(output)?.[1];
      if (port) {
        ready({
          url: `http://127.0.0.1:${port}`,
          stop: () => child.kill(),
          exitCode,
        });
      }
    };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.on('error', failed);
    child.on('exit', (code) =>
      failed(
        new Error(`Validator exited with ${code}: ${output.slice(-2000)}`),
      ),
    );
  });
}
