import { BadRequestError } from '../../../common/errors/application-errors.js';
import { createIntegrationsTranslator } from '../../../common/i18n/integrations-i18n.js';
import { stringList } from '../depot/depot-input.js';
import { readReference } from '../orders/order-input.js';
import { refuse } from '../scanner-request-resolver.service.js';
import type {
  ScannerSiteRunner,
  ScannerSiteTarget,
} from '../scanner-site-runner.service.js';
import type { ScannerLocaleService } from '../soap/scanner-locale.service.js';
import {
  inStorageSite,
  type ScannerOperationCall,
  type ScannerOperationHandler,
} from '../soap/scanner-operation-handler.js';
import { serializeGroup } from '../soap/soap-response.js';
import { readString } from '../soap/soap-xml.js';
import { readDifference } from './accepting-input.js';
import type {
  AcceptingSummaryStatus,
  ScannerAcceptingReadService,
} from './accepting-read.service.js';
import {
  serializeAcceptingContainer,
  serializeAcceptingLine,
  serializeAcceptingRecord,
  serializeAcceptingSummary,
  type AcceptingTexts,
} from './accepting-serializer.js';
import type { ScannerAcceptingWriteService } from './accepting-write.service.js';

const STATUSES: readonly AcceptingSummaryStatus[] = [
  'New',
  'Edited',
  'Finished',
];

/**
 * The article accepting operations (ADR-0044 section 7). A purchase order is the container, each of its items a
 * line. Each runs in the request's storage site. `FinishArticleAcceptingContainer` succeeds without doing
 * anything: the order's status already follows from its quantities.
 */
export function createAcceptingHandlers(
  runner: ScannerSiteRunner,
  reader: ScannerAcceptingReadService,
  writer: ScannerAcceptingWriteService,
  locales: ScannerLocaleService,
): ScannerOperationHandler[] {
  const inSite = inStorageSite(runner);

  const textsOf = async (
    call: ScannerOperationCall,
  ): Promise<AcceptingTexts> => {
    const t = createIntegrationsTranslator(
      await locales.resolve(call.principal, readString(call.request, 'UserId')),
    );
    return {
      reservedTitle: (article, order) =>
        t('scanner.accepting.reservedTitle', { article, order }),
      reservedDetails: () => t('scanner.accepting.reservedDetails'),
      duplicateTitle: (article) =>
        t('scanner.accepting.duplicateTitle', { article }),
      duplicateText: (minutes) =>
        t('scanner.accepting.duplicateText', { minutes }),
      summaryReserved: () => t('scanner.accepting.summaryReserved'),
      summaryDuplicate: () => t('scanner.accepting.summaryDuplicate'),
    };
  };

  /** The linked user who receives; the site runner already refused an unlinked one. */
  const userOf = (call: ScannerOperationCall): string => {
    const userId = call.context.tenantUserId;
    if (!userId) {
      throw refuse(call.principal, 'SCANNER_USER_NOT_LINKED');
    }
    return userId;
  };

  const update = async (
    call: ScannerOperationCall,
    target: ScannerSiteTarget,
    operation:
      | 'UpdateAcceptedArticleQuantity'
      | 'UpdateAcceptedArticleQuantityForLineItem',
  ) => {
    const { request } = call;
    const forLine = operation === 'UpdateAcceptedArticleQuantityForLineItem';
    const difference = readDifference(request);
    const order = await reader.resolve(
      readReference(
        request,
        'ArticleAcceptingContainerId',
        'ArticleAcceptingContainerNumber',
      ),
      target,
      difference.isNegative() ? 'reverse' : 'write',
    );
    const lineId = forLine
      ? readString(request, 'ArticleAcceptingLineItemId')?.trim()
      : undefined;
    if (forLine && !lineId) {
      throw new BadRequestError('ArticleAcceptingLineItemId is required');
    }
    const touched = await writer.accept(
      {
        operation,
        order,
        lineId: lineId ?? null,
        articleNumber: readString(request, 'ArticleNumber'),
        lineIds: stringList(request, 'ArticleAcceptingLineItemIds'),
        difference,
      },
      {
        userId: userOf(call),
        installationRowId: call.context.installationRowId,
      },
      target,
    );
    const view = await reader.load(order.id, target);
    const line = view.lines.find((l) => l.id === touched);
    if (!line) {
      throw new BadRequestError('Purchase order line not found');
    }
    return { view, line, texts: await textsOf(call) };
  };

  return [
    {
      operation: 'GetArticleAcceptingContainers',
      handle: (call) =>
        inSite(call, async (target) => {
          const texts = await textsOf(call);
          const orders = await reader.containers(
            target,
            readString(call.request, 'Filter'),
          );
          return [
            serializeGroup(
              'ArticleAcceptingContainers',
              orders.map((o) => serializeAcceptingContainer(o, texts)),
            ),
          ];
        }),
    },
    {
      operation: 'GetArticleAcceptingContainerSummaries',
      handle: (call) =>
        inSite(call, async (target) => {
          const status = readString(call.request, 'Status')?.trim();
          const known = STATUSES.find((s) => s === status);
          if (!known) {
            throw new BadRequestError('Status is not supported');
          }
          const texts = await textsOf(call);
          const orders = await reader.summaries(target, known);
          return [
            serializeGroup(
              'ArticleAcceptingContainerSummaries',
              orders.map((o) => serializeAcceptingSummary(o, texts)),
            ),
          ];
        }),
    },
    {
      operation: 'InitArticleAcceptingContainer',
      handle: (call) =>
        inSite(call, async (target) => {
          const order = await reader.resolve(
            readReference(call.request, 'Id', 'Number'),
            target,
            'read',
          );
          return [
            serializeAcceptingContainer(
              await reader.load(order.id, target),
              await textsOf(call),
            ),
          ];
        }),
    },
    {
      operation: 'UpdateAcceptedArticleQuantity',
      handle: (call) =>
        inSite(call, async (target) => {
          const { view, line, texts } = await update(
            call,
            target,
            'UpdateAcceptedArticleQuantity',
          );
          // The article's other lines go along: the scanner shows all totals of that article.
          const related = view.lines.filter(
            (l) => l.sku === line.sku || l.id === line.id,
          );
          return [
            serializeAcceptingLine('LineItem', line, texts),
            serializeGroup(
              'ArticleAcceptingLineItems',
              related.map((l) =>
                serializeAcceptingLine('ArticleAcceptingLineItem', l, texts),
              ),
            ),
            serializeGroup(
              'AcceptingRecords',
              related.map(serializeAcceptingRecord),
            ),
          ];
        }),
    },
    {
      operation: 'UpdateAcceptedArticleQuantityForLineItem',
      handle: (call) =>
        inSite(call, async (target) => {
          const { line, texts } = await update(
            call,
            target,
            'UpdateAcceptedArticleQuantityForLineItem',
          );
          return [
            serializeAcceptingLine('ArticleAcceptingLineItem', line, texts),
            serializeGroup('RelatedLineItems', []),
            serializeGroup('AcceptingRecords', [
              serializeAcceptingRecord(line),
            ]),
          ];
        }),
    },
    {
      operation: 'FinishArticleAcceptingContainer',
      handle: (call) =>
        inSite(call, async (target) => {
          // A successful no-op: the order's status already follows from its quantities.
          await reader.resolve(
            readReference(call.request, 'Id', 'Number'),
            target,
            'read',
          );
          return [];
        }),
    },
  ];
}
