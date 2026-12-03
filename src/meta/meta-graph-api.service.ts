import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  idsFromGranularScopes,
  parseGranularScopes,
} from './meta-granular-scopes';
import { resolveMetaAppId } from './meta-oauth.util';

export type MetaLeadField = {
  name: string;
  values: string[];
};

export type MetaLeadPayload = {
  id: string;
  created_time?: string;
  ad_id?: string;
  form_id?: string;
  platform?: string;
  field_data?: MetaLeadField[];
};

export type MetaLeadgenForm = {
  id: string;
  name?: string;
  status?: string;
};

export type MetaAdAttribution = {
  campaignId: string | null;
  campaignName: string | null;
  adId: string | null;
  adName: string | null;
  formId: string | null;
  formName: string | null;
  costPerLead: number | null;
  costCurrency: string;
};

const GRAPH_TIMEOUT_MS = 15_000;
const MAX_PAGES = 25;
const PAGE_SIZE = 100;

type GraphPaging = { cursors?: { after?: string }; next?: string };
type GraphConn<T> = { data?: T[]; paging?: GraphPaging };
type GraphNamed = { id?: string; name?: string; access_token?: string };
type GraphAd = { id?: string; name?: string; account_id?: string };
type GraphBusiness = GraphNamed & {
  owned_pages?: GraphConn<GraphNamed>;
  client_pages?: GraphConn<GraphNamed>;
  owned_ad_accounts?: GraphConn<GraphAd>;
  client_ad_accounts?: GraphConn<GraphAd>;
};

@Injectable()
export class MetaGraphApiService {
  private readonly logger = new Logger(MetaGraphApiService.name);

  constructor(private readonly config: ConfigService) {}

  async fetchLead(
    leadgenId: string,
    pageAccessToken: string,
  ): Promise<MetaLeadPayload> {
    if (!pageAccessToken) {
      throw new ServiceUnavailableException(
        'Page access token Meta não configurado para este tenant.',
      );
    }

    const version =
      this.config.get<string>('META_GRAPH_API_VERSION') ?? 'v22.0';
    const url = new URL(
      `https://graph.facebook.com/${version}/${encodeURIComponent(leadgenId)}`,
    );
    url.searchParams.set(
      'fields',
      'created_time,ad_id,form_id,platform,field_data',
    );
    url.searchParams.set('access_token', pageAccessToken);

    this.logger.log(
      `Buscando lead na Graph API leadgen_id=${leadgenId} version=${version}`,
    );

    let response: Response;
    try {
      response = await fetch(url, {
        signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
      });
    } catch (error) {
      const timedOut =
        error instanceof Error &&
        (error.name === 'TimeoutError' || error.name === 'AbortError');
      this.logger.error(
        `Falha de rede ao buscar leadgen ${leadgenId}: ${timedOut ? 'timeout' : 'fetch_error'}`,
      );
      throw new Error(
        timedOut
          ? 'Meta Graph API: timeout ao buscar leadgen.'
          : 'Meta Graph API: falha de rede ao buscar leadgen.',
      );
    }

    const body = (await response.json()) as MetaLeadPayload & {
      error?: { message?: string; type?: string; code?: number };
    };

    if (!response.ok || body.error) {
      const code = body.error?.code;
      const message =
        body.error?.message ?? `Graph API respondeu ${response.status}`;
      this.logger.error(
        `Falha ao buscar leadgen ${leadgenId}: status=${response.status} code=${code ?? 'n/a'} message=${message}`,
      );
      throw new Error(`Meta Graph API: ${message}`);
    }

    this.logger.log(
      `Lead encontrado na Meta leadgen_id=${leadgenId} fields=${body.field_data?.length ?? 0}`,
    );
    return body;
  }

  async fetchAdAttribution(input: {
    pageAccessToken: string;
    adId?: string | null;
    campaignId?: string | null;
    formId?: string | null;
  }): Promise<MetaAdAttribution> {
    const result: MetaAdAttribution = {
      campaignId: input.campaignId?.trim() || null,
      campaignName: null,
      adId: input.adId?.trim() || null,
      adName: null,
      formId: input.formId?.trim() || null,
      formName: null,
      costPerLead: null,
      costCurrency: 'BRL',
    };
    const token = input.pageAccessToken;
    if (!token) return result;

    if (result.adId) {
      try {
        const version = this.graphVersion();
        const url = new URL(
          `https://graph.facebook.com/${version}/${encodeURIComponent(result.adId)}`,
        );
        url.searchParams.set(
          'fields',
          'id,name,campaign{id,name},adset{id,name}',
        );
        url.searchParams.set('access_token', token);
        const body = await this.graphGet<{
          id?: string;
          name?: string;
          campaign?: { id?: string; name?: string };
          error?: { message?: string; code?: number };
        }>(url);
        result.adName = body.name?.trim() || null;
        result.campaignId = body.campaign?.id?.trim() || result.campaignId;
        result.campaignName = body.campaign?.name?.trim() || null;
      } catch (err) {
        this.logger.warn(
          `Atribuição do anúncio falhou ad_id=${result.adId}: ${err instanceof Error ? err.message : err}`,
        );
      }
    }

    if (result.campaignId && !result.campaignName) {
      try {
        const version = this.graphVersion();
        const url = new URL(
          `https://graph.facebook.com/${version}/${encodeURIComponent(result.campaignId)}`,
        );
        url.searchParams.set('fields', 'id,name');
        url.searchParams.set('access_token', token);
        const body = await this.graphGet<{
          name?: string;
          error?: { message?: string; code?: number };
        }>(url);
        result.campaignName = body.name?.trim() || null;
      } catch (err) {
        this.logger.warn(
          `Nome da campanha falhou campaign_id=${result.campaignId}: ${err instanceof Error ? err.message : err}`,
        );
      }
    }

    if (result.formId) {
      try {
        const version = this.graphVersion();
        const url = new URL(
          `https://graph.facebook.com/${version}/${encodeURIComponent(result.formId)}`,
        );
        url.searchParams.set('fields', 'id,name');
        url.searchParams.set('access_token', token);
        const body = await this.graphGet<{
          name?: string;
          error?: { message?: string; code?: number };
        }>(url);
        result.formName = body.name?.trim() || null;
      } catch (err) {
        this.logger.warn(
          `Nome do formulário falhou form_id=${result.formId}: ${err instanceof Error ? err.message : err}`,
        );
      }
    }

    const insightId = result.campaignId || result.adId;
    if (insightId) {
      try {
        result.costPerLead = await this.fetchCostPerLead(insightId, token);
      } catch (err) {
        this.logger.warn(
          `Custo por lead falhou id=${insightId}: ${err instanceof Error ? err.message : err}`,
        );
      }
    }

    return result;
  }

  private async fetchCostPerLead(
    objectId: string,
    accessToken: string,
  ): Promise<number | null> {
    const version = this.graphVersion();
    const url = new URL(
      `https://graph.facebook.com/${version}/${encodeURIComponent(objectId)}/insights`,
    );
    url.searchParams.set(
      'fields',
      'spend,actions,cost_per_action_type,cost_per_lead',
    );
    url.searchParams.set('date_preset', 'maximum');
    url.searchParams.set('access_token', accessToken);
    const body = await this.graphGet<{
      data?: Array<{
        spend?: string;
        cost_per_lead?: string;
        actions?: Array<{ action_type?: string; value?: string }>;
        cost_per_action_type?: Array<{ action_type?: string; value?: string }>;
      }>;
      error?: { message?: string; code?: number };
    }>(url);
    const row = body.data?.[0];
    if (!row) return null;
    const preferred = [
      'lead',
      'onsite_conversion.lead_grouped',
      'offsite_conversion.fb_pixel_lead',
    ];
    for (const type of preferred) {
      const hit = row.cost_per_action_type?.find(
        (item) => item.action_type === type,
      );
      const value = Number(hit?.value);
      if (Number.isFinite(value) && value > 0) return Math.round(value * 100) / 100;
    }
    const direct = Number(row.cost_per_lead);
    if (Number.isFinite(direct) && direct > 0) {
      return Math.round(direct * 100) / 100;
    }
    const spend = Number(row.spend);
    const leads = Number(
      row.actions?.find((item) => preferred.includes(item.action_type ?? ''))
        ?.value,
    );
    if (Number.isFinite(spend) && spend > 0 && Number.isFinite(leads) && leads > 0) {
      return Math.round((spend / leads) * 100) / 100;
    }
    return null;
  }

  async listLeadgenForms(
    pageId: string,
    pageAccessToken: string,
  ): Promise<MetaLeadgenForm[]> {
    const path = `${encodeURIComponent(pageId)}/leadgen_forms`;
    const filtering = JSON.stringify([
      {
        field: 'status',
        operator: 'IN',
        value: ['ACTIVE', 'ARCHIVED', 'DRAFT'],
      },
    ]);
    const withStatus = await this.collectPagesSafe<MetaLeadgenForm>(
      path,
      'id,name,status',
      pageAccessToken,
      { filtering },
    );
    const unfiltered = withStatus.length
      ? []
      : await this.collectPages<MetaLeadgenForm>(
          path,
          'id,name,status',
          pageAccessToken,
        );
    const byId = new Map<string, MetaLeadgenForm>();
    for (const row of [...withStatus, ...unfiltered]) {
      if (row.id) byId.set(row.id, row);
    }
    const rows = [...byId.values()];
    this.logger.log(
      `Formulários Lead Ads na Página page_id=${pageId} count=${rows.length} status=${rows
        .map((row) => row.status ?? 'n/a')
        .join(',')}`,
    );
    return rows;
  }

  async exchangeCodeForUserToken(
    code: string,
    redirectUri: string,
  ): Promise<{ accessToken: string; expiresIn?: number }> {
    const version = this.graphVersion();
    const url = new URL(
      `https://graph.facebook.com/${version}/oauth/access_token`,
    );
    url.searchParams.set('client_id', this.appId());
    url.searchParams.set('client_secret', this.appSecret());
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('code', code);
    const body = await this.graphGet<{
      access_token?: string;
      expires_in?: number;
      error?: { message?: string; code?: number };
    }>(url);
    if (!body.access_token) {
      throw new Error('Meta OAuth: a Meta não devolveu access_token.');
    }
    return { accessToken: body.access_token, expiresIn: body.expires_in };
  }

  async exchangeLongLivedUserToken(shortLivedToken: string): Promise<{
    accessToken: string;
    expiresIn?: number;
  }> {
    const version = this.graphVersion();
    const url = new URL(
      `https://graph.facebook.com/${version}/oauth/access_token`,
    );
    url.searchParams.set('grant_type', 'fb_exchange_token');
    url.searchParams.set('client_id', this.appId());
    url.searchParams.set('client_secret', this.appSecret());
    url.searchParams.set('fb_exchange_token', shortLivedToken);
    const body = await this.graphGet<{
      access_token?: string;
      expires_in?: number;
      error?: { message?: string; code?: number };
    }>(url);
    if (!body.access_token) {
      throw new Error('Meta OAuth: falha ao obter token longo.');
    }
    return { accessToken: body.access_token, expiresIn: body.expires_in };
  }

  async listUserPages(userAccessToken: string): Promise<
    Array<{ id: string; name: string; access_token: string }>
  > {
    const catalog = await this.loadAssetCatalog(userAccessToken);
    const pages: Array<{ id: string; name: string; access_token: string }> = [];
    for (const row of catalog.pages.values()) {
      let token = row.access_token;
      if (!token) {
        token = await this.fetchPageAccessToken(row.id, userAccessToken);
      }
      pages.push({
        id: row.id,
        name: row.name,
        access_token: token ?? '',
      });
    }
    this.logger.log(
      `Páginas Meta catalog=${catalog.pages.size} utilizáveis=${pages.length} ads=${catalog.ads.size}`,
    );
    return pages;
  }

  async listAdAccounts(userAccessToken: string): Promise<
    Array<{ id: string; name: string }>
  > {
    const catalog = await this.loadAssetCatalog(userAccessToken);
    return [...catalog.ads.values()];
  }

  private async loadAssetCatalog(userAccessToken: string): Promise<{
    pages: Map<string, { id: string; name: string; access_token?: string }>;
    ads: Map<string, { id: string; name: string }>;
  }> {
    const pages = new Map<
      string,
      { id: string; name: string; access_token?: string }
    >();
    const ads = new Map<string, { id: string; name: string }>();
    const addPage = (row?: GraphNamed) => {
      if (!row?.id) return;
      const prev = pages.get(row.id);
      pages.set(row.id, {
        id: row.id,
        name: row.name ?? prev?.name ?? row.id,
        access_token: row.access_token || prev?.access_token,
      });
    };
    const addAd = (row?: GraphAd) => {
      if (!row?.id) return;
      ads.set(row.id, { id: row.id, name: row.name ?? row.id });
    };

    const granted = await this.fetchAssetsFromDebugToken(userAccessToken);
    for (const row of granted.pages) addPage(row);
    for (const row of granted.ads) addAd(row);
    await Promise.all(
      granted.businessIds.flatMap((businessId) => {
        const id = encodeURIComponent(businessId);
        return [
          this.collectPagesSafe<GraphNamed>(
            `${id}/owned_pages`,
            'id,name,access_token',
            userAccessToken,
          ).then((rows) => rows.forEach(addPage)),
          this.collectPagesSafe<GraphNamed>(
            `${id}/client_pages`,
            'id,name,access_token',
            userAccessToken,
          ).then((rows) => rows.forEach(addPage)),
          this.collectPagesSafe<GraphAd>(
            `${id}/owned_ad_accounts`,
            'id,name',
            userAccessToken,
          ).then((rows) => rows.forEach(addAd)),
          this.collectPagesSafe<GraphAd>(
            `${id}/client_ad_accounts`,
            'id,name',
            userAccessToken,
          ).then((rows) => rows.forEach(addAd)),
        ];
      }),
    );

    const nested = await this.fetchMeBusinessCatalog(userAccessToken);
    for (const row of nested.pages) addPage(row);
    for (const row of nested.ads) addAd(row);

    const [
      accounts,
      assigned,
      promotable,
      adAccounts,
      businesses,
    ] = await Promise.all([
      this.collectPagesSafe<GraphNamed>(
        'me/accounts',
        'id,name,access_token',
        userAccessToken,
      ),
      this.collectPagesSafe<GraphNamed>(
        'me/assigned_pages',
        'id,name',
        userAccessToken,
      ),
      this.collectPagesSafe<GraphNamed>(
        'me/promotable_pages',
        'id,name,access_token',
        userAccessToken,
      ),
      this.collectPagesSafe<GraphAd>(
        'me/adaccounts',
        'id,name,account_id',
        userAccessToken,
      ),
      this.collectPagesSafe<GraphNamed>(
        'me/businesses',
        'id,name',
        userAccessToken,
      ),
    ]);
    this.logger.log(
      `me/accounts=${accounts.length} assigned=${assigned.length} promotable=${promotable.length} adaccounts=${adAccounts.length} businesses=${businesses.length}`,
    );
    for (const row of accounts) addPage(row);
    for (const row of assigned) addPage(row);
    for (const row of promotable) addPage(row);
    for (const row of adAccounts) addAd(row);

    await Promise.all(
      [...ads.values()].map((account) =>
        this.collectPagesSafe<GraphNamed>(
          `${encodeURIComponent(account.id)}/promote_pages`,
          'id,name,access_token',
          userAccessToken,
        ).then((rows) => rows.forEach(addPage)),
      ),
    );

    await Promise.all(
      businesses.flatMap((business) => {
        if (!business.id) return [];
        const id = encodeURIComponent(business.id);
        return [
          this.collectPagesSafe<GraphNamed>(
            `${id}/owned_pages`,
            'id,name,access_token',
            userAccessToken,
          ).then((rows) => rows.forEach(addPage)),
          this.collectPagesSafe<GraphNamed>(
            `${id}/client_pages`,
            'id,name,access_token',
            userAccessToken,
          ).then((rows) => rows.forEach(addPage)),
          this.collectPagesSafe<GraphAd>(
            `${id}/owned_ad_accounts`,
            'id,name',
            userAccessToken,
          ).then((rows) => rows.forEach(addAd)),
          this.collectPagesSafe<GraphAd>(
            `${id}/client_ad_accounts`,
            'id,name',
            userAccessToken,
          ).then((rows) => rows.forEach(addAd)),
        ];
      }),
    );

    return { pages, ads };
  }

  private async fetchAssetsFromDebugToken(userAccessToken: string): Promise<{
    pages: GraphNamed[];
    ads: GraphAd[];
    businessIds: string[];
  }> {
    const version = this.graphVersion();
    const url = new URL(`https://graph.facebook.com/${version}/debug_token`);
    url.searchParams.set('input_token', userAccessToken);
    url.searchParams.set(
      'access_token',
      `${this.appId()}|${this.appSecret()}`,
    );
    const pages: GraphNamed[] = [];
    const ads: GraphAd[] = [];
    let businessIds: string[] = [];
    try {
      const body = await this.graphGet<{
        data?: {
          is_valid?: boolean;
          scopes?: string[];
          granular_scopes?: unknown;
          data?: { granular_scopes?: unknown };
        };
        error?: { message?: string; code?: number };
      }>(url);
      const nestedData = body.data;
      const granular = parseGranularScopes(
        nestedData?.granular_scopes ?? nestedData?.data?.granular_scopes,
      );
      const extracted = idsFromGranularScopes(granular);
      const pageIds = extracted.pageIds;
      const adAccountIds = extracted.adAccountIds;
      businessIds = extracted.businessIds;
      this.logger.log(
        `debug_token válido=${body.data?.is_valid ?? false} pages=${pageIds.length} ads=${adAccountIds.length} businesses=${businessIds.length} scopes=${(body.data?.scopes ?? []).join(',')} granular=${JSON.stringify(granular)}`,
      );
      const fetchedPages = await Promise.all(
        pageIds.map((id) => this.fetchPageDetails(id, userAccessToken)),
      );
      for (const row of fetchedPages) {
        if (row) pages.push(row);
      }
      const fetchedAds = await Promise.all(
        adAccountIds.map((id) => this.fetchAdAccountDetails(id, userAccessToken)),
      );
      for (const row of fetchedAds) {
        if (row) ads.push(row);
      }
    } catch (err) {
      this.logger.warn(
        `debug_token falhou: ${err instanceof Error ? err.message : err}`,
      );
    }
    return { pages, ads, businessIds };
  }

  private async fetchPageDetails(
    pageId: string,
    userAccessToken: string,
  ): Promise<GraphNamed | undefined> {
    const version = this.graphVersion();
    const url = new URL(
      `https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}`,
    );
    url.searchParams.set('fields', 'id,name,access_token');
    url.searchParams.set('access_token', userAccessToken);
    try {
      const body = await this.graphGet<GraphNamed & {
        error?: { message?: string; code?: number };
      }>(url);
      if (!body.id) return { id: pageId, name: pageId };
      return body;
    } catch (err) {
      this.logger.warn(
        `Página concedida sem detalhe page_id=${pageId}: ${err instanceof Error ? err.message : err}`,
      );
      return { id: pageId, name: pageId };
    }
  }

  private async fetchAdAccountDetails(
    adAccountId: string,
    userAccessToken: string,
  ): Promise<GraphAd | undefined> {
    const version = this.graphVersion();
    const url = new URL(
      `https://graph.facebook.com/${version}/${encodeURIComponent(adAccountId)}`,
    );
    url.searchParams.set('fields', 'id,name');
    url.searchParams.set('access_token', userAccessToken);
    try {
      const body = await this.graphGet<GraphAd & {
        error?: { message?: string; code?: number };
      }>(url);
      if (!body.id) return { id: adAccountId, name: adAccountId };
      return body;
    } catch (err) {
      this.logger.warn(
        `Conta concedida sem detalhe ad=${adAccountId}: ${err instanceof Error ? err.message : err}`,
      );
      return { id: adAccountId, name: adAccountId };
    }
  }

  private async fetchMeBusinessCatalog(userAccessToken: string): Promise<{
    pages: GraphNamed[];
    ads: GraphAd[];
  }> {
    const version = this.graphVersion();
    const url = new URL(`https://graph.facebook.com/${version}/me`);
    url.searchParams.set(
      'fields',
      'accounts.limit(100){id,name,access_token}',
    );
    url.searchParams.set('access_token', userAccessToken);
    const pages: GraphNamed[] = [];
    const ads: GraphAd[] = [];
    try {
      const body = await this.graphGet<{
        accounts?: GraphConn<GraphNamed>;
        adaccounts?: GraphConn<GraphAd>;
        businesses?: GraphConn<GraphBusiness>;
        error?: { message?: string; code?: number };
      }>(url);
      pages.push(...(await this.flattenConn(body.accounts)));
      ads.push(...(await this.flattenConn(body.adaccounts)));
      const businesses = await this.flattenConn(body.businesses);
      for (const business of businesses) {
        pages.push(...(await this.flattenConn(business.owned_pages)));
        pages.push(...(await this.flattenConn(business.client_pages)));
        ads.push(...(await this.flattenConn(business.owned_ad_accounts)));
        ads.push(...(await this.flattenConn(business.client_ad_accounts)));
      }
    } catch (err) {
      this.logger.warn(
        `Catalog /me aninhado falhou: ${err instanceof Error ? err.message : err}`,
      );
    }
    return { pages, ads };
  }

  private async flattenConn<T>(conn?: GraphConn<T>): Promise<T[]> {
    const rows = [...(conn?.data ?? [])];
    let next = conn?.paging?.next;
    for (let i = 0; i < MAX_PAGES && next; i += 1) {
      try {
        const body = await this.graphGet<GraphConn<T> & {
          error?: { message?: string; code?: number };
        }>(new URL(next));
        rows.push(...(body.data ?? []));
        next = body.paging?.next;
      } catch (err) {
        this.logger.warn(
          `Paginação Graph falhou: ${err instanceof Error ? err.message : err}`,
        );
        break;
      }
    }
    return rows;
  }

  async resolvePage(
    userAccessToken: string,
    pageId: string,
  ): Promise<{ id: string; name: string; access_token: string } | null> {
    const id = this.parsePageId(pageId);
    if (!id) return null;
    const details = await this.fetchPageDetails(id, userAccessToken);
    const token =
      details?.access_token ||
      (await this.fetchPageAccessToken(id, userAccessToken));
    if (!token) return null;
    return {
      id: details?.id ?? id,
      name: details?.name ?? id,
      access_token: token,
    };
  }

  parsePageId(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
      const url = new URL(trimmed);
      const fromQuery = url.searchParams.get('id');
      if (fromQuery && /^\d+$/.test(fromQuery)) return fromQuery;
      const parts = url.pathname.split('/').filter(Boolean);
      const last = parts.at(-1) ?? '';
      if (/^\d+$/.test(last)) return last;
    } catch {
      /* texto simples */
    }
    const digits = trimmed.match(/^\d+$/) ? trimmed : '';
    return digits || trimmed;
  }

  private async fetchPageAccessToken(
    pageId: string,
    userAccessToken: string,
  ): Promise<string | undefined> {
    const version = this.graphVersion();
    const url = new URL(
      `https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}`,
    );
    url.searchParams.set('fields', 'access_token');
    url.searchParams.set('access_token', userAccessToken);
    try {
      const body = await this.graphGet<{
        access_token?: string;
        error?: { message?: string; code?: number };
      }>(url);
      return body.access_token;
    } catch (err) {
      this.logger.warn(
        `Sem page token page_id=${pageId}: ${err instanceof Error ? err.message : err}`,
      );
      return undefined;
    }
  }

  async subscribePageLeadgen(pageId: string, pageAccessToken: string) {
    const version = this.graphVersion();
    const url = new URL(
      `https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}/subscribed_apps`,
    );
    url.searchParams.set('subscribed_fields', 'leadgen');
    url.searchParams.set('access_token', pageAccessToken);
    await this.graphPost(url);
  }

  async unsubscribePageApp(pageId: string, pageAccessToken: string) {
    const version = this.graphVersion();
    const url = new URL(
      `https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}/subscribed_apps`,
    );
    url.searchParams.set('access_token', pageAccessToken);
    try {
      await this.graphDelete(url);
    } catch (err) {
      this.logger.warn(
        `Falha ao remover inscrição Meta page_id=${pageId}: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  async listFormLeads(
    formId: string,
    pageAccessToken: string,
  ): Promise<MetaLeadPayload[]> {
    const rows = await this.collectPages<MetaLeadPayload>(
      `${encodeURIComponent(formId)}/leads`,
      'id,created_time,ad_id,form_id,platform,field_data',
      pageAccessToken,
    );
    this.logger.log(
      `Leads na Graph API form_id=${formId} count=${rows.length}`,
    );
    return rows;
  }

  private graphVersion() {
    return this.config.get<string>('META_GRAPH_API_VERSION') ?? 'v22.0';
  }

  private appId() {
    return resolveMetaAppId(this.config);
  }

  private appSecret() {
    const value = this.config.get<string>('META_APP_SECRET')?.trim();
    if (!value) {
      throw new ServiceUnavailableException('META_APP_SECRET não configurado.');
    }
    return value;
  }

  private async collectPagesSafe<T extends { id?: string }>(
    path: string,
    fields: string,
    accessToken: string,
    extraParams?: Record<string, string>,
  ): Promise<T[]> {
    try {
      return await this.collectPages(path, fields, accessToken, extraParams);
    } catch (err) {
      this.logger.warn(
        `Graph ${path} falhou: ${err instanceof Error ? err.message : err}`,
      );
      return [];
    }
  }

  private async collectPages<T extends { id?: string }>(
    path: string,
    fields: string,
    pageAccessToken: string,
    extraParams?: Record<string, string>,
  ): Promise<T[]> {
    const version =
      this.config.get<string>('META_GRAPH_API_VERSION') ?? 'v22.0';
    const collected: T[] = [];
    let after: string | undefined;

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const url = new URL(`https://graph.facebook.com/${version}/${path}`);
      url.searchParams.set('fields', fields);
      url.searchParams.set('limit', String(PAGE_SIZE));
      url.searchParams.set('access_token', pageAccessToken);
      if (extraParams) {
        for (const [key, value] of Object.entries(extraParams)) {
          url.searchParams.set(key, value);
        }
      }
      if (after) url.searchParams.set('after', after);

      const body = await this.graphGet<{
        data?: T[];
        paging?: GraphPaging;
        error?: { message?: string; code?: number };
      }>(url);

      const batch = body.data ?? [];
      collected.push(...batch);
      const nextUrl = body.paging?.next;
      if (nextUrl) {
        const nextBody = await this.graphGet<{
          data?: T[];
          paging?: GraphPaging;
          error?: { message?: string; code?: number };
        }>(new URL(nextUrl));
        collected.push(...(nextBody.data ?? []));
        let next = nextBody.paging?.next;
        for (let extra = 0; extra < MAX_PAGES && next; extra += 1) {
          const more = await this.graphGet<{
            data?: T[];
            paging?: GraphPaging;
            error?: { message?: string; code?: number };
          }>(new URL(next));
          collected.push(...(more.data ?? []));
          next = more.paging?.next;
        }
        break;
      }
      const nextAfter = body.paging?.cursors?.after;
      if (!batch.length || !nextAfter || nextAfter === after) break;
      after = nextAfter;
    }

    return collected;
  }

  private async graphGet<T extends {
    error?: { message?: string; code?: number };
  }>(url: URL): Promise<T> {
    let response: Response;
    try {
      response = await fetch(url, {
        signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
      });
    } catch (error) {
      const timedOut =
        error instanceof Error &&
        (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new Error(
        timedOut
          ? 'Meta Graph API: timeout ao listar leads.'
          : 'Meta Graph API: falha de rede ao listar leads.',
      );
    }

    const body = (await response.json()) as T;
    if (!response.ok || body.error) {
      const message =
        body.error?.message ?? `Graph API respondeu ${response.status}`;
      this.logger.error(
        `Falha Graph API status=${response.status} code=${body.error?.code ?? 'n/a'} message=${message}`,
      );
      throw new Error(`Meta Graph API: ${message}`);
    }
    return body;
  }

  private async graphPost(url: URL): Promise<void> {
    await this.graphWrite(url, 'POST');
  }

  private async graphDelete(url: URL): Promise<void> {
    await this.graphWrite(url, 'DELETE');
  }

  private async graphWrite(url: URL, method: 'POST' | 'DELETE'): Promise<void> {
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
      });
    } catch {
      throw new Error(`Meta Graph API: falha de rede (${method}).`);
    }
    const body = (await response.json()) as {
      success?: boolean;
      error?: { message?: string; code?: number };
    };
    if (!response.ok || body.error) {
      const message =
        body.error?.message ?? `Graph API respondeu ${response.status}`;
      throw new Error(`Meta Graph API: ${message}`);
    }
  }
}
