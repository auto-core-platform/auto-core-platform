import type { ScannerOperationHandler } from '../soap/scanner-operation-handler.js';
import { serializeField, serializeGroup } from '../soap/soap-response.js';
import { readString } from '../soap/soap-xml.js';
import type { ScannerSiteRunner } from '../scanner-site-runner.service.js';
import {
  serializeArticleWithStock,
  serializeStorageArticle,
} from './article-serializer.js';
import type { ScannerArticleReadService } from './scanner-article-read.service.js';

/**
 * `GetArticles` and `GetStorageInfo` (ADR-0044 section 5). Both run in the request's storage site and differ only
 * in what they read there.
 */
export function createArticleHandlers(
  runner: ScannerSiteRunner,
  reader: ScannerArticleReadService,
): ScannerOperationHandler[] {
  return [
    {
      operation: 'GetArticles',
      handle: ({ principal, context, request }) =>
        runner.runInStorageSite(
          principal,
          context,
          readString(request, 'StorageLocation'),
          async (target) => {
            const articles = await reader.findByBarcode(
              readString(request, 'Barcode'),
              target,
            );
            return [
              serializeGroup(
                'Articles',
                articles.map(serializeArticleWithStock),
              ),
            ];
          },
        ),
    },
    {
      operation: 'GetStorageInfo',
      handle: ({ principal, context, request }) =>
        runner.runInStorageSite(
          principal,
          context,
          readString(request, 'StorageLocation'),
          async (target) => {
            const contents = await reader.storageContents(
              readString(request, 'StorageCode'),
              target,
            );
            return [
              serializeField('StorageCode', contents.storage.code),
              serializeField('StorageName', contents.storage.name),
              serializeGroup(
                'Articles',
                contents.articles.map((a) =>
                  serializeStorageArticle(a, a.stock),
                ),
              ),
            ];
          },
        ),
    },
  ];
}
