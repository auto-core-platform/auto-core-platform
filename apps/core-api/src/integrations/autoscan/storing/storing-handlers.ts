import { BadRequestError } from '../../../common/errors/application-errors.js';
import { createIntegrationsTranslator } from '../../../common/i18n/integrations-i18n.js';
import { refuse } from '../scanner-request-resolver.service.js';
import type { ScannerLocaleService } from '../soap/scanner-locale.service.js';
import {
  inStorageSite,
  type ScannerOperationCall,
  type ScannerOperationHandler,
} from '../soap/scanner-operation-handler.js';
import { serializeGroup } from '../soap/soap-response.js';
import { readString } from '../soap/soap-xml.js';
import type { ScannerSiteRunner } from '../scanner-site-runner.service.js';
import { readPutAwayEntries, readStoringQuantity } from './storing-input.js';
import type { ScannerStoringReadService } from './storing-read.service.js';
import {
  serializeStoringContainer,
  serializeStoringLine,
  serializeStoringSummary,
  type StoringTexts,
} from './storing-serializer.js';
import type { ScannerStoringWriteService } from './storing-write.service.js';

/**
 * The article storing operations (ADR-0044 section 7): a purchase order with open put-away lines is the
 * container, each line a part still on the receiving bin. Each runs in the request's storage site.
 */
export function createStoringHandlers(
  runner: ScannerSiteRunner,
  reader: ScannerStoringReadService,
  writer: ScannerStoringWriteService,
  locales: ScannerLocaleService,
): ScannerOperationHandler[] {
  const inSite = inStorageSite(runner);

  const textsOf = async (call: ScannerOperationCall): Promise<StoringTexts> => {
    const t = createIntegrationsTranslator(
      await locales.resolve(call.principal, readString(call.request, 'UserId')),
    );
    return {
      duplicateTitle: (article) =>
        t('scanner.accepting.duplicateTitle', { article }),
      duplicateText: (minutes) =>
        t('scanner.accepting.duplicateText', { minutes }),
    };
  };

  /** The linked user who stores; the site runner already refused an unlinked one. */
  const actorOf = (call: ScannerOperationCall) => {
    const userId = call.context.tenantUserId;
    if (!userId) {
      throw refuse(call.principal, 'SCANNER_USER_NOT_LINKED');
    }
    return { userId, installationRowId: call.context.installationRowId };
  };

  return [
    {
      operation: 'GetArticleStoringContainers',
      handle: (call) =>
        inSite(call, async (target) => {
          const texts = await textsOf(call);
          const orders = await reader.containers(
            target,
            readString(call.request, 'Filter'),
          );
          return [
            serializeGroup(
              'ArticleStoringContainers',
              orders.map((o) => serializeStoringContainer(o, texts)),
            ),
          ];
        }),
    },
    {
      operation: 'GetArticleStoringContainerSummaries',
      handle: (call) =>
        inSite(call, async (target) => [
          serializeGroup(
            'ArticleStoringContainerSummaries',
            (await reader.summaries(target)).map(serializeStoringSummary),
          ),
        ]),
    },
    {
      operation: 'PutArticleIntoStorageForLineItem',
      handle: (call) =>
        inSite(call, async (target) => {
          const { request } = call;
          const lineId = readString(request, 'LineItemId')?.trim();
          const storageCode = readString(request, 'StorageCode')?.trim();
          if (!lineId || !storageCode) {
            throw new BadRequestError(
              'LineItemId and StorageCode are required',
            );
          }
          const quantity = readStoringQuantity(request);
          const containerId = readString(
            request,
            'ArticleStoringContainerId',
          )?.trim();
          await writer.putAway(
            'PutArticleIntoStorageForLineItem',
            [{ lineId, storageCode, quantity }],
            actorOf(call),
            target,
            containerId,
          );
          const view = await reader.load(
            await reader.orderOfLine(lineId, target),
            target,
          );
          const line = view.lines.find((l) => l.id === lineId);
          if (!line) {
            throw new BadRequestError('Put-away line not found');
          }
          const texts = await textsOf(call);
          const related = view.lines.filter(
            (l) =>
              l.id !== lineId && l.sku === line.sku && l.actual.lt(l.target),
          );
          return [
            serializeStoringLine('LineItem', line, texts),
            serializeGroup(
              'RelatedLineItems',
              related.map((l) =>
                serializeStoringLine('ArticleStoringLineItem', l, texts),
              ),
            ),
          ];
        }),
    },
    {
      operation: 'PutArticlesIntoStorages',
      handle: (call) =>
        inSite(call, async (target) => {
          // The response has no fields beyond the base: total and hint show on the next container read.
          await writer.putAway(
            'PutArticlesIntoStorages',
            readPutAwayEntries(call.request),
            actorOf(call),
            target,
            readString(call.request, 'ArticleStoringContainerId')?.trim(),
          );
          return [];
        }),
    },
  ];
}
