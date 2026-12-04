import { Injectable } from '@nestjs/common';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import {
  cappedCreditNoteListCount,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import {
  CREDIT_NOTE_CURSOR_ENDPOINT,
  assertNoCreditNoteOffsetParams,
  buildCreditNoteListWhere,
  creditNoteListFilterContext,
  resolveCreditNoteCursorLimit,
  resolveCreditNoteCursorSort,
  type CreditNoteCursorQuery,
} from './credit-note-list-cursor.js';
import { CreditNotesService } from './credit-notes.service.js';

/**
 * Cursor list and capped count of the credit note list (ADR-0035), both behind the Scope Context
 * (ADR-0038). The offset list stays in {@link CreditNotesService.list}.
 */
@Injectable()
export class CreditNoteListService {
  constructor(
    private readonly scopeContext: ScopeContextSnapshotService,
    private readonly creditNotes: CreditNotesService,
  ) {}

  findAllWithCursor(
    query: CreditNoteCursorQuery,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext
      .read(
        scopeContextHeader,
        { id: 'CreditNotesController.list' },
        ({ tx, tenantId, siteId, scopeContextDigest }) => {
          assertNoCreditNoteOffsetParams(query);
          const { field, direction, config } = resolveCreditNoteCursorSort(
            query.sortField,
            query.sortDirection,
          );
          return fetchKeysetListPage(
            {
              endpoint: CREDIT_NOTE_CURSOR_ENDPOINT,
              tenantId,
              siteId,
              scopeContextDigest,
              filterHashInput: creditNoteListFilterContext(query),
              sortField: field,
              sortDirection: direction,
              sortConfig: config,
              cursor: query.cursor,
              limit: resolveCreditNoteCursorLimit(query.limit),
              baseWhere: buildCreditNoteListWhere(tenantId, siteId, query),
            },
            {
              findMany: (where, orderBy, take) =>
                tx.creditNote.findMany({
                  where: {
                    AND: [where, { tenant_id: tenantId, site_id: siteId }],
                  },
                  include: { items: true },
                  orderBy,
                  take,
                }),
              mapRow: (row) => row,
              readSortValue: (row, prismaField) =>
                row[prismaField as keyof typeof row],
            },
          ).then((page) => ({ tenantId, siteId, page }));
        },
      )
      .then(async ({ tenantId, siteId, page }) => ({
        data: await this.creditNotes.serializeListRows(
          tenantId,
          siteId,
          page.data,
        ),
        meta: page.meta,
      }));
  }

  /** Same resolver as the list, no keyset and no sort (ADR-0035 §5). */
  cappedListCount(
    query: Pick<CreditNoteCursorQuery, 'search' | 'originalInvoiceId'>,
    scopeContextHeader: string | undefined,
  ) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'CreditNotesController.cappedCount' },
      ({ tx, tenantId, siteId }) =>
        cappedCreditNoteListCount(
          tx,
          buildCreditNoteListWhere(tenantId, siteId, query),
        ),
    );
  }
}
