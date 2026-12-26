#!/usr/bin/env node
/**
 * AUT-4264: can the previous release run against today's schema? Compares its Prisma schema with the
 * current one. Migrations are not undone on an app rollback, so every finding breaks the old app once
 * matching rows exist. It does not see triggers, check constraints or data rewrites.
 *
 *   node tools/release-rollback/check-rollback-compatibility.mjs <previous_release_tag>
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';

const SCHEMA = 'apps/core-api/prisma/schema.prisma';

function blocks(schema, keyword) {
  const pattern = new RegExp(`^\\s*${keyword}\\s+(\\w+)\\s*\\{([\\s\\S]*?)^\\s*\\}`, 'gm');
  const text = schema.replace(/\/\/.*$/gm, '');
  return new Map(
    [...text.matchAll(pattern)].map(([, name, body]) => [
      name,
      body.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('@@')),
    ]),
  );
}

/** Stored columns only: scalars and enums, never relation or list fields. */
function columns(lines, modelNames) {
  return new Map(
    lines
      .map((line) => line.match(/^(\w+)\s+(\w+)(\?|\[\])?\s*(.*)$/))
      .filter((match) => match && !modelNames.has(match[2]))
      .map(([, name, type, modifier, attributes]) => [
        attributes.match(/@map\("([^"]+)"\)/)?.[1] ?? name,
        {
          type: `${type}${modifier === '[]' ? '[]' : ''}${attributes.match(/@db\.\w+(\([^)]*\))?/)?.[0].replace(/^/, ' ') ?? ''}`,
          optional: modifier === '?',
          required: !modifier,
          defaulted: /@default\(|@updatedAt/.test(attributes),
        },
      ]),
  );
}

/** Hazards of one column that exists on both sides. */
function changeHazards(column, before, after) {
  const hazards = [];
  if (before.required && after.optional) hazards.push(`old reads fail: ${column} became optional`);
  if (before.type !== after.type) hazards.push(`column type changed: ${column} ${before.type} -> ${after.type}`);
  return hazards;
}

function columnHazards(model, before, after) {
  const removed = [...before.keys()]
    .filter((name) => !after.has(name))
    .map((name) => `removed column ${model}.${name}`);
  const required = [...after]
    .filter(([name, column]) => column.required && !column.defaulted && !before.get(name)?.required)
    .map(([name]) => `old inserts fail: ${model}.${name} is required without default`);
  const changed = [...before]
    .filter(([name]) => after.has(name))
    .flatMap(([name, column]) => changeHazards(`${model}.${name}`, column, after.get(name)));
  return [...removed, ...required, ...changed];
}

function modelHazards(previousModels, currentModels) {
  const modelNames = new Set([...previousModels.keys(), ...currentModels.keys()]);
  return [...previousModels].flatMap(([model, lines]) =>
    currentModels.has(model)
      ? columnHazards(model, columns(lines, modelNames), columns(currentModels.get(model), modelNames))
      : [`removed model ${model}`],
  );
}

const valueNames = (lines) => lines.map((line) => line.split(/\s/)[0]);

function enumHazards(previousEnums, currentEnums) {
  // A dropped enum shows up as removed or retyped columns.
  return [...previousEnums].filter(([name]) => currentEnums.has(name)).flatMap(([name, lines]) => {
    const before = valueNames(lines);
    const after = valueNames(currentEnums.get(name));
    return [
      ...after.filter((value) => !before.includes(value)).map((value) => `old reads fail: enum ${name} gained ${value}`),
      ...before.filter((value) => !after.includes(value)).map((value) => `old writes fail: enum ${name} lost ${value}`),
    ];
  });
}

export function findRollbackHazards(previousSchema, currentSchema) {
  const [previousModels, currentModels] = [previousSchema, currentSchema].map((schema) => blocks(schema, 'model'));
  const [previousEnums, currentEnums] = [previousSchema, currentSchema].map((schema) => blocks(schema, 'enum'));
  return [...modelHazards(previousModels, currentModels), ...enumHazards(previousEnums, currentEnums)];
}

function main([tag]) {
  if (!tag) {
    process.stderr.write('Usage: check-rollback-compatibility.mjs <previous_release_tag>\n');
    process.exit(2);
  }
  const root = path.resolve(import.meta.dirname, '../..');
  const previous = spawnSync('git', ['show', `${tag}:${SCHEMA}`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (previous.status !== 0) {
    process.stderr.write(previous.stderr);
    process.exit(2);
  }
  const hazards = findRollbackHazards(previous.stdout, fs.readFileSync(path.join(root, SCHEMA), 'utf8'));
  process.stdout.write(hazards.length ? `${hazards.join('\n')}\n` : 'no schema hazard found\n');
  process.exitCode = hazards.length ? 1 : 0;
}

if (process.argv[1] === import.meta.filename) main(process.argv.slice(2));
