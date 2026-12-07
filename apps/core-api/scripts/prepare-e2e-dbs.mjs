import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const IDENTIFIER_PATTERN = /^[a-zA-Z0-9_]+$/;

export function validateDbIdentifier(name) {
  if (!IDENTIFIER_PATTERN.test(name)) {
    throw new RangeError(`Invalid PostgreSQL database identifier: ${name}`);
  }
  return name;
}

function findOptionValue(argv, flagPrefix) {
  const entry = argv.find((arg) => arg.startsWith(flagPrefix));
  return entry ? entry.slice(flagPrefix.length) : null;
}

function assertValidDbCount(count) {
  if (!Number.isInteger(count) || count < 1 || count > 16) {
    throw new RangeError(`Invalid --count=${count}: expected an integer between 1 and 16.`);
  }
}

export function parsePrepareDbArgs(argv) {
  const rawCount = findOptionValue(argv, '--count=');
  const count = rawCount === null ? 2 : Number(rawCount);
  assertValidDbCount(count);
  return { count, prefix: findOptionValue(argv, '--prefix=') };
}

export function buildDbUrl(baseUrl, dbName) {
  const url = new URL(baseUrl);
  url.pathname = `/${dbName}`;
  return url.toString();
}

export async function prepareE2eDatabases(baseUrl, { count = 2, prefix = null } = {}) {
  if (!baseUrl?.trim()) {
    throw new Error('DATABASE_URL is required to clone E2E databases.');
  }

  const parsed = new URL(baseUrl);
  const baseDb = validateDbIdentifier(parsed.pathname.replace(/^\/+/, ''));
  const targetPrefix = validateDbIdentifier(prefix ?? `${baseDb}_shard`);
  const maintenanceUrl = buildDbUrl(baseUrl, 'postgres');

  const client = new Client({ connectionString: maintenanceUrl });
  await client.connect();

  try {
    await client.query(
      `SELECT pg_terminate_backend(pid)
       FROM pg_stat_activity
       WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [baseDb],
    );

    const urls = [];
    for (let i = 1; i <= count; i += 1) {
      const targetDb = validateDbIdentifier(`${targetPrefix}_${i}`);
      await client.query(`DROP DATABASE IF EXISTS "${targetDb}" WITH (FORCE)`);
      await client.query(`CREATE DATABASE "${targetDb}" WITH TEMPLATE "${baseDb}"`);
      urls.push(buildDbUrl(baseUrl, targetDb));
    }
    return urls;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parsePrepareDbArgs(process.argv.slice(2));
  prepareE2eDatabases(process.env.DATABASE_URL, options)
    .then((urls) => {
      process.stdout.write(`${urls.join(',')}\n`);
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
