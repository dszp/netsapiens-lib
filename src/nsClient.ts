/**
 * Portable NetSapiens API read client — the seed of the eventual "NS API for Worker/Node"
 * library. Ported from an internal onboarding tool (its API client
 * NsClient + `src/backup/snapshot.ts` backupDomain), trimmed to the READ-ONLY routing subset the
 * resolver needs, and kept Node-free (fetch/URL only) so it runs in a Cloudflare Worker unchanged.
 *
 * `fetchDomainSnapshot()` assembles the same `Snapshot` shape the resolver already consumes, so a
 * live domain flows end-to-end: domain + token → Snapshot → resolveFlow → FlowGraph.
 *
 * This client never writes — only GET is exposed. Writes live in the separate `NsWriteClient`.
 */

import type { Rec, Snapshot } from './model.js';

export class NsApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly path: string,
    public readonly body: unknown,
    /** HTTP method — set by the write client; optional so read-client call sites stay unchanged. */
    public readonly method?: string,
  ) {
    super(message);
    this.name = 'NsApiError';
  }
}

export interface NsClientConfig {
  /** API host, e.g. "api.example.com". Base URL becomes https://{server}/ns-api/v2. */
  server: string;
  /** Bearer token (the portal user's `ns_t`, or an API key). */
  token: string;
  /** Injectable for tests / non-global fetch. */
  fetchImpl?: typeof fetch;
}

/**
 * NS API v2 client — READ-ONLY BY DESIGN.
 *
 * The ONLY method is `get()`, which hardcodes `method: 'GET'`. There is deliberately no
 * post/put/delete/patch. Keep it that way: **do not add a mutating method here.** The point of this
 * class is that holding one is proof you cannot write — a guarantee by construction, not convention,
 * and adding a single mutating method destroys it for every consumer at once.
 *
 * Writes are a separate, explicitly-imported class: `NsWriteClient` (see `nsWriteClient.ts`). New
 * write capability extends that one, never this one. `NsSubscriptionsClient` is a third client for
 * the same reason — its `DELETE` semantics differ from `NsWriteClient`'s.
 */
/**
 * Reject a `server` that isn't a bare host or `host:port`. A caller that derives `server` from
 * request input (a multi-tenant tool) would otherwise let `api.example.com@evil.example` or
 * `evil.example#…` redirect the Bearer token to another origin — `new URL('https://'+server).host`
 * is what actually gets contacted, not the string. Comparing the parsed host back to the input
 * catches an embedded `@`, `/path`, `?query`, `#frag`, or scheme; credentials are refused explicitly.
 * Host comparison is case-insensitive (URL lowercases the host; NS hostnames are case-insensitive).
 */
export function assertBareServer(server: string): string {
  const s = String(server ?? '').trim().replace(/\/+$/, '');
  let u: URL;
  try {
    u = new URL(`https://${s}`);
  } catch {
    throw new Error(`Invalid NS server "${server}": expected a bare host or host:port`);
  }
  if (u.host !== s.toLowerCase() || u.username || u.password) {
    throw new Error(`Invalid NS server "${server}": expected a bare host or host:port (no scheme, path, query, fragment, or credentials)`);
  }
  return u.host;
}

export class NsClient {
  readonly #baseUrl: string;
  readonly #token: string;
  readonly #fetchImpl: typeof fetch;

  constructor(cfg: NsClientConfig) {
    this.#baseUrl = `https://${assertBareServer(cfg.server)}/ns-api/v2`;
    this.#token = cfg.token;
    this.#fetchImpl = cfg.fetchImpl ?? fetch;
  }

  /**
   * GET a path. **A list route is read to the end automatically**: NetSapiens v2 returns only the
   * first 100 records of a list when the request carries no `limit`, and says nothing about it, so
   * `get()` pages with `limit`/`start` until a short page (see {@link readAllPages}). A caller that
   * passes its own `limit` or `start` — in `query` or in the path's query string — gets exactly the
   * one request it asked for; that is how a caller reads a single page on purpose (CDRs, a preview).
   * A detail route answers with an object, which is returned from the first request unchanged.
   */
  async get<T = unknown>(path: string, query?: Record<string, string | number>): Promise<T> {
    return readAllPages((q) => this.#getOnce(path, q), path, query) as Promise<T>;
  }

  async #getOnce(path: string, query?: Record<string, string | number>): Promise<unknown> {
    assertNoDotSegments(path);
    const url = new URL(this.#baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, String(v));

    // Call via a local, NOT `this.#fetchImpl(...)`: invoking the global fetch as a method of this
    // instance throws "Illegal invocation" in workerd (the global fetch requires a global `this`).
    const doFetch = this.#fetchImpl;
    const res = await doFetch(url.toString(), {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.#token}`, Accept: 'application/json' },
    });
    const text = await res.text();
    let parsed: unknown = text;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        /* some endpoints return empty / plain bodies */
      }
    }
    if (!res.ok) {
      // Truncate BOTH branches to 500 chars: the object branch used to JSON.stringify the whole
      // upstream body unbounded, so a consumer that logs err.message could log an arbitrarily large
      // NS response. No credential is ever in it, but size alone is a footgun.
      const detail = (typeof parsed === 'object' && parsed !== null ? JSON.stringify(parsed) : String(parsed)).slice(0, 500);
      const hint = res.status === 401 ? ' (token expired/invalid or domain out of scope)' : res.status === 403 ? ' (token lacks permission)' : '';
      throw new NsApiError(`GET ${path} → ${res.status}${hint}: ${detail}`, res.status, path, parsed);
    }
    return parsed;
  }
}

/**
 * Refuse a path that holds a `.` or `..` segment. `new URL` resolves those, and `encodeURIComponent`
 * leaves dots alone, so a user id of `..` would turn `/domains/acme/users/../cdrs` into the whole
 * domain's records: a wider request than the caller asked for, or authorized. The error does not quote
 * the path.
 */
export function assertNoDotSegments(path: string): void {
  if (/(^|[\\/])(\.|%2e){1,2}(?=[\\/]|$)/i.test(path.split(/[?#]/, 1)[0]!)) {
    throw new TypeError('netsapiens-lib: a path segment of "." or ".." is not allowed');
  }
}

/**
 * The page size `get()` reads lists in. It is the platform's own default: a bare list request
 * returns exactly 100, which proves the server serves pages of 100, so a page shorter than this is
 * the end of the list and never a server-side cap. A larger page would save requests but cannot tell
 * "the end" from "a server maximum below what was asked", which is the silent truncation this exists
 * to prevent. (Verified live 2026-09-30: users 100 of 152, phonenumbers 100 of 158, dialrules 100 of
 * 112 when read bare. `start` is the offset; `offset`, `page` and `skip` are ignored.)
 */
export const NS_LIST_PAGE_SIZE = 100;
/** 100,000 records — a runaway guard, not an expected size. */
const NS_LIST_MAX_PAGES = 1000;

/** A list read that could not be completed. `partial` holds the records read before it stopped. */
export class NsIncompleteListError extends Error {
  constructor(
    message: string,
    public readonly path: string,
    public readonly partial: readonly unknown[],
  ) {
    super(message);
    this.name = 'NsIncompleteListError';
  }
}

/**
 * Run a list read whose records must not travel on an error. `partial` is dropped, since a caller that
 * logs the error would log passwords or call records with it.
 */
export async function withoutPartial<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (e) {
    if (e instanceof NsIncompleteListError) throw new NsIncompleteListError(e.message, e.path, []);
    throw e;
  }
}

/** True when the caller already chose paging for this request. */
function callerPages(path: string, query?: Record<string, string | number>): boolean {
  if (query && ('limit' in query || 'start' in query)) return true;
  const qs = path.indexOf('?');
  if (qs < 0) return false;
  const params = new URLSearchParams(path.slice(qs + 1));
  return params.has('limit') || params.has('start');
}

/**
 * Read every page of a v2 list through `fetchPage`, which performs ONE request with the given query.
 * Exported so a client with its own transport (a write client's reads, a test) pages identically.
 *
 * - The caller set `limit`/`start` → one request, exactly as asked.
 * - A non-array answer (a detail route) → returned from the first request unchanged.
 * - A page LONGER than the page size → the route ignores `limit` and returned everything; returned.
 * - A page identical to the previous one → the route ignores `start`: throws
 *   {@link NsIncompleteListError} rather than return a list that looks complete and is not.
 * - A 404 on a later page, after full pages → the end of the list (/sites/list answers 404 past
 *   its end, where other routes answer []). A 404 on the first page still throws.
 * - A later page that is not a list (an object, an empty or non-JSON body) → throws
 *   {@link NsIncompleteListError}: returning the rows read so far would look like a complete list.
 */
export async function readAllPages(
  fetchPage: (query: Record<string, string | number>) => Promise<unknown>,
  path: string,
  query?: Record<string, string | number>,
): Promise<unknown> {
  if (callerPages(path, query)) return fetchPage({ ...query });
  const rows: unknown[] = [];
  let previous = '';
  for (let page = 0; page < NS_LIST_MAX_PAGES; page++) {
    let res: unknown;
    try {
      res = await fetchPage({ ...query, limit: NS_LIST_PAGE_SIZE, start: rows.length });
    } catch (e) {
      // Every earlier page was full (a short one ends the loop), and /sites/list answers 404, not
      // [], for a page past its end (verified live 2026-12-21). So a 404 here is the end of the list.
      // A 404 on the first page is a missing route or domain, and still throws.
      if (page > 0 && e instanceof NsApiError && e.status === 404) return rows;
      throw e;
    }
    if (!Array.isArray(res)) {
      if (page === 0) return res;
      // A later page of a list must be a list. Past the end the platform answers [] (verified live
      // 2026-12-21 on /domains and /domains/{d}/users), so anything else is a broken page, not the end.
      throw new NsIncompleteListError(`GET ${path}: page ${page + 1} was not a list; stopped at ${rows.length} records`, path, rows);
    }
    if (page === 0 && res.length > NS_LIST_PAGE_SIZE) return res;
    const sig = JSON.stringify(res);
    if (page > 0 && res.length > 0 && sig === previous) {
      throw new NsIncompleteListError(`GET ${path}: the route ignored \`start\` (page ${page + 1} repeated page ${page}); stopped at ${rows.length} records`, path, rows);
    }
    rows.push(...res);
    if (res.length < NS_LIST_PAGE_SIZE) return rows;
    previous = sig;
  }
  throw new NsIncompleteListError(`GET ${path}: more than ${NS_LIST_MAX_PAGES} pages; stopped at ${rows.length} records`, path, rows);
}

/** Normalize a v2 response to an array of records (endpoints return an array or a bare object). */
export function asArray(res: unknown): Rec[] {
  if (Array.isArray(res)) return res as Rec[];
  if (res && typeof res === 'object') return [res as Rec];
  return [];
}

/** Map with bounded concurrency (internal: shared by sibling modules, not re-exported) — keeps per-user/queue/AA fan-out from hammering the API. */
export async function mapLimit<T>(items: T[], limit: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx]!, idx);
    }
  });
  await Promise.all(workers);
}

const enc = encodeURIComponent;

/** List domains the token can read (for the internal viewer's domain browser). `locked` is set only
 *  for domains flagged `is-domain-locked: yes` (config-locked in NetSapiens). */
export async function listDomains(client: NsClient): Promise<{ domain: string; description?: string; locked?: boolean }[]> {
  const recs = asArray(await client.get('/domains'));
  return recs
    .map((r) => ({
      domain: String(r.domain ?? ''),
      ...(r.description ? { description: String(r.description) } : {}),
      ...(r['is-domain-locked'] === 'yes' ? { locked: true } : {}),
    }))
    .filter((d) => d.domain);
}

export interface FetchSnapshotOptions {
  /** Fetch each AA's keypress menu (GET .../autoattendants/{prompt}). Default true. */
  includeAttendantMenus?: boolean;
  /** Also fetch the default-plan dialrules (rarely needed — classifyParam handles aliases). Default false. */
  includeDialrules?: boolean;
  /** Max concurrent per-item requests. Default 5. Mind Workers' subrequest cap on huge domains. */
  concurrency?: number;
  /**
   * Shallow: fetch only the top-level lists (domain, timeframes, users, callqueues, phonenumbers,
   * autoattendants) and skip the per-user/queue/AA fan-out. Enough for `listEntities()` (the entity
   * picker) at a fraction of the requests. Default false.
   */
  shallow?: boolean;
  /**
   * With `shallow`, also fetch answer rules for the DIDs' destination users (a handful of extra
   * reads) so `listEntities()` can flag time-of-day (TOD) DIDs. Default false.
   */
  includeDidDestRules?: boolean;
  /**
   * Also read the domain's E911 addresses into `snapshot.addresses` AND its emergency ENDPOINTS into
   * `snapshot.addressEndpoints`. Two extra calls. Default false — the resolver uses neither; an
   * inventory count uses both.
   *
   * ONE flag for the two because they are one subject read two ways: the endpoint is what the E911
   * carrier bills per, the address is the location responders are sent to, and a caller given the
   * addresses alone would count the dispatchable locations and bill for them. That was the bug this
   * option grew to fix, so the two are not separable here.
   */
  includeAddresses?: boolean;
  /**
   * Also read the domain's SMS-enabled numbers into `snapshot.smsnumbers`. One extra call. Default false.
   *
   * Sent as `?dest=*`. The endpoint is documented as taking no parameters and a live server rejects it
   * that way, demanding `dest` or `number`; the wildcard is what answers with the list.
   */
  includeSmsNumbers?: boolean;
  /**
   * Also read each REAL extension's devices into `devicesByUser`. Costs one call per extension —
   * NetSapiens exposes devices only per user — so it is off by default and belongs to inventory
   * callers, not routing ones. Users whose `service-code` starts with `system-` are skipped: they are
   * auto attendants and queues, and they hold no seat.
   */
  includeDevices?: boolean;
  /**
   * Also read each REAL extension's SMS-enabled numbers into `smsNumbersByUser`. One call per
   * extension, like `includeDevices`, and for the same reason: the domain-level list does not say
   * which user a number belongs to, and a consumer splitting a domain by site needs to know.
   */
  includeUserSmsNumbers?: boolean;
}

/**
 * Read a live domain into the `Snapshot` shape the resolver consumes. Routing subset only:
 * domain, timeframes, users, callqueues, phonenumbers, autoattendants, per-user answerrules,
 * per-queue agents, and (by default) per-AA menu detail.
 *
 * A per-item read that fails is treated as "absent" (empty) so one missing child never aborts the
 * whole flow — the resolver tolerates gaps. A failing top-level read (e.g. 401) DOES throw.
 */
export async function fetchDomainSnapshot(client: NsClient, domain: string, opts: FetchSnapshotOptions = {}): Promise<Snapshot> {
  const conc = opts.concurrency ?? 5;
  const base = `/domains/${enc(domain)}`;
  const soft = async (p: string): Promise<Rec[]> => {
    try {
      return asArray(await client.get(p));
    } catch (err) {
      if (err instanceof NsApiError && err.status === 404) return [];
      throw err;
    }
  };

  const domainRec = asArray(await client.get(base))[0] ?? { domain };
  const [timeframes, users, callqueues, phonenumbers, autoattendants, addresses, addressEndpoints, smsnumbers] = await Promise.all([
    soft(`${base}/timeframes`),
    soft(`${base}/users`),
    soft(`${base}/callqueues`),
    soft(`${base}/phonenumbers`),
    soft(`${base}/autoattendants`),
    opts.includeAddresses ? soft(`${base}/addresses`) : Promise.resolve(undefined),
    // The BILLABLE half of E911, softened like the rest: a domain still on the legacy provisioning
    // model has no endpoints at all and answers 404, which is "none" rather than a failure.
    opts.includeAddresses ? soft(`${base}/addresses/endpoints`) : Promise.resolve(undefined),
    // `dest=*`: see includeSmsNumbers. A 404 is already softened to []; a 400 from a server that wants
    // a different parameter throws, which is right — a silent empty list would read as "no SMS numbers".
    opts.includeSmsNumbers ? soft(`${base}/smsnumbers?dest=*`) : Promise.resolve(undefined),
  ]);

  // Shallow mode stops here — enough for listEntities() (the picker). `includeDevices` is ignored in
  // shallow mode: shallow's whole contract is "no per-item fan-out".
  if (opts.shallow) {
    let answerrulesByUser: Record<string, Rec[]> | undefined;
    if (opts.includeDidDestRules) {
      const dests = [...new Set(phonenumbers.map((p) => String(p['dial-rule-translation-destination-user'] ?? '')).filter(Boolean))];
      answerrulesByUser = {};
      await mapLimit(dests, conc, async (u) => {
        const rules = await soft(`${base}/users/${enc(u)}/answerrules`).catch(() => []);
        if (rules.length) answerrulesByUser![u] = rules;
      });
    }
    return {
      meta: { domain }, domain: domainRec, timeframes, users, callqueues, phonenumbers, autoattendants,
      ...(answerrulesByUser ? { answerrulesByUser } : {}),
      ...(addresses ? { addresses } : {}),
      ...(addressEndpoints ? { addressEndpoints } : {}),
      ...(smsnumbers ? { smsnumbers } : {}),
    };
  }

  // Devices, per REAL extension. One call each — there is no domain-level device list — so this is the
  // expensive half of an inventory read and is opt-in for that reason.
  let devicesByUser: Record<string, Rec[]> | undefined;
  let deviceReadFailures: string[] | undefined;
  if (opts.includeDevices) {
    devicesByUser = {};
    deviceReadFailures = [];
    const seats = users.filter((u) => !String(u['service-code'] ?? '').trim().toLowerCase().startsWith('system-'));
    await mapLimit(seats, conc, async (u) => {
      const ext = String(u.user ?? '');
      if (!ext) return;
      // `soft()` already turns a 404 into `[]` — that is "no devices", not a failure. Anything else
      // it rethrows, and THAT is what gets recorded here: a consumer counting devices must be able
      // to tell a genuine zero from a read that never completed.
      const devs = await soft(`${base}/users/${enc(ext)}/devices`).catch(() => {
        deviceReadFailures!.push(ext);
        return [];
      });
      if (devs.length) devicesByUser![ext] = devs;
    });
    // SORTED before it leaves. These fill under `mapLimit`, so the order is whichever read failed first —
    // a list that reshuffles between two reads of the same broken domain reads as data that changed, and a
    // consumer prints this straight at an operator.
    deviceReadFailures.sort();
  }

  // Per-user SMS numbers, same shape and reason as devices above: the domain-level list (see
  // includeSmsNumbers) does not say which user a number belongs to.
  let smsNumbersByUser: Record<string, Rec[]> | undefined;
  let smsReadFailures: string[] | undefined;
  if (opts.includeUserSmsNumbers) {
    smsNumbersByUser = {};
    smsReadFailures = [];
    const seats = users.filter((u) => !String(u['service-code'] ?? '').trim().toLowerCase().startsWith('system-'));
    await mapLimit(seats, conc, async (u) => {
      const ext = String(u.user ?? '');
      if (!ext) return;
      const list = await soft(`${base}/users/${enc(ext)}/smsnumbers`).catch(() => {
        smsReadFailures!.push(ext);
        return [];
      });
      if (list.length) smsNumbersByUser![ext] = list;
    });
    smsReadFailures.sort();   // same reason as deviceReadFailures above
  }

  const answerrulesByUser: Record<string, Rec[]> = {};
  await mapLimit(users, conc, async (u) => {
    const ext = String(u.user ?? '');
    if (!ext) return;
    const rules = await soft(`${base}/users/${enc(ext)}/answerrules`).catch(() => []);
    if (rules.length) answerrulesByUser[ext] = rules;
  });

  const agentsByQueue: Record<string, Rec[]> = {};
  await mapLimit(callqueues, conc, async (q) => {
    const ext = String(q.callqueue ?? '');
    if (!ext) return;
    const ags = await soft(`${base}/callqueues/${enc(ext)}/agents`).catch(() => []);
    if (ags.length) agentsByQueue[ext] = ags;
  });

  // One list row per (user, prompt); an AA may have several (multi-timeframe). Collect ALL detail
  // records per user (array) so the resolver can flag multi-prompt deviations, not just last-wins.
  // Also fetch each AA's OWN dialplan dialrules ({domain}_{ext}) — the authoritative menu/default
  // routing the /autoattendants detail omits (no-key/star/option). See ARCHITECTURE.md → NetSapiens routing model.
  let attendantDetailsByUser: Record<string, Rec[]> | undefined;
  let attendantDialrulesByExt: Record<string, Rec[]> | undefined;
  if (opts.includeAttendantMenus ?? true) {
    const rows = autoattendants.map((aa) => ({ ext: String(aa.user ?? ''), prompt: String(aa['starting-prompt'] ?? '') })).filter((r) => r.ext && r.prompt);
    attendantDetailsByUser = {};
    for (const r of rows) attendantDetailsByUser[r.ext] ??= []; // pre-init (avoid concurrent-init race)
    await mapLimit(rows, conc, async (r) => {
      const detail = (await soft(`${base}/users/${enc(r.ext)}/autoattendants/${enc(r.prompt)}`).catch(() => []))[0];
      if (detail) attendantDetailsByUser![r.ext].push(detail);
    });
    attendantDialrulesByExt = {};
    await mapLimit([...new Set(rows.map((r) => r.ext))], conc, async (ext) => {
      const dr = await soft(`${base}/dialplans/${enc(`${domain}_${ext}`)}/dialrules`).catch(() => []);
      if (dr.length) attendantDialrulesByExt![ext] = dr;
    });
  }

  let dialrulesByPlan: Record<string, Rec[]> | undefined;
  if (opts.includeDialrules) {
    dialrulesByPlan = { [domain]: await soft(`${base}/dialplans/${enc(domain)}/dialrules`).catch(() => []) };
  }

  return {
    meta: { domain },
    domain: domainRec,
    timeframes,
    users,
    callqueues,
    phonenumbers,
    autoattendants,
    answerrulesByUser,
    agentsByQueue,
    ...(addresses ? { addresses } : {}),
    ...(addressEndpoints ? { addressEndpoints } : {}),
    ...(smsnumbers ? { smsnumbers } : {}),
    ...(devicesByUser ? { devicesByUser } : {}),
    ...(deviceReadFailures ? { deviceReadFailures } : {}),
    ...(smsNumbersByUser ? { smsNumbersByUser } : {}),
    ...(smsReadFailures ? { smsReadFailures } : {}),
    ...(attendantDetailsByUser && Object.keys(attendantDetailsByUser).length ? { attendantDetailsByUser } : {}),
    ...(attendantDialrulesByExt && Object.keys(attendantDialrulesByExt).length ? { attendantDialrulesByExt } : {}),
    ...(dialrulesByPlan ? { dialrulesByPlan } : {}),
  };
}
