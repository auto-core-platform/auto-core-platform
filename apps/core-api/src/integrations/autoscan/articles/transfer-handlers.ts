import type { ScannerOperationHandler } from '../soap/scanner-operation-handler.js';
import { readString } from '../soap/soap-xml.js';
import type { ScannerSiteRunner } from '../scanner-site-runner.service.js';
import { serializeArticleWithStock } from './article-serializer.js';
import type { ScannerArticleReadService } from './scanner-article-read.service.js';
import type { ScannerTransferService } from './scanner-transfer.service.js';

/**
 * `TransferArticle` and the default-bin operations (ADR-0044 section 6). Each runs in the request's storage site
 * and answers with the article, its storages and absolute quantities after the write.
 */
export function createTransferHandlers(
  runner: ScannerSiteRunner,
  reader: ScannerArticleReadService,
  transfers: ScannerTransferService,
): ScannerOperationHandler[] {
  const assignment = (
    operation: ScannerOperationHandler['operation'],
    write: (typeof transfers)['setDefault'],
  ): ScannerOperationHandler => ({
    operation,
    handle: ({ principal, context, request }) =>
      runner.runInStorageSite(
        principal,
        context,
        readString(request, 'StorageLocation'),
        async (target) => {
          const itemId = await write(target, {
            articleNumber: readString(request, 'ArticleNumber'),
            storageCode: readString(request, 'StorageCode'),
          });
          return [
            serializeArticleWithStock(await reader.viewById(itemId, target)),
          ];
        },
      ),
  });

  return [
    {
      operation: 'TransferArticle',
      handle: ({ principal, context, request }) =>
        runner.runInStorageSite(
          principal,
          context,
          readString(request, 'StorageLocation'),
          async (target) => {
            const itemId = await transfers.transfer(
              principal,
              context,
              target,
              {
                articleNumber: readString(request, 'ArticleNumber'),
                fromStorageCode: readString(request, 'FromStorageCode'),
                toStorageCode: readString(request, 'ToStorageCode'),
                toStorageLocation: readString(request, 'ToStorageLocation'),
                quantity: readString(request, 'Quantity'),
                setAsDefault:
                  readString(request, 'SetAsDefault')?.toLowerCase() === 'true',
              },
            );
            return [
              serializeArticleWithStock(await reader.viewById(itemId, target)),
            ];
          },
        ),
    },
    assignment('UpdateStorageForArticle', (t, i) => transfers.setDefault(t, i)),
    assignment('RemoveStorageAssignmentFromArticle', (t, i) =>
      transfers.clearAssignment(t, i),
    ),
    assignment('RemoveArticleFromStorage', (t, i) =>
      transfers.clearAssignment(t, i),
    ),
  ];
}
