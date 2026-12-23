import type { PrismaService } from '../../prisma/prisma.service.js';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import { loadAccountingExportCandidates } from './accounting-export-candidates.js';
import { isLeftOutOfExport } from './accounting-export-left-out.js';
import { readExportSiteIds } from './accounting-export-summary.mapper.js';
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

type ManifestEntry = AccountingExportDocumentRef & { snapshotHash?: string };

export type AccountingExportRunForChanges = {
  id: string;
  legal_entity_id: string;
  date_from: Date;
  date_to: Date;
  document_manifest: unknown;
  site_ids: unknown;
};

/** The stored manifest; anything that is not a document entry is skipped. */
export function readManifest(value: unknown): ManifestEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (entry): entry is ManifestEntry =>
      typeof (entry as ManifestEntry | null)?.id === 'string' &&
      typeof (entry as ManifestEntry).kind === 'string',
  );
}

export function manifestKey(document: {
  kind: AccountingExportDocumentKind;
  id: string;
}): string {
  return `${document.kind}:${document.id}`;
}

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
        !exportedKeys.has(manifestKey(candidate)) &&
        !isLeftOutOfExport(candidate) &&
        (candidate.siteId === '' || authorizedSiteIds.has(candidate.siteId)),
    )
    .map(toRef);

  return changes;
}

async function loadPeriodCandidates(
  prisma: PrismaService,
  tenantId: string,
  run: AccountingExportRunForChanges,
  authorizedSiteIds: Set<string>,
) {
  const profile = await prisma.legalEntityAccountingProfile.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: run.legal_entity_id },
    select: { profile_code: true, serializer_params: true },
  });
  return loadAccountingExportCandidates(
    prisma,
    tenantId,
    run.legal_entity_id,
    run.date_from,
    run.date_to,
    allocationRulesForProfile(
      profile?.profile_code ?? null,
      profile?.serializer_params,
    ),
    authorizedSiteIds,
  );
}

/**
 * Changes per run id. A run with a site the user does not cover gets no entry.
 * Runs of the same entity and period share one candidate load.
 */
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
  const loads = new Map<string, Promise<AccountingExportCandidate[]>>();

  for (const run of runs) {
    const covered = readExportSiteIds(run.site_ids).every((siteId) =>
      authorizedSiteIds.has(siteId),
    );
    if (!covered) {
      continue;
    }
    const key = [
      run.legal_entity_id,
      run.date_from.toISOString(),
      run.date_to.toISOString(),
    ].join('|');
    let load = loads.get(key);
    if (!load) {
      load = loadPeriodCandidates(prisma, tenantId, run, authorizedSiteIds);
      loads.set(key, load);
    }
    result.set(
      run.id,
      diffExportManifest(run.document_manifest, await load, authorizedSiteIds),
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
