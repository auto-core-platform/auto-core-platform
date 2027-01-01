import { Injectable, InternalServerErrorException } from '@nestjs/common';
import {
  createQueryId,
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type SelectQueryBuilder,
} from 'kysely';
import type { ReadonlyQueryCreator } from 'kysely/readonly';
import { TenantContextStorage } from '../../common/services/tenant-context.storage.js';
import { PrismaService } from '../prisma.service.js';
import type { ReadTables } from './read-db.types.js';
import {
  ReadQueryRefusedError,
  scopeSelectToTenant,
} from './tenant-read-guard.js';

export type ReadQueries = ReadonlyQueryCreator<ReadTables>;

class NoConnectionDriver extends DummyDriver {
  override acquireConnection(): Promise<never> {
    return Promise.reject(
      new ReadQueryRefusedError('run the query with ReadDbService.rows'),
    );
  }
}

/** Kysely only builds the query. It has no connection, so nothing can run past `ReadDbService.rows`. */
const queries = new Kysely<ReadTables>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new NoConnectionDriver(),
    createIntrospector: (db) => new PostgresIntrospector(db),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
}) as never as ReadQueries;

/** Read-only SQL for the few reports that Prisma cannot express (ADR-0060). */
@Injectable()
export class ReadDbService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Runs one select for the tenant of the current context. The tenant filter is added here; the site filter is
   * part of the query. `PrismaService` runs the SQL, so it uses the same connection as the other queries of the report:
   * an approved proposal creates the weekly report inside a transaction of `DryRunStorage`.
   */
  async rows<Row>(
    build: (db: ReadQueries) => SelectQueryBuilder<never, never, Row>,
  ): Promise<Row[]> {
    const tenantId = TenantContextStorage.getUser()?.tenantId;
    if (!tenantId) {
      throw new InternalServerErrorException(
        'Tenant context not initialised. A report query needs a tenant.',
      );
    }
    const query = scopeSelectToTenant(
      build(queries).toOperationNode(),
      tenantId,
    );
    const { sql, parameters } = new PostgresQueryCompiler().compileQuery(
      query,
      createQueryId(),
    );
    // eslint-disable-next-line no-restricted-syntax -- ADR-0060: the only way for reviewed report queries; the guard added tenant_id to every table, values are parameters.
    return this.prisma.$queryRawUnsafe<Row[]>(sql, ...parameters);
  }
}
