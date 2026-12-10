import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { XMLParser } from 'fast-xml-parser';
import { serializeGroup, serializeResult } from '../soap/soap-response.js';
import {
  serializeArticleWithStock,
  serializeStorageArticle,
  serializeStorageInfo,
} from './article-serializer.js';
import type { ScannerArticleView } from './scanner-article-read.service.js';

type TypeDef = {
  sequence: string[];
  mandatory: string[];
  enums?: Record<string, string[]>;
};
/** Types taken from the published WSDL (see the fixture header). */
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
const OK = { statusCode: '0', message: 'OK', displayMessage: '' };

const view: ScannerArticleView = {
  id: 'a1',
  sku: 'SKU-1',
  name: 'Brake pad & shoe',
  unit: 'pcs',
  ean: '4012345678901',
  externalArticleId: null,
  oemNumbers: ['OEM-1', 'SKU-1'],
  storages: [
    {
      storageCode: 'BIN-1',
      storageName: 'Bin 1',
      onHand: D('5'),
      reserved: D('2'),
    },
    {
      storageCode: 'BIN-2',
      storageName: 'Bin 2',
      onHand: D('1.2345'),
      reserved: D('0'),
    },
  ],
  reservations: [
    {
      kind: 'W',
      orderNumber: 'WO-1',
      customerName: 'Max Mustermann',
      quantity: D('2'),
    },
  ],
};

/** The WSDL sequence, in order, nothing extra and every mandatory field present (deliberately omitted optional ones may be absent). */
function conforms(node: unknown, type: string) {
  const def = types[type];
  const keys = Object.keys(node as Record<string, unknown>);
  expect(keys).toEqual(
    def.sequence.filter(
      (field) => def.mandatory.includes(field) || keys.includes(field),
    ),
  );
  for (const [field, allowed] of Object.entries(def.enums ?? {})) {
    expect(allowed).toContain((node as Record<string, string>)[field]);
  }
}

const resultOf = (xml: string, operation: string) =>
  (
    parser.parse(xml) as {
      Envelope: { Body: Record<string, Record<string, any>> };
    }
  ).Envelope.Body[`${operation}Response`][`${operation}Result`] as Record<
    string,
    any
  >;

describe('article serializers (WSDL types)', () => {
  it('GetArticles result conforms to the WSDL and rounds quantities to 3 places', () => {
    const result = resultOf(
      serializeResult('GetArticles', OK, [
        serializeGroup('Articles', [serializeArticleWithStock(view)]),
      ]),
      'GetArticles',
    );
    conforms(result, 'GetArticlesResponse');
    const article = result.Articles.Article;
    conforms(article, 'Article');
    conforms(article.Codes.Code[0], 'Code');
    conforms(article.ActualStorages.Storage[0], 'Storage');
    conforms(
      article.CustomerOrderReservations.CustomerOrderReservation,
      'CustomerOrderReservation',
    );
    expect(article.LotTracking).toBeUndefined();
    expect(article.AvailableQuantity).toBe('4.235');
    expect(article.Codes.Code.map((c: any) => c.Value)).toEqual([
      '4012345678901',
      'OEM-1',
      'SKU-1',
    ]);
    expect(article.ActualStorages.Storage[0]).toMatchObject({
      Code: 'BIN-1',
      Quantity: '5.000',
      TransferableQuantity: '3.000',
    });
    expect(
      article.CustomerOrderReservations.CustomerOrderReservation
        .CustomerOrderNumber,
    ).toBe('W:WO-1');
  });

  it('GetArticles prefixes sales order picks with S:', () => {
    const result = resultOf(
      serializeResult('GetArticles', OK, [
        serializeGroup('Articles', [
          serializeArticleWithStock({
            ...view,
            reservations: [
              {
                kind: 'S',
                orderNumber: 'SO-2026-1001',
                customerName: 'Max Mustermann',
                quantity: D('3'),
              },
            ],
          }),
        ]),
      ]),
      'GetArticles',
    );
    expect(
      result.Articles.Article.CustomerOrderReservations
        .CustomerOrderReservation.CustomerOrderNumber,
    ).toBe('S:SO-2026-1001');
  });

  it.each([
    'TransferArticle',
    'UpdateStorageForArticle',
    'RemoveStorageAssignmentFromArticle',
    'RemoveArticleFromStorage',
  ])('%s result carries the Article with its storages', (operation) => {
    const xml = serializeResult(operation, OK, [
      serializeArticleWithStock(view),
    ]);
    const result = (
      parser.parse(xml) as {
        Envelope: { Body: Record<string, Record<string, any>> };
      }
    ).Envelope.Body[`${operation}Response`][`${operation}Result`];

    conforms(result, `${operation}Response`);
    conforms(result.Article, 'Article');
    expect(result.Article.ActualStorages.Storage).toHaveLength(2);
  });

  it('GetStorageInfo result conforms to the WSDL', () => {
    const result = resultOf(
      serializeResult('GetStorageInfo', OK, [
        serializeStorageInfo({ code: 'BIN-1', name: 'Bin 1' }, [
          serializeStorageArticle(view, view.storages[0]),
        ]),
      ]),
      'GetStorageInfo',
    );
    conforms(result, 'GetStorageInfoResponse');
    conforms(result.StorageInfo, 'StorageInfo');
    conforms(result.StorageInfo.ArticleInfos.ArticleInfo, 'ArticleInfo');
    expect(result.StorageInfo.ArticleInfos.ArticleInfo.Quantity).toBe('5.000');
  });
});
