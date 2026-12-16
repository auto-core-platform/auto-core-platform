import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getMetadataStorage } from 'class-validator';

const SRC_ROOT = join(fileURLToPath(new URL('../..', import.meta.url)));

const NUMBER_TYPES = new Set(['isInt', 'isNumber']);
const NUMBER_BOUNDS = new Set(['max', 'isIn', 'isEnum']);
const STRING_BOUNDS = new Set([
  'maxLength',
  'length',
  'matches',
  'isIn',
  'isEnum',
  'isUUID',
  'isEmail',
  'isISO8601',
  'isDateString',
  'isUrl',
  'isHexColor',
  'isMimeType',
  'isCalendarDate',
]);
const NON_EMPTY = new Set([
  'isNotEmpty',
  'minLength',
  'length',
  'matches',
  'isIn',
  'isEnum',
  'isUUID',
  'isEmail',
  'isISO8601',
  'isDateString',
  'isUrl',
  'isCalendarDate',
]);
const REQUIRED_TEXT_FIELDS = new Set(['name', 'code', 'title']);

function listDtoFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listDtoFiles(full));
    else if (entry.name.endsWith('.dto.ts')) files.push(full);
  }
  return files.sort();
}

type Rules = { names: Set<string>; owner: string };

/** Violations of the exported classes of one file as `<file>#<Class>.<property>:<rule>`. */
export function scanExportedClasses(
  file: string,
  exportedValues: unknown[],
): string[] {
  const storage = getMetadataStorage();
  const byProperty = new Map<string, Rules>();
  for (const exported of exportedValues) {
    if (typeof exported !== 'function') continue;
    for (const meta of storage.getTargetValidationMetadatas(
      exported,
      undefined as unknown as string,
      false,
      false,
    )) {
      const owner = (meta.target as { name?: string }).name ?? 'anonymous';
      const key = `${owner}.${meta.propertyName}`;
      const rules = byProperty.get(key) ?? { names: new Set<string>(), owner };
      rules.names.add(meta.name ?? meta.type);
      byProperty.set(key, rules);
    }
  }
  const violations: string[] = [];
  for (const [key, rules] of byProperty) {
    const has = (set: Set<string>) =>
      [...rules.names].some((name) => set.has(name));
    const id = `${file}#${key}`;
    if (has(NUMBER_TYPES) && !has(NUMBER_BOUNDS)) {
      violations.push(`${id}:number-max`);
    }
    const isText = rules.names.has('isString');
    if (isText && !has(STRING_BOUNDS)) {
      violations.push(`${id}:string-max-length`);
    }
    const property = key.slice(key.indexOf('.') + 1);
    if (isText && REQUIRED_TEXT_FIELDS.has(property) && !has(NON_EMPTY)) {
      violations.push(`${id}:name-not-empty`);
    }
  }
  return violations;
}

/** Violations of every `*.dto.ts` under `src`, sorted. Rules: number-max, string-max-length, name-not-empty. */
export async function scanDtoInputLimitViolations(): Promise<string[]> {
  const violations = new Set<string>();
  for (const file of listDtoFiles(SRC_ROOT)) {
    const moduleExports = (await import(pathToFileURL(file).href)) as Record<
      string,
      unknown
    >;
    const rel = relative(SRC_ROOT, file).split('\\').join('/');
    for (const violation of scanExportedClasses(
      rel,
      Object.values(moduleExports),
    )) {
      violations.add(violation);
    }
  }
  return [...violations].sort();
}
