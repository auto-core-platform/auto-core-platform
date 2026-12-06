import type { PermissionId } from '../../../permissions/permission-catalogue.js';
import { BadRequestError } from '../../../common/errors/application-errors.js';
import { createIntegrationsTranslator } from '../../../common/i18n/integrations-i18n.js';
import {
  refuse,
  type ScannerOperationContext,
} from '../scanner-request-resolver.service.js';
import type { ScannerPrincipal } from '../scanner-principal.js';
import {
  inStorageSite,
  type ScannerOperationCall,
  type ScannerOperationHandler,
} from '../soap/scanner-operation-handler.js';
import type { ScannerLocaleService } from '../soap/scanner-locale.service.js';
import type { ResultFields } from '../soap/soap-response.js';
import { serializeField, serializeGroup } from '../soap/soap-response.js';
import { readString } from '../soap/soap-xml.js';
import type {
  ScannerSiteRunner,
  ScannerSiteTarget,
} from '../scanner-site-runner.service.js';
import { orderRefusal } from './order-errors.js';
import { readQuantity, readReference } from './order-input.js';
import type {
  ResolvedOrder,
  ScannerOrderReadService,
} from './order-read.service.js';
import {
  serializeCustomerOrder,
  serializeLineItem,
  serializeSummary,
  type OrderTexts,
} from './order-serializer.js';
import type { ScannerOrderWriteService } from './order-write.service.js';

const SERVICE_ORDER = 'ServiceOrder';
const SALES_ORDER = 'PartSalesOrder';

/** The permission of the web operation, by the kind of order the request names. */
type KindPermissions = Record<ResolvedOrder['kind'], PermissionId>;
const READ: KindPermissions = {
  workshop: 'workshop.order.read',
  sales: 'sales.order.read',
};
const WRITE: KindPermissions = {
  workshop: 'workshop.parts.pick',
  sales: 'sales.order.update',
};

/**
 * The customer order operations for workshop orders (`ServiceOrder`) and sales orders (`PartSalesOrder`,
 * ADR-0044 section 10). Each runs in the request's storage site. The table lets a user with either the
 * workshop or the sales permission in; once the order is known, the handler asks for the permission of its
 * kind. A user without it gets the type-3 permission error, as for any scanner operation.
 */
export function createOrderHandlers(
  runner: ScannerSiteRunner,
  reader: ScannerOrderReadService,
  writer: ScannerOrderWriteService,
  locales: ScannerLocaleService,
): ScannerOperationHandler[] {
  const inSite = inStorageSite(runner);

  const translatorOf = async (call: ScannerOperationCall) =>
    createIntegrationsTranslator(
      await locales.resolve(call.principal, readString(call.request, 'UserId')),
    );

  const textsOf = async (call: ScannerOperationCall): Promise<OrderTexts> => {
    const t = await translatorOf(call);
    return {
      noticeTitle: (article) => t('scanner.orders.awaitingTitle', { article }),
      noticeDetails: (quantity, unit) =>
        t('scanner.orders.awaitingDetails', { quantity, unit }),
      summaryTitle: () => t('scanner.orders.awaitingSummary'),
      shortTitle: (article) => t('scanner.orders.shortTitle', { article }),
      shortDetails: (quantity, unit) =>
        t('scanner.orders.shortDetails', { quantity, unit }),
      shortSummary: () => t('scanner.orders.shortSummary'),
    };
  };

  const order = async (
    call: ScannerOperationCall,
    target: ScannerSiteTarget,
    idKey: string,
    numberKey: string,
    permissions: KindPermissions,
  ) => {
    const resolved = await reader.resolve(
      readReference(call.request, idKey, numberKey),
      target,
    );
    requirePermission(call.principal, call.context, permissions[resolved.kind]);
    return resolved;
  };

  const shown = async (
    call: ScannerOperationCall,
    target: ScannerSiteTarget,
    ref: ResolvedOrder,
  ): Promise<ResultFields> => [
    serializeCustomerOrder(await reader.load(ref, target), await textsOf(call)),
  ];

  return [
    {
      operation: 'GetCustomerOrderSummaries',
      handle: (call) =>
        inSite(call, async (target) => {
          const type =
            readString(call.request, 'Type')?.trim() || SERVICE_ORDER;
          if (type !== SERVICE_ORDER && type !== SALES_ORDER) {
            throw new BadRequestError(`Unsupported order type ${type}`);
          }
          const isService = type === SERVICE_ORDER;
          requirePermission(
            call.principal,
            call.context,
            isService ? 'workshop.order.read' : 'sales.order.read',
          );
          const texts = await textsOf(call);
          const orders = isService
            ? await reader.summaries(target)
            : await reader.salesSummaries(target);
          const t = await translatorOf(call);
          return [
            serializeField('Type', type),
            serializeField(
              'DescriptiveType',
              t(
                isService
                  ? 'scanner.orders.serviceOrder'
                  : 'scanner.orders.salesOrder',
              ),
            ),
            serializeGroup(
              'CustomerOrderSummaries',
              orders.map((o) => serializeSummary(o, texts)),
            ),
          ];
        }),
    },
    {
      operation: 'GetCustomerOrder',
      handle: (call) =>
        inSite(call, async (target) => {
          const found = await order(call, target, 'Id', 'Number', READ);
          return shown(call, target, found);
        }),
    },
    {
      operation: 'InitCustomerOrder',
      handle: (call) =>
        inSite(call, async (target) => {
          const found = await order(call, target, 'Id', 'Number', WRITE);
          await writer.init(found);
          return shown(call, target, found);
        }),
    },
    {
      operation: 'UpdateCustomerOrderLineItem',
      handle: (call) =>
        inSite(call, async (target) => {
          const { request } = call;
          const found = await order(
            call,
            target,
            'CustomerOrderId',
            'CustomerOrderNumber',
            WRITE,
          );
          const result = await writer.updateLine(
            found,
            {
              lineId:
                readString(request, 'CustomerOrderLineItemId')?.trim() ||
                undefined,
              number: readString(request, 'Number')?.trim() || undefined,
              jobNumber: readString(request, 'JobNumber')?.trim() || undefined,
            },
            {
              target: readQuantity(request, 'TargetQuantity'),
              actual: readQuantity(request, 'ActualQuantity'),
            },
            target,
          );
          return [
            serializeLineItem(result.view, result.line),
            serializeGroup('RelatedLineItems', []),
          ];
        }),
    },
    {
      operation: 'DeliverAllCustomerOrderLineItems',
      handle: (call) =>
        inSite(call, async (target) => {
          const found = await order(
            call,
            target,
            'CustomerOrderId',
            'Number',
            WRITE,
          );
          await writer.deliverAll(found, target);
          return [];
        }),
    },
    {
      operation: 'FinishCustomerOrder',
      handle: (call) =>
        inSite(call, async (target) => {
          // Nothing is consumed or invoiced (ADR-0044 section 10): a fully picked sales order is completed.
          const found = await order(call, target, 'Id', 'Number', WRITE);
          await writer.finish(found, target);
          return [];
        }),
    },
    {
      operation: 'AddCustomerOrderArticleLineItem',
      handle: (call) =>
        inSite(call, async (target) => {
          const found = await order(
            call,
            target,
            'CustomerOrderId',
            'CustomerOrderNumber',
            WRITE,
          );
          throw orderRefusal(
            found.kind === 'sales' ? 'ADD_SALES_ARTICLE' : 'ADD_ARTICLE',
          );
        }),
    },
  ];
}

/** The permission of the web operation; a missing user (anonymous read) was already admitted by the resolver. */
function requirePermission(
  principal: ScannerPrincipal,
  context: ScannerOperationContext,
  permission: PermissionId,
): void {
  if (context.access && !context.access.permissions.has(permission)) {
    throw refuse(principal, 'SCANNER_PERMISSION_DENIED');
  }
}
