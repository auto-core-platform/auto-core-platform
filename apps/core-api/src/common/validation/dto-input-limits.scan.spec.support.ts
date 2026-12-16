import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { plainToInstance } from 'class-transformer';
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
// `isNotEmpty`/`minLength` accept "   ", so they only count together with a trim transform (see TrimmedNonEmptyString).
const NON_EMPTY = new Set([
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

function listFiles(dir: string, accept: (name: string) => boolean): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full, accept));
    else if (accept(entry.name)) files.push(full);
  }
  return files.sort();
}

const CLASS_DECLARATION = /^(?:export )?(?:abstract )?class (\w+)/gm;

type Rules = { names: Set<string>; trimmed: boolean };
type Target = abstract new (...args: never[]) => unknown;

function registeredTargets(): Set<Target> {
  const storage = getMetadataStorage() as unknown as {
    validationMetadatas: Map<Target, unknown>;
  };
  return new Set(storage.validationMetadatas.keys());
}

/** True when transforming `"  x "` for this property yields `"x"` (a trim transform, see TrimmedNonEmptyString). */
function hasTrimTransform(target: Target, property: string): boolean {
  try {
    const instance = plainToInstance(
      target as new () => Record<string, unknown>,
      {
        [property]: '  x ',
      },
    );
    return instance[property] === 'x';
  } catch {
    return false;
  }
}

/** Violations of the given validated classes (exported or not) as `<file>#<Class>.<property>:<rule>`. */
export function scanClasses(file: string, targets: Iterable<Target>): string[] {
  const storage = getMetadataStorage();
  const violations: string[] = [];
  for (const target of targets) {
    const byProperty = new Map<string, Rules>();
    for (const meta of storage.getTargetValidationMetadatas(
      target,
      undefined as unknown as string,
      false,
      false,
    )) {
      if (meta.target !== target) continue;
      const rules = byProperty.get(meta.propertyName) ?? {
        names: new Set<string>(),
        trimmed: hasTrimTransform(target, meta.propertyName),
      };
      rules.names.add(meta.name ?? meta.type);
      byProperty.set(meta.propertyName, rules);
    }
    for (const [property, rules] of byProperty) {
      const has = (set: Set<string>) =>
        [...rules.names].some((name) => set.has(name));
      const id = `${file}#${target.name}.${property}`;
      if (has(NUMBER_TYPES) && !has(NUMBER_BOUNDS)) {
        violations.push(`${id}:number-max`);
      }
      const isText = rules.names.has('isString');
      if (isText && !has(STRING_BOUNDS)) {
        violations.push(`${id}:string-max-length`);
      }
      const nonEmpty =
        has(NON_EMPTY) || (rules.trimmed && rules.names.has('isNotEmpty'));
      if (isText && REQUIRED_TEXT_FIELDS.has(property) && !nonEmpty) {
        violations.push(`${id}:name-not-empty`);
      }
    }
  }
  return violations;
}

/** Imports a module and scans every validated class it registered, also non-exported nested ones. */
export async function scanLoadedModule(
  file: string,
  load: () => Promise<unknown>,
): Promise<string[]> {
  const before = registeredTargets();
  await load();
  const added = [...registeredTargets()].filter(
    (target) => !before.has(target),
  );
  return scanClasses(file, added);
}

/**
 * Violations of every validated class declared in a `*.dto.ts` under `src` (exported or not), sorted.
 * Rules: number-max, string-max-length, name-not-empty. A class belongs to the DTO file that declares it
 * (matched by name, so it does not matter which module loaded it first).
 */
export async function scanDtoInputLimitViolations(): Promise<string[]> {
  const declaredIn = new Map<string, string>();
  const index = (file: string, strict: boolean) => {
    const rel = relative(SRC_ROOT, file).split('\\').join('/');
    for (const match of readFileSync(file, 'utf8').matchAll(
      CLASS_DECLARATION,
    )) {
      if (!declaredIn.has(match[1])) declaredIn.set(match[1], rel);
      else if (strict)
        throw new Error(`DTO class ${match[1]} is declared twice`);
    }
  };
  const dtoFiles = listFiles(SRC_ROOT, (name) => name.endsWith('.dto.ts'));
  for (const file of dtoFiles) {
    await import(pathToFileURL(file).href);
    index(file, true);
  }
  // Validated classes that live outside `*.dto.ts` but are reached from a DTO (shared fields, items).
  for (const file of listFiles(
    SRC_ROOT,
    (name) =>
      name.endsWith('.ts') &&
      !name.endsWith('.dto.ts') &&
      !/\.(spec|e2e-spec)\./.test(name),
  )) {
    index(file, false);
  }
  const violations = new Set<string>();
  for (const target of registeredTargets()) {
    const file = declaredIn.get(target.name);
    if (!file) continue;
    for (const violation of scanClasses(file, [target])) {
      violations.add(violation);
    }
  }
  return [...violations].sort();
}

/** The `@Max` value declared on `<className>.<property>` (class found among all registered targets). */
export function declaredMax(className: string, property: string): number {
  const storage = getMetadataStorage();
  for (const target of registeredTargets()) {
    if (target.name !== className) continue;
    const meta = storage
      .getTargetValidationMetadatas(
        target as never,
        undefined as unknown as string,
        false,
        false,
      )
      .find((m) => m.propertyName === property && m.name === 'max');
    if (meta) return Number(meta.constraints?.[0]);
  }
  throw new Error(`No @Max found on ${className}.${property}`);
}
