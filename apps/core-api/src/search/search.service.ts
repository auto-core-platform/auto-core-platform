import { Inject, Injectable, Logger } from '@nestjs/common';
import { Readable } from 'node:stream';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  SEARCH_DEFAULT_LIMIT,
  type SearchQueryDto,
} from './dto/search-query.dto.js';
import type {
  SearchGroupDto,
  SearchResponseDto,
} from './dto/search-response.dto.js';
import { parseSearchQuery } from './search-query.parser.js';
import {
  SEARCH_PROVIDERS,
  type SearchContext,
  type SearchProvider,
  type SearchResult,
  type SiteScope,
} from './search.types.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { customRoleMayRead } from './provider-read-roles.js';

const NO_SITES: SiteScope = { activeSiteId: null, siteIds: [] };
const PROVIDER_TIMEOUT_MS = 2500;

class SearchProviderTimeoutError extends Error {}

/** Active-site hits first, deactivated records last, then by score; the sort is stable so provider order breaks ties. */
function compareResults(activeSiteId: string | null) {
  const siteRank = (result: SearchResult) =>
    activeSiteId && result.siteId && result.siteId !== activeSiteId ? 1 : 0;
  const inactiveRank = (result: SearchResult) => (result.inactive ? 1 : 0);
  return (a: SearchResult, b: SearchResult) =>
    siteRank(a) - siteRank(b) ||
    inactiveRank(a) - inactiveRank(b) ||
    b.score - a.score;
}

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    @Inject(SEARCH_PROVIDERS) private readonly providers: SearchProvider[],
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async search(dto: SearchQueryDto): Promise<SearchResponseDto> {
    return { groups: await Promise.all(await this.startProviders(dto)) };
  }

  async stream(dto: SearchQueryDto): Promise<Readable> {
    const groups = await this.startProviders(dto);
    return Readable.from(streamGroups(groups), { objectMode: false });
  }

  private async startProviders(
    dto: SearchQueryDto,
  ): Promise<Promise<SearchGroupDto>[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const user = this.tenantContext.getAuthenticatedUser();
    const role = user?.role ?? '';
    const selected = this.selectProviders(role, dto.types);
    let siteScope: Promise<SiteScope> | undefined;
    const ctx: SearchContext = {
      tenantId,
      role,
      authUser: user ? { userId: user.userId, email: user.email } : null,
      query: parseSearchQuery(dto.q),
      limit: dto.limit ?? SEARCH_DEFAULT_LIMIT,
      lang: dto.lang ?? 'de',
      getSiteScope: () => (siteScope ??= this.resolveSiteScope()),
    };
    return selected.map((provider) => this.runProvider(provider, ctx));
  }

  /** The role check lives here, not in the providers, so a provider cannot forget it. */
  private selectProviders(
    role: string,
    types: SearchQueryDto['types'],
  ): SearchProvider[] {
    return this.providers.filter(
      (provider) =>
        (provider.allowedRoles.includes(role) ||
          customRoleMayRead(
            provider.type,
            TenantContextStorage.getCustomRolePermissions(),
          )) &&
        (!types || types.includes(provider.type)),
    );
  }

  /** Fails closed: without a resolvable scope, site-scoped providers see no site. */
  private async resolveSiteScope(): Promise<SiteScope> {
    try {
      const [site, siteIds] = await Promise.all([
        this.siteContext.tryGetSite(),
        this.siteContext.listAuthorizedSiteIds(),
      ]);
      return { activeSiteId: site?.id ?? null, siteIds };
    } catch (error) {
      this.logger.warn(`site scope unavailable error=${errorName(error)}`);
      return NO_SITES;
    }
  }

  private async runProvider(
    provider: SearchProvider,
    ctx: SearchContext,
  ): Promise<SearchGroupDto> {
    const startedAt = performance.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new SearchProviderTimeoutError()),
        PROVIDER_TIMEOUT_MS,
      );
    });
    let outcome = 'ok';
    try {
      const results = await Promise.race([
        rankedResults(provider, ctx),
        deadline,
      ]);
      return { type: provider.type, results };
    } catch (error) {
      outcome =
        error instanceof SearchProviderTimeoutError ? 'timeout' : 'failed';
      // Never log the query, names or titles: type and error class only.
      this.logger.warn(
        `search provider failed type=${provider.type} error=${errorName(error)}`,
      );
      return { type: provider.type, results: [], error: 'unavailable' };
    } finally {
      clearTimeout(timer);
      const durationMs = Math.round(performance.now() - startedAt);
      this.logger.log(
        `search provider timing type=${provider.type} outcome=${outcome} durationMs=${durationMs}`,
      );
    }
  }
}

async function rankedResults(
  provider: SearchProvider,
  ctx: SearchContext,
): Promise<SearchResult[]> {
  const results = await provider.search(ctx);
  const activeSiteId = results.some((result) => result.siteId)
    ? (await ctx.getSiteScope()).activeSiteId
    : null;
  return [...results].sort(compareResults(activeSiteId)).slice(0, ctx.limit);
}

async function* streamGroups(groups: Promise<SearchGroupDto>[]) {
  const pending = new Map(
    groups.map((task, index) => [
      index,
      task.then((group) => ({ index, group })),
    ]),
  );
  while (pending.size) {
    const { index, group } = await Promise.race(pending.values());
    pending.delete(index);
    yield `${JSON.stringify(group)}\n`;
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.constructor.name : typeof error;
}
