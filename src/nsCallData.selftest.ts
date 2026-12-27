/**
 * Selftests for call records, registrations and SIP traces. Fully offline, all fixtures invented.
 *
 * Run: pnpm test:nscalldata
 */
import { NsClient } from './nsClient.js';
import { callAudioDelivery, callAudioLegs, countCdrs, listCdrs, relaySideOf, type CdrRecord } from './nsCdr.js';
import { isRegistrationLive, listPhones, listRegistrations, phoneFromRecord, registrationFromRecord } from './nsRegistration.js';
import { SipTraceFormatError, countResends, getSipTrace, parseSipTrace } from './nsSipTrace.js';

let pass = 0,
  fail = 0;
const ok = (c: boolean, m: string) => {
  c ? pass++ : fail++;
  console.log(`${c ? '✓' : '✗ FAIL'} ${m}`);
};
const throws = async (f: () => unknown): Promise<Error | null> => {
  try {
    await f();
    return null;
  } catch (e) {
    return e as Error;
  }
};

type Reply = unknown | ((q: URLSearchParams) => unknown);
function stub(routes: Record<string, Reply>, status: Record<string, number> = {}) {
  const urls: URL[] = [];
  const fetchImpl = (async (input: string) => {
    const u = new URL(input);
    urls.push(u);
    const path = decodeURIComponent(u.pathname.replace('/ns-api/v2', ''));
    if (status[path]) return new Response('{}', { status: status[path] });
    if (!(path in routes)) return new Response('{}', { status: 404 });
    const r = routes[path];
    return new Response(JSON.stringify(typeof r === 'function' ? (r as (q: URLSearchParams) => unknown)(u.searchParams) : r), { status: 200 });
  }) as unknown as typeof fetch;
  return { client: new NsClient({ server: 'api.example.com', token: 't', fetchImpl }), urls };
}
const range = { domain: 'acme', start: '2026-01-05T00:00:00-05:00', end: new Date('2026-01-06T05:00:00Z') };

// ── call records ──
{
  const rows = Array.from({ length: 230 }, (_, i) => ({ id: `c${i}` }));
  // One new call lands after page 1: every later record shifts by one, so c99 is served twice.
  const { client, urls } = stub({
    '/domains/acme/cdrs': (q: URLSearchParams) => {
      const start = Number(q.get('start'));
      const list = start === 0 ? rows : [{ id: 'new' }, ...rows];
      return list.slice(start, start + Number(q.get('limit')));
    },
  });
  const got = await listCdrs(client, range);
  ok(got.length === 230 && new Set(got.map((r) => r.id)).size === 230, `listCdrs reads every page and drops a repeated record (${got.length})`);
  const q = urls[0]!.searchParams;
  ok(q.get('raw') === 'yes', 'listCdrs asks for the full record');
  ok(q.get('datetime-start') === '2026-01-05T05:00:00.000Z', 'an offset is converted to UTC, because the server ignores it');
  ok(q.get('datetime-end') === '2026-01-06T05:00:00.000Z', 'a Date bound is sent as UTC');
}
{
  const { client, urls } = stub({ '/domains/acme/users/100/cdrs': [], '/domains/acme/cdrs/count': { total: 12, minutes: 3, seconds: 180 }, '/domains/empty/cdrs/count': {} });
  ok((await listCdrs(client, { ...range, user: '100' })).length === 0 && urls[0]!.pathname.endsWith('/users/100/cdrs'), 'a user range reads that user only');
  ok(JSON.stringify(await countCdrs(client, range)) === '{"total":12,"minutes":3,"seconds":180}', 'countCdrs returns the three totals');
  ok(!!(await throws(() => countCdrs(client, { ...range, domain: 'empty' }))), 'countCdrs throws rather than report a missing total as zero');
  const before = urls.length;
  ok(!!(await throws(() => listCdrs(client, { ...range, start: 'yesterday' }))), 'an unreadable date throws');
  for (const start of ['2026-01-05T00:00:00', '2026-01-05 00:00:00', '2026-01-05']) ok(!!(await throws(() => listCdrs(client, { ...range, start }))), `a bound with no zone throws (${start})`);
  ok(!!(await throws(() => listCdrs(client, { ...range, start: range.end, end: range.start }))), 'a reversed range throws');
  ok(!!(await throws(() => listCdrs(client, { ...range, user: '' }))), 'an empty user throws instead of widening to the domain');
  ok(!!(await throws(() => listCdrs(client, { ...range, domain: '' }))), 'an empty domain throws');
  ok(urls.length === before, 'a bad range never reaches the network');
}

{
  // A second page that is not a list: the error must not carry the first page's records.
  const secret = 'never-copy-me';
  const page = (q: URLSearchParams) => (q.get('start') === '0' ? Array.from({ length: 100 }, () => ({ 'device-provisioning-mac-address': 'm', p: secret })) : { odd: true });
  const { client } = stub({ '/domains/acme/phones': page, '/domains/acme/cdrs': page });
  for (const [name, read] of [['listPhones', () => listPhones(client, 'acme')], ['listCdrs', () => listCdrs(client, range)]] as const) {
    const e = await throws(read);
    ok(e?.name === 'NsIncompleteListError' && !JSON.stringify(e).includes(secret), `${name}: an incomplete read throws without the records`);
  }
}

// ── audio delivery ──
{
  const call = (over: Partial<CdrRecord> = {}): CdrRecord => ({
    'call-audio-codec': 'G.711 u-law',
    'call-talking-duration-seconds': 100,
    'call-audio-relay-side-a-packet-count': 860_000,
    'call-audio-relay-side-b-packet-count': 817_000,
    'call-audio-relay-side-a-remote-ip': '192.0.2.10',
    'call-audio-relay-side-b-remote-ip': '198.51.100.20',
    ...over,
  });
  const b = callAudioDelivery(call(), 'b');
  ok(b.measurable && Math.abs(b.shortfall - 0.05) < 1e-9, 'side b is 5% short of side a');
  const a = callAudioDelivery(call(), 'a');
  ok(a.measurable && a.shortfall < 0, 'measured the other way round, the shortfall is negative');
  ok(callAudioLegs(call())?.b.remoteIp === '198.51.100.20', 'legs carry the address a caller picks a side by');
  const reason = (over: Partial<CdrRecord>) => {
    const r = callAudioDelivery(call(over), 'b');
    return r.measurable ? 'measurable' : r.reason;
  };
  ok(reason({ 'call-audio-codec': 'PCMU' }) === 'measurable', 'PCMU is G.711');
  ok(reason({ 'call-audio-codec': 'opus' }) === 'codec-not-g711', 'another codec is not measured');
  ok(reason({ 'call-audio-codec': null }) === 'codec-not-g711', 'a missing codec is not measured');
  ok(reason({ 'call-talking-duration-seconds': 7 }) === 'too-short', 'a short call is not measured');
  ok(reason({ 'call-audio-relay-side-a-packet-count': null }) === 'no-audio-counters', 'an unrelayed call is not measured');
  ok(reason({ 'call-audio-relay-side-a-packet-count': 0 }) === 'no-reference-audio', 'a silent far side is not a yardstick');
  const empty = callAudioDelivery(call({ 'call-talking-duration-seconds': 0, 'call-audio-relay-side-a-packet-count': 0, 'call-audio-relay-side-b-packet-count': 0 }), 'b', { minTalkSeconds: 0 });
  ok(!empty.measurable, 'no audio on either side is not measurable, never NaN');
  const dead = callAudioDelivery(call({ 'call-audio-relay-side-b-packet-count': 0 }), 'b');
  ok(dead.measurable && dead.shortfall === 1, 'a side that sent nothing is 100% short, not unmeasurable');
}

{
  const legs = (a: string, b: string): CdrRecord => ({
    'call-orig-ip-address': '192.0.2.10:5060',
    'call-term-ip-address': '198.51.100.20',
    'call-audio-relay-side-a-remote-ip': a,
    'call-audio-relay-side-b-remote-ip': b,
  });
  ok(relaySideOf(legs('203.0.113.1', '192.0.2.10'), 'caller') === 'b', 'the caller is found by address, port ignored');
  ok(relaySideOf(legs('192.0.2.10', '203.0.113.1'), 'caller') === 'a', 'the caller can be on either side');
  ok(relaySideOf(legs('198.51.100.20', '203.0.113.1'), 'called') === 'a', 'the called party is found the same way');
  ok(relaySideOf(legs('203.0.113.1', '203.0.113.2'), 'caller') === null, 'no match is null, not a guess');
  ok(relaySideOf(legs('192.0.2.10', '192.0.2.10'), 'caller') === null, 'both sides matching is null');
  ok(relaySideOf({}, 'caller') === null, 'an empty record is null');
}

// ── registrations ──
const NOW = Date.parse('2026-01-05T12:00:00Z');
const SECRET = 'never-copy-me';
const device = {
  device: 'sip:100a@acme',
  user: '100',
  'device-sip-registration-state': 'registered',
  'device-sip-registration-password': SECRET,
  'device-provisioning-password': SECRET,
  'device-provisioning-username': SECRET,
  'device-provisioning-overrides': SECRET,
  'login-username': SECRET,
  'device-sip-registration-expires-datetime': '2026-01-05T12:04:00+00:00',
  'device-sip-registration-ip-address': '198.51.100.20:5060',
  'device-sip-latency-seconds-current': 0.092,
  'device-sip-latency-seconds-average': '',
  'device-models-model': 'Yealink SIP-T54W',
};
const phone = {
  'device-provisioning-mac-address': '001565000001',
  'device-models-brand-and-model': 'Yealink SIP-T54W',
  'device-provisioning-sip-uri-1': 'sip:100@acme',
  'device-provisioning-sip-uri-2': '',
  'device-provisioning-sip-uri-3': 'sip:101@acme',
  'device-provisioning-password': SECRET,
  'global-one-time-pass': SECRET,
  'device-models-overrides-blob': SECRET,
  notes: SECRET,
};
{
  const r = registrationFromRecord(device, NOW);
  ok(r.device === '100a' && r.live === true && r.latencyMs.current === 92, 'a device record is projected');
  ok(r.latencyMs.average === null, 'a blank latency is null, not 0');
  ok(!JSON.stringify(r).includes(SECRET), 'no credential survives the device projection');
  const p = phoneFromRecord(phone, NOW)!;
  ok(p.lines.join() === '100,101' && p.live === null, 'a phone record is projected; never registered reads as unknown');
  ok(!JSON.stringify(p).includes(SECRET), 'no credential survives the phone projection');
  ok(phoneFromRecord({}, NOW) === null, 'a record without a MAC is not a phone');
  ok(isRegistrationLive('2026-01-05T11:59:00Z', NOW) === false, 'an expired registration is offline');
  ok(isRegistrationLive('soon', NOW) === null && isRegistrationLive(null, NOW) === null, 'an unreadable or missing expiry is unknown');
}
{
  const { client, urls } = stub(
    {
      '/domains/acme/users': [{ user: '100' }, { user: '101' }, { user: '102' }, { user: '700', 'service-code': 'system-queue' }],
      '/domains/acme/users/100/devices': [device],
      '/domains/acme/phones': [phone, {}],
    },
    { '/domains/acme/users/102/devices': 500 },
  );
  const r = await listRegistrations(client, 'acme', { nowMs: NOW });
  ok(r.registrations.length === 1 && r.failedUsers.join() === '102', 'a 404 is no devices; a 500 is a named failure');
  ok(!urls.some((u) => u.pathname.includes('/700/')), 'system users are not read');
  urls.length = 0;
  await listRegistrations(client, 'acme', { users: ['100'], nowMs: NOW });
  ok(urls.length === 1, 'naming users skips the user list');
  ok((await listPhones(client, 'acme', NOW)).length === 1, 'listPhones drops records without a MAC');
  const denied = stub({ '/domains/acme/users': [{ user: '100' }] }, { '/domains/acme/users/100/devices': 401 });
  ok(!!(await throws(() => listRegistrations(denied.client, 'acme'))), 'a rejected token throws instead of listing every user as failed');
}

// ── SIP traces ──
const PEER = '198.51.100.20:5060';
const sip = (head: string, first: string, extra: { cseq?: string; branch?: string; body?: string } = {}) =>
  `${head}\n${first}\r\nVia: SIP/2.0/UDP 192.0.2.1:5060;branch=${extra.branch ?? 'z9hG4bKaaa'}\r\nFrom: &lt;sip:13175550100@acme&gt;\r\nCall-ID: call-1\r\nCSeq: ${extra.cseq ?? '1 INVITE'}\r\nAuthorization: ${SECRET}\r\n\r\n${extra.body ?? ''}`;
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
/** Raw newlines inside the strings AND between tokens, as the platform writes them. */
const trace = (msgs: unknown[], devices: unknown = { [PEER]: { index: 1, last: 2, name: '100a@acme' } }) => [
  { sql: '', svg: b64(`<svg><script>var d = {"devices" : ${JSON.stringify(devices)},\n  "msgs" : ${JSON.stringify(msgs, null, 1).replace(/\\n/g, '\n').replace(/\\r/g, '\r')}\n};</script></svg>`) },
];
const invite = `INVITE sip:100@${PEER} SIP/2.0`;
{
  const msgs = [
    { ts_ms: '3000', msg: sip(`Received Packet from ${PEER}`, 'SIP/2.0 200 OK', { body: 'CSeq: 99 FAKE\r\nö ] } "quoted"' }) },
    { ts_ms: '1000', msg: ['CoreSession(1)::log line', sip(`Sending to ${PEER} (UdpV4)`, invite)] },
    { ts_ms: '1500', msg: sip(`Sending to ${PEER} (UdpV4)`, invite) },
    { ts_ms: '1500', msg: sip(`Sending to ${PEER} (UdpV4)`, invite) },
    { ts_ms: '1600', msg: sip(`Sending to ${PEER} (UdpV4)`, invite, { branch: 'z9hG4bKfork' }) },
    { ts_ms: '3100', msg: sip(`Sending to ${PEER}`, `ACK sip:100@${PEER} SIP/2.0`, { cseq: '1 ACK' }) },
    { ts_ms: '3600', msg: sip(`Sending to ${PEER}`, `ACK sip:100@${PEER} SIP/2.0`, { cseq: '1 ACK' }) },
    { ts_ms: '4000', msg: sip('Received Packet from tls/203.0.113.9:5061', 'BYE sip:x@192.0.2.1 SIP/2.0', { cseq: '2 BYE' }) },
  ];
  const m = parseSipTrace(trace(msgs));
  ok(m.length === 8 && m[0]!.at === 1000, 'packets are kept, log lines dropped, time order restored');
  const reply = m.find((x) => x.status === 200)!;
  ok(reply.method === 'INVITE' && reply.cseq === '1 INVITE' && reply.direction === 'received', 'a response names the method it answers, never text from its body');
  ok(m[0]!.peerName === '100a@acme' && m[7]!.peerName === null && m[7]!.transport === 'tls', 'peers carry the trace label and transport');
  ok(!JSON.stringify(m).includes(SECRET) && !JSON.stringify(m).includes('13175550100'), 'no credential or caller number survives parsing');
  const r = countResends(m);
  const sent = r.find((x) => x.direction === 'sent')!;
  ok(sent.requests === 2 && sent.resent === 1, `one resend; a fork, a double-logged packet and an ACK are not (${sent.requests}/${sent.resent})`);
  ok(r.length === 2, 'each peer and direction is counted separately');
}
{
  const odd = sip(`Sending to ${PEER} (TcpV4)`, invite).replace('Call-ID: call-1', 'Call-ID: a\x1b[2Jb');
  const m = parseSipTrace(trace([{ ts_ms: '1', msg: odd }], { [PEER]: { display_name: 'Jane 13175550100' } }))[0]!;
  ok(m.transport === 'tcp', 'the transport suffix is read');
  ok(m.callId === 'a[2Jb' && m.peerName === null, 'control characters go, and a display name is not a label');
}
{
  const bad = async (payload: unknown) => {
    const e = await throws(() => parseSipTrace(payload));
    return e instanceof SipTraceFormatError && !e.message.includes(SECRET);
  };
  ok(await bad([{ sql: '' }]), 'an answer with no diagram throws');
  ok(await bad([{ svg: '***' }]), 'a diagram that is not base64 throws');
  ok(await bad([{ svg: b64('<svg/>') }]), 'a diagram with no messages throws');
  ok(await bad([{ svg: b64(`{"msgs": [{"msg": ${SECRET}}]}`) }]), 'broken data throws without quoting it');
  ok(await bad(trace([{ ts_ms: '1', msg: `Packet: ${SECRET}` }])), 'a changed message format throws instead of reading as no traffic');
  ok(parseSipTrace(trace([])).length === 0, 'an empty trace is empty');
}
{
  const { client, urls } = stub({ '/sipflow': trace([{ ts_ms: '1', msg: sip(`Sending to ${PEER}`, invite) }]) });
  const link = 'https://evil.example/elsewhere?start_time=2026-01-05 12:00:00&callids=a%2Bb&servers=core1.example.com';
  ok((await getSipTrace(client, { 'prefilled-trace-api': link }))?.length === 1, 'a trace is fetched and parsed');
  ok(urls[0]!.host === 'api.example.com' && urls[0]!.pathname === '/ns-api/v2/sipflow', 'the link cannot choose the host or path');
  ok(urls[0]!.searchParams.get('callids') === 'a+b' && urls[0]!.searchParams.get('servers') === 'core1.example.com', 'the link query is kept');
  await getSipTrace(client, { 'prefilled-trace-api': link }, { server: 'core2.example.com' });
  ok(urls[1]!.searchParams.get('servers') === 'core2.example.com', 'server overrides the link');
  ok((await getSipTrace(client, { 'prefilled-trace-api': null })) === null && urls.length === 2, 'no link means null, without a request');
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
