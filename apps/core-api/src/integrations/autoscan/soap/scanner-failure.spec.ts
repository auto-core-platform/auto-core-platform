import { describe, expect, it } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ConflictError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import { ScannerBusinessError, ScannerError } from '../scanner-errors.js';
import { mapScannerFailure } from './scanner-failure.js';
import { createIntegrationsTranslator } from '../../../common/i18n/integrations-i18n.js';

describe('mapScannerFailure', () => {
  it('keeps the A309xx code of a scanner error', () => {
    expect(
      mapScannerFailure(new ScannerError('SCANNER_MODULE_DISABLED'), undefined),
    ).toMatchObject({
      statusCode: 'A30903',
      message: 'Module is not enabled.',
    });
  });

  it('maps a refused site change to A20103 with a de and en text', () => {
    expect(
      mapScannerFailure(
        new ScannerError('SCANNER_SITE_CHANGE_REFUSED'),
        'ARTICLE_STORAGE_INFO',
      ),
    ).toMatchObject({
      statusCode: 'A20103',
      displayKey: 'scanner.errors.A20103',
    });
    expect(createIntegrationsTranslator('de')('scanner.errors.A20103')).toBe(
      'Standortwechsel nur über Umlagerungsauftrag.',
    );
    expect(createIntegrationsTranslator('en')('scanner.errors.A20103')).toBe(
      'Site change only via transfer order.',
    );
  });

  it('keeps the own code of a business error and its display key', () => {
    expect(
      mapScannerFailure(
        new ScannerBusinessError('A20602', 'Bin is occupied.'),
        'DEPOT_ORDER',
      ),
    ).toEqual({
      statusCode: 'A20602',
      message: 'Bin is occupied.',
      displayKey: 'scanner.errors.A20602',
    });
  });

  it.each([
    'A10602',
    'A10603',
    'A20602',
    'A20603',
    'A10604',
    'A20604',
    'A10702',
    'A10703',
    'A20702',
    'A20703',
    'A20704',
    'A20705',
    'A20706',
    'A20707',
    'A20708',
  ])('has a German and an English display message for %s', (code) => {
    for (const language of ['de', 'en'] as const) {
      const text = createIntegrationsTranslator(language)(
        `scanner.errors.${code}`,
      );
      expect(text).not.toBe(`scanner.errors.${code}`);
      expect(text.length).toBeGreaterThan(5);
    }
  });

  it.each([
    'scanner.orders.serviceOrder',
    'scanner.orders.salesOrder',
    'scanner.orders.awaitingTitle',
    'scanner.orders.awaitingDetails',
    'scanner.orders.awaitingSummary',
    'scanner.picking.type',
    'scanner.picking.unit',
    'scanner.picking.listToday',
    'scanner.picking.listNext',
  ])('has a German and an English text for %s', (key) => {
    for (const language of ['de', 'en'] as const) {
      expect(createIntegrationsTranslator(language)(key)).not.toBe(key);
    }
  });

  it('maps a 422 conflict to type 2 in the module context', () => {
    expect(
      mapScannerFailure(
        new UnprocessableEntityException('secret detail'),
        'INVENTORY',
      ),
    ).toEqual({
      statusCode: 'A20501',
      message: 'The request conflicts with the current state.',
      displayKey: 'scanner.errors.type2',
    });
  });

  it.each([
    [new ConflictException(), 'ARTICLE_ACCEPTING', 'A20301'],
    [new ConflictError('x'), 'DEPOT_ORDER', 'A20601'],
    [new NotFoundException(), 'CUSTOMER_ORDER', 'A40701'],
    [new NotFoundError('x'), 'ARTICLE_STORAGE_INFO', 'A40101'],
    [new BadRequestException(), 'ARTICLE_STORING', 'A10401'],
    [new ForbiddenException(), 'INVENTORY', 'A30501'],
  ] as const)('maps %o', (error, module, code) => {
    expect(mapScannerFailure(error, module)?.statusCode).toBe(code);
  });

  it('does not map auth failures or unexpected errors', () => {
    expect(
      mapScannerFailure(new UnauthorizedException(), 'INVENTORY'),
    ).toBeNull();
    expect(mapScannerFailure(new Error('boom'), 'INVENTORY')).toBeNull();
  });

  it('never puts the error message into the result', () => {
    const mapped = mapScannerFailure(
      new ConflictError('tenant data 4711'),
      'INVENTORY',
    );
    expect(JSON.stringify(mapped)).not.toContain('4711');
  });

  it('has a de and en DisplayMessage for every mapped key', () => {
    const keys = [
      'type1',
      'type2',
      'type3',
      'type4',
      'A10901',
      'A10902',
      'A30901',
      'A30902',
      'A30903',
      'A30904',
    ].map((key) => `scanner.errors.${key}`);
    for (const key of keys) {
      for (const language of ['de', 'en'] as const) {
        const text = createIntegrationsTranslator(language)(key);
        expect(text).not.toBe(key);
        expect(text.length).toBeGreaterThan(0);
      }
    }
    expect(createIntegrationsTranslator('de')('scanner.errors.A30903')).toBe(
      'Dieses Modul ist nicht aktiviert.',
    );
    expect(createIntegrationsTranslator('en')('scanner.errors.A30903')).toBe(
      'This module is not enabled.',
    );
  });
});
