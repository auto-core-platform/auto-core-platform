import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ResourceIdPipe } from './resource-id.pipe.js';

const UUID = '3f2b8c1e-6d4a-4b7e-9a10-5c2d8e7f1a90';
const pipe = new ResourceIdPipe();

describe('ResourceIdPipe (AUT-2621)', () => {
  it('returns a valid UUID unchanged', () => {
    expect(pipe.transform(UUID, { type: 'param' })).toBe(UUID);
  });

  it('answers 404 RESOURCE_NOT_FOUND for a malformed path id, without echoing it', () => {
    let caught: unknown;
    try {
      pipe.transform('kein-uuid', { type: 'param', data: 'id' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(NotFoundException);
    const body = (caught as NotFoundException).getResponse() as {
      code: string;
      message: string;
    };
    expect(body.code).toBe('RESOURCE_NOT_FOUND');
    expect(JSON.stringify(body)).not.toContain('kein-uuid');
  });

  it('keeps 400 for a malformed query value', () => {
    expect(() => pipe.transform('x', { type: 'query' })).toThrow(
      BadRequestException,
    );
  });
});

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return controllerFiles(path);
    }
    return /\.controller\.ts$/.test(name) ? [path] : [];
  });
}

describe('path id contract (AUT-2621)', () => {
  const srcRoot = join(process.cwd(), 'src');

  it('no controller uses ParseUUIDPipe: every UUID path id goes through ResourceIdPipe', () => {
    const offenders = controllerFiles(srcRoot).filter((file) =>
      readFileSync(file, 'utf8').includes('ParseUUIDPipe'),
    );
    expect(offenders).toEqual([]);
  });

  it.each([
    ['vendor/vendor.controller.ts'],
    ['inventory/inventory.controller.ts'],
    ['hr/hr.controller.ts'],
    ['stock-transfer/stock-transfer.controller.ts'],
  ])('%s guards its path ids with ResourceIdPipe', (file) => {
    const source = readFileSync(join(srcRoot, file), 'utf8');
    expect(source).toContain('ResourceIdPipe');
    expect(source).not.toMatch(/@Param\('id'\) id: string/);
  });
});
