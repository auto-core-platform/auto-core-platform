import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { XMLParser } from 'fast-xml-parser';
import { serializeResult } from '../soap/soap-response.js';
import { serializeGroup } from '../soap/soap-response.js';
import {
  serializeArticleWithStock,
  serializeStorageArticle,
} from './article-serializer.js';
import type { ScannerArticleView } from './scanner-article-read.service.js';

type TypeDef = { sequence: string[]; mandatory: string[] };
const { types } = JSON.parse(
  readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../../test/fixtures/autoscan/contract-types.json',
    ),
    'utf8',
  ),
) as { types: Record<string, TypeDef> };

const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false });
const D = (v: string) => new Prisma.Decimal(v);

const view: ScannerArticleView = {
  id: 'a1',
  sku: 'SKU-1',
  name: 'Brake pad & shoe',
  unit: 'pcs',
  ean: '4012345678901',
  externalArticleId: null,
  oemNumbers: ['OEM-1', 'SKU-1'],
  storages: [
    { storageCode: 'BIN-1', onHand: D('5'), reserved: D('2') },
    { storageCode: 'BIN-2', onHand: D('1.2345'), reserved: D('0') },
  ],
  reservations: [
    { orderNumber: 'WO-1', customerName: 'Max Mustermann', quantity: D('2') },
  ],
};

function conforms(node: Record<string, unknown>, type: TypeDef) {
  const present = Object.keys(node);
  expect(present).toEqual(type.sequence.filter((f) => present.includes(f)));
  for (const field of type.mandatory) {
    expect(present).toContain(field);
  }
}

describe('article serializers (contract types)', () => {
  it('GetArticles result conforms and rounds quantities to 3 places', () => {
    const xml = serializeResult(
      'GetArticles',
      { statusCode: '0', message: 'OK', displayMessage: '' },
      [serializeGroup('Articles', [serializeArticleWithStock(view)])],
    );
    const result = (
      parser.parse(xml) as {
        Envelope: { Body: { GetArticlesResponse: { GetArticlesResult: any } } };
      }
    ).Envelope.Body.GetArticlesResponse.GetArticlesResult;
    conforms(result, types['GetArticlesResponse']);
    const article = result.Articles.Article;
    conforms(article, types['Article']);
    expect(article.Number).toBe('SKU-1');
    expect(article.AvailableQuantity).toBe('4.235');
    expect(article.Codes.Code.map((c: any) => c.Value)).toEqual([
      '4012345678901',
      'OEM-1',
      'SKU-1',
    ]);
    expect(article.ActualStorages.ActualStorage[0]).toMatchObject({
      StorageCode: 'BIN-1',
      Quantity: '5.000',
      TransferableQuantity: '3.000',
    });
    expect(
      article.CustomerOrderReservations.CustomerOrderReservation
        .CustomerOrderNumber,
    ).toBe('W:WO-1');
  });

  it('ArticleStock conforms', () => {
    const xml = serializeStorageArticle(view, view.storages[0]);
    const node = (parser.parse(xml) as { ArticleStock: any }).ArticleStock;
    conforms(node, types['ArticleStock']);
    expect(node.TransferableQuantity).toBe('3.000');
  });
});
