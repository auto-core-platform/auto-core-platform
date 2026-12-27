import type { PrismaService } from '../../prisma/prisma.service.js';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import { loadAccountingExportCandidates } from './accounting-export-candidates.js';
import { isLeftOutOfExport } from './accounting-export-left-out.js';
import { manifestKey, readManifest } from './accounting-export-manifest.js';
import { readExportSiteIds } from './accounting-export-summary.mapper.js';
import { REVERSAL_SUFFIX } from './accounting-export-write-off-ids.js';
import type {
  AccountingExportCandidate,
  AccountingExportDocumentKind,
} from './accounting-export.types.js';

export type AccountingExportDocumentRef = {
  id: string;
  kind: AccountingExportDocumentKind;
  number: string | null;
  date: string;
};

/** What differs today from the documents one run wrote into its file (AUT-2888). */
export type AccountingExportChanges = {
  added: AccountingExportDocumentRef[];
  changed: AccountingExportDocumentRef[];
  cancelled: AccountingExportDocumentRef[];
};

export type AccountingExportRunForChanges = {
  id: string;
  legal_entity_id: string;
  date_from: Date;
  date_to: Date;
  document_manifest: unknown;
  site_ids: unknown;
  withdrawn_at?: Date | null;
};

function toRef(document: AccountingExportDocumentRef) {
  return {
    id: document.id,
    kind: document.kind,
    number: document.number,
    date: document.date,
  };
}

// A cancelled sales invoice stays a candidate with this blocker; other cancelled
// documents are no longer loaded at all.
function isCancelled(candidate: AccountingExportCandidate): boolean {
  return candidate.blockers.some(
    (blocker) => blocker.code === 'CANCELLED_DOCUMENT',
  );
}

// The counter booking of a cancelled document is already named under "cancelled".
function isCounterOfListed(
  candidate: AccountingExportCandidate,
  exportedKeys: ReadonlySet<string>,
): boolean {
  if (candidate.kind !== 'INVOICE' && candidate.kind !== 'PURCHASE_INVOICE') {
    return false;
  }
  const id = candidate.id.replace(REVERSAL_SUFFIX, '');
  return (
    id !== candidate.id && exportedKeys.has(manifestKey({ ...candidate, id }))
  );
}

/**
 * Compares a run's manifest with the candidates of the same entity and period.
 * `authorizedSiteIds` limits which new documents are named.
 */
export function diffExportManifest(
  manifest: unknown,
  candidates: readonly AccountingExportCandidate[],
  authorizedSiteIds: ReadonlySet<string>,
): AccountingExportChanges {
  const exported = readManifest(manifest);
  const current = new Map(
    candidates.map((candidate) => [manifestKey(candidate), candidate]),
  );
  const exportedKeys = new Set(exported.map(manifestKey));
  const changes: AccountingExportChanges = {
    added: [],
    changed: [],
    cancelled: [],
  };

  for (const entry of exported) {
    const candidate = current.get(manifestKey(entry));
    // AUT-4672: a cancellation whose counter booking was delivered is dealt with.
    if (
      current.get(
        manifestKey({ ...entry, id: `${entry.id}${REVERSAL_SUFFIX}` }),
      )?.alreadyExported
    ) {
      continue;
    }
    if (!candidate || isCancelled(candidate)) {
      changes.cancelled.push(toRef(entry));
    } else if (
      entry.snapshotHash &&
      entry.snapshotHash !== candidate.snapshotHash
    ) {
      changes.changed.push(toRef(candidate));
    }
  }

  changes.added = candidates
    .filter(
      (candidate) =>
        // AUT-4672: a file holds only what is new, so "new" means in no file at all.
        !candidate.alreadyExported &&
        !exportedKeys.has(manifestKey(candidate)) &&
        !isCounterOfListed(candidate, exportedKeys) &&
        !isLeftOutOfExport(candidate) &&
        (candidate.siteId === '' || authorizedSiteIds.has(candidate.siteId)),
    )
    .map(toRef);

  return changes;
}

type ProfileRow = {
  legal_entity_id: string;
  profile_code: string | null;
  serializer_params: unknown;
};

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * One candidate load per legal entity, over the span of all its runs, so that
 * the number of queries does not grow with the number of listed periods.
 */
async function loadEntityCandidates(
  prisma: PrismaService,
  tenantId: string,
  runs: readonly AccountingExportRunForChanges[],
  authorizedSiteIds: Set<string>,
): Promise<Map<string, AccountingExportCandidate[]>> {
  const spans = new Map<string, { from: Date; to: Date }>();
  for (const run of runs) {
    const span = spans.get(run.legal_entity_id);
    spans.set(run.legal_entity_id, {
      from: span && span.from < run.date_from ? span.from : run.date_from,
      to: span && span.to > run.date_to ? span.to : run.date_to,
    });
  }
  const profiles: ProfileRow[] =
    await prisma.legalEntityAccountingProfile.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: { in: [...spans.keys()] },
      },
      select: {
        legal_entity_id: true,
        profile_code: true,
        serializer_params: true,
      },
    });
  const loaded = await Promise.all(
    [...spans].map(async ([legalEntityId, span]) => {
      const profile = profiles.find(
        (row) => row.legal_entity_id === legalEntityId,
      );
      const candidates = await loadAccountingExportCandidates(
        prisma,
        tenantId,
        legalEntityId,
        span.from,
        span.to,
        allocationRulesForProfile(
          profile?.profile_code ?? null,
          profile?.serializer_params,
        ),
        authorizedSiteIds,
      );
      return [legalEntityId, candidates] as const;
    }),
  );
  return new Map(loaded);
}

/** Changes per run id. A run with a site the user does not cover gets no entry. */
export async function loadAccountingExportChanges(
  prisma: PrismaService,
  tenantId: string,
  userId: string,
  runs: readonly AccountingExportRunForChanges[],
): Promise<Map<string, AccountingExportChanges>> {
  const result = new Map<string, AccountingExportChanges>();
  if (runs.length === 0) {
    return result;
  }
  const memberships = await prisma.siteMembership.findMany({
    where: { tenant_id: tenantId, user_id: userId, is_active: true },
    select: { site_id: true },
  });
  const authorizedSiteIds = new Set(memberships.map((row) => row.site_id));
  const covered = runs.filter(
    (run) =>
      !run.withdrawn_at &&
      readExportSiteIds(run.site_ids).every((siteId) =>
        authorizedSiteIds.has(siteId),
      ),
  );
  if (covered.length === 0) {
    return result;
  }
  const candidates = await loadEntityCandidates(
    prisma,
    tenantId,
    covered,
    authorizedSiteIds,
  );

  for (const run of covered) {
    const from = isoDay(run.date_from);
    const to = isoDay(run.date_to);
    const inPeriod = (candidates.get(run.legal_entity_id) ?? []).filter(
      (candidate) => {
        const day = candidate.periodDate ?? candidate.date;
        return day >= from && day <= to;
      },
    );
    result.set(
      run.id,
      diffExportManifest(run.document_manifest, inPeriod, authorizedSiteIds),
    );
  }
  return result;
}

/** Adds the changes of each overlapping run, for the second-export warning. */
export async function withOverlapChanges<T extends { id: string }>(
  prisma: PrismaService,
  tenantId: string,
  userId: string,
  overlaps: readonly T[],
) {
  if (overlaps.length === 0) {
    return [];
  }
  const runs = await prisma.accountingExport.findMany({
    where: { tenant_id: tenantId, id: { in: overlaps.map((run) => run.id) } },
    select: {
      id: true,
      legal_entity_id: true,
      date_from: true,
      date_to: true,
      document_manifest: true,
      site_ids: true,
      withdrawn_at: true,
    },
  });
  const changes = await loadAccountingExportChanges(
    prisma,
    tenantId,
    userId,
    runs,
  );
  return overlaps.map((overlap) => ({
    ...overlap,
    changesSinceRun: changes.get(overlap.id) ?? null,
  }));
}
