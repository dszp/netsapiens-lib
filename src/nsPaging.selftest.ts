/**
 * Selftests for list paging: NetSapiens v2 returns only the first 100 records of a list when the
 * request carries no `limit`, so `NsClient.get` / `NsWriteClient.get` must page. Fully offline — a
 * stub `fetch` serves the platform's observed behaviour (100 bare, `limit`/`start` honoured).
 *
 * Run: pnpm test:nspaging
 */
import { NsApiError, NsClient, NsIncompleteListError, fetchDomainSnapshot, listDomains, readAllPages } from './nsClient.js';
import { listCdrs } from './nsCdr.js';
import { NsSubscriptionsClient } from './nsSubscriptions.js';
import { NsWriteClient } from './nsWriteClient.js';

let pass = 0,
  fail = 0;
const ok = (c: boolean, m: string) => {
  c ? pass++ : fail++;
  console.log(`${c ? '✓' : '✗ FAIL'} ${m}`);
};

type Route = (q: URLSearchParams) => unknown;
/** Serves `rows` like the platform: 100 when `limit` is absent; `limit`/`start` honoured. */
const paged = (rows: unknown[]): Route => (q) => {
  const limit = q.has('limit') ? Number(q.get('limit')) : 100;
  const start = q.has('start') ? Number(q.get('start')) : 0;
  return rows.slice(start, start + limit);
};
/** Caps at 100 and ignores `start` — paging cannot complete. */
const ignoresStart = (rows: unknown[]): Route => () => rows.slice(0, 100);
/** Ignores `limit` entirely and returns everything. */
const ignoresLimit = (rows: unknown[]): Route => () => rows;

const recs = (n: number, key = 'user') => Array.from({ length: n }, (_, i) => ({ [key]: String(1000 + i) }));

function stub(routes: Record<string, unknown | Route>) {
  const urls: string[] = [];
  const fetchImpl = (async (input: string) => {
    const u = new URL(input);
    urls.push(u.pathname.replace('/ns-api/v2', '') + u.search);
    const path = u.pathname.replace('/ns-api/v2', '');
    if (!(path in routes)) return new Response(JSON.stringify({ code: 404 }), { status: 404 });
    const r = routes[path];
    const body = typeof r === 'function' ? (r as Route)(u.searchParams) : r;
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, urls };
}

const D = 'testco.12345.service';
const base = `/domains/${D}`;

// ── NsClient.get ──
{
  const { fetchImpl, urls } = stub({ '/x': paged(recs(250)) });
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const all = (await c.get<unknown[]>('/x')) as { user: string }[];
  ok(all.length === 250, `get() pages a 250-record list to the end (got ${all.length})`);
  ok(all[249]?.user === '1249', 'the last record is the 250th, in order');
  ok(urls.length === 3 && urls[2]!.includes('start=200'), `three requests, the last at start=200 (${urls.join(' ')})`);
}
{
  const { fetchImpl, urls } = stub({ '/x': paged(recs(100)) });
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const all = (await c.get<unknown[]>('/x')) as unknown[];
  ok(all.length === 100 && urls.length === 2, 'exactly 100 records: a second, empty page confirms the end');
}
{
  const { fetchImpl, urls } = stub({ '/x': paged(recs(250)) });
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const one = (await c.get<unknown[]>('/x', { limit: 10 })) as unknown[];
  ok(one.length === 10 && urls.length === 1, 'a caller-supplied limit is one request, exactly as asked');
  const two = (await c.get<unknown[]>('/x?limit=20&start=5')) as unknown[];
  ok(two.length === 20 && urls.length === 2, 'a limit in the path query string is honoured the same way');
}
{
  const { fetchImpl } = stub({ '/d': { domain: D } });
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const d = await c.get<{ domain: string }>('/d');
  ok(!Array.isArray(d) && d.domain === D, 'a detail (object) response is returned unchanged');
}
{
  const { fetchImpl, urls } = stub({ '/x': ignoresLimit(recs(150)) });
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const all = (await c.get<unknown[]>('/x')) as unknown[];
  ok(all.length === 150 && urls.length === 1, 'a route that ignores `limit` and returns everything is taken as complete');
}
{
  const { fetchImpl } = stub({ '/x': ignoresStart(recs(150)) });
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const err = await c.get('/x').catch((e: unknown) => e);
  ok(err instanceof NsIncompleteListError, 'a route that ignores `start` throws NsIncompleteListError, never a short list');
  ok(err instanceof NsIncompleteListError && err.partial.length === 100, 'and carries the 100 records it did read');
}
// /sites/list answers 404, not [], for a page past its end. A 404 after full pages ends the list;
// a 404 on the first page is still an error.
/** Serves `rows` with `limit`/`start` honoured, and 404 for any page past the end, as /sites/list does. */
const pagedThen404 = (rows: unknown[]) =>
  (async (input: string) => {
    const q = new URL(input).searchParams;
    const limit = Number(q.get('limit') ?? 100);
    const start = Number(q.get('start') ?? 0);
    if (start > 0 && start >= rows.length) return new Response(JSON.stringify({ code: 404, message: 'Not Found' }), { status: 404 });
    return new Response(JSON.stringify(rows.slice(start, start + limit)), { status: 200 });
  }) as unknown as typeof fetch;
for (const n of [100, 200]) {
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl: pagedThen404(recs(n)) });
  const all = (await c.get<unknown[]>('/sites/list')) as unknown[];
  ok(all.length === n, `a 404 on the page after ${n / 100} full page(s) ends the list at ${n} (got ${all.length})`);
}
{
  const fetchImpl = (async () => new Response(JSON.stringify({ code: 404 }), { status: 404 })) as unknown as typeof fetch;
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const err = await c.get('/sites/list').catch((e: unknown) => e);
  ok(err instanceof NsApiError && err.status === 404, 'a 404 on the first page is still an NsApiError');
}
{
  const fetchImpl = (async (input: string) => {
    const start = Number(new URL(input).searchParams.get('start') ?? 0);
    return start === 0 ? new Response(JSON.stringify(recs(100)), { status: 200 }) : new Response(JSON.stringify({ code: 500 }), { status: 500 });
  }) as unknown as typeof fetch;
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const err = await c.get('/x').catch((e: unknown) => e);
  ok(err instanceof NsApiError && err.status === 500, 'any other error on a later page still throws');
}
{
  const err404 = new NsApiError('GET /y → 404', 404, '/y', {});
  const rows = await readAllPages(async (q) => { if (q.start === 0) return recs(100); throw err404; }, '/y');
  ok(Array.isArray(rows) && rows.length === 100, 'readAllPages itself ends a list on a later 404 (the write client pages through it)');
}

// A later page that is not a list (an object, an empty body, plain text) must fail, never end the list.
for (const [label, body] of [
  ['an object', '{"code":200}'],
  ['an empty body', ''],
  ['plain text', 'ok'],
] as const) {
  const fetchImpl = (async (input: string) => {
    const start = Number(new URL(input).searchParams.get('start') ?? 0);
    return new Response(start === 0 ? JSON.stringify(recs(100)) : body, { status: 200 });
  }) as unknown as typeof fetch;
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const err = await c.get('/x').catch((e: unknown) => e);
  ok(err instanceof NsIncompleteListError, `a later page answering ${label} throws NsIncompleteListError, never a short list`);
  ok(err instanceof NsIncompleteListError && err.partial.length === 100, `and carries the 100 records read before it (${label})`);
}
{
  const err = await readAllPages(async (q) => (q.start === 0 ? recs(100) : { not: 'a list' }), '/y').catch((e: unknown) => e);
  ok(err instanceof NsIncompleteListError, 'readAllPages itself refuses a non-list later page (the write client pages through it)');
}
{
  const { fetchImpl } = stub({ '/x': { detail: true } });
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const one = (await c.get('/x')) as { detail: boolean };
  ok(one.detail === true, 'a first answer that is not a list (a detail route) is still returned unchanged');
}
{
  const { fetchImpl, urls } = stub({ '/x': paged(recs(150)) });
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const all = (await c.get<unknown[]>('/x', { dest: '*' })) as unknown[];
  ok(all.length === 150 && urls[0]!.includes('dest=') && urls[1]!.includes('dest='), 'other query parameters ride along on every page');
}

// ── NsWriteClient.get ──
{
  const { fetchImpl } = stub({ '/x': paged(recs(130)) });
  const w = new NsWriteClient({ server: 'api.example.com', token: 't', fetchImpl });
  const all = (await w.get<unknown[]>('/x')) as unknown[];
  ok(all.length === 130, `NsWriteClient.get pages the same way (got ${all.length})`);
}

// ── the consumers that were capped ──
{
  const { fetchImpl } = stub({ '/domains': paged(recs(120, 'domain')) });
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const doms = await listDomains(c);
  ok(doms.length === 120, `listDomains returns all 120 domains (got ${doms.length})`);
}
{
  const { fetchImpl } = stub({
    [base]: { domain: D },
    [`${base}/users`]: paged(recs(152)),
    [`${base}/phonenumbers`]: paged(recs(158, 'phonenumber')),
    [`${base}/dialplans/${D}/dialrules`]: paged(recs(112, 'dial-rule-matching-to-uri')),
  });
  const c = new NsClient({ server: 'api.example.com', token: 't', fetchImpl });
  const snap = await fetchDomainSnapshot(c, D, { shallow: true, includeDialrules: true });
  ok(snap.users?.length === 152, `fetchDomainSnapshot reads all 152 users (got ${snap.users?.length})`);
  ok(snap.phonenumbers?.length === 158, `fetchDomainSnapshot reads all 158 phone numbers (got ${snap.phonenumbers?.length})`);
}

// ── a dot segment must not widen a request ──
{
  let calls = 0;
  const fetchImpl = (async () => (calls++, new Response('[]', { status: 200 }))) as unknown as typeof fetch;
  const cfg = { server: 'api.example.com', token: 't', fetchImpl };
  const read = new NsClient(cfg);
  const refused = async (f: () => Promise<unknown>) => f().then(() => false, (e) => e instanceof TypeError);
  const range = { start: '2026-01-05T00:00:00Z', end: '2026-01-06T00:00:00Z' };
  ok(await refused(() => listCdrs(read, { domain: 'acme', user: '..', ...range })), 'a user of ".." is refused, not widened to the domain');
  ok(await refused(() => listCdrs(read, { domain: '.', user: '100', ...range })), 'a domain of "." is refused');
  for (const p of ['/domains/acme/users/../cdrs', '/domains/acme/%2e%2E/x', '/domains/acme\\..\\x', '/domains/..?limit=1']) ok(await refused(() => read.get(p)), `NsClient refuses ${p}`);
  ok(await refused(() => new NsWriteClient(cfg).get('/domains/acme/users/..')), 'NsWriteClient refuses it too');
  ok(await refused(() => new NsSubscriptionsClient(cfg).get('..')), 'NsSubscriptionsClient refuses it too');
  ok(calls === 0, 'a refused path never reaches the network');
  await read.get('/domains/acme.12345.service/users/a..b?x=../y');
  ok(calls === 1, 'dots inside a name or a query value are allowed');
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
