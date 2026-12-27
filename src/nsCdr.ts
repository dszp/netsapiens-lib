/**
 * Call records (CDRs): read a date range, count it, and measure how much of a call's audio arrived.
 *
 * Reads only, over a caller-supplied {@link NsClient}. Call records are customer data: they carry phone
 * numbers, names and IP addresses. Nothing here logs one or puts one in an error message.
 */

import type { NsClient } from './nsClient.js';
import { asArray, withoutPartial } from './nsClient.js';
import type { Rec } from './model.js';

const enc = encodeURIComponent;

/**
 * One call record, as the API sends it. Only the fields this library reads are typed; the rest pass
 * through on the index signature.
 */
export interface CdrRecord extends Rec {
  id?: string;
  domain?: string;
  /** Observed: 0 outbound, 1 inbound, 2 internal. 3 also occurs; its meaning is not established. */
  'call-direction'?: number;
  /** ISO 8601, in the UTC offset the request's range used. */
  'call-start-datetime'?: string;
  /** `null` when nobody answered. */
  'call-answer-datetime'?: string | null;
  'call-disconnect-datetime'?: string | null;
  'call-disconnect-reason-text'?: string | null;
  'call-talking-duration-seconds'?: number;
  'call-total-duration-seconds'?: number;
  'call-orig-user'?: string | number | null;
  'call-term-user'?: string | number | null;
  'call-orig-ip-address'?: string | null;
  'call-term-ip-address'?: string | null;
  /** Observed as both `PCMU` and `G.711 u-law` for the same codec. */
  'call-audio-codec'?: string | null;
  'call-audio-relay-side-a-remote-ip'?: string | null;
  'call-audio-relay-side-b-remote-ip'?: string | null;
  /** ⚠️ Named "packet-count", but holds BYTES. See {@link callAudioDelivery}. */
  'call-audio-relay-side-a-packet-count'?: number | null;
  /** ⚠️ Named "packet-count", but holds BYTES. See {@link callAudioDelivery}. */
  'call-audio-relay-side-b-packet-count'?: number | null;
  'core-server'?: string;
  /** Path of this call's SIP trace, for {@link getSipTrace}. Absent or empty once the trace has aged out. */
  'prefilled-trace-api'?: string | null;
}

export interface CdrRange {
  domain: string;
  /** Only this user's calls. Omit for the whole domain. */
  user?: string;
  /**
   * Start of the range, inclusive. The range selects calls by when they STARTED: a call already in
   * progress at `start` is not returned. A string needs a zone: `Z` or an offset such as
   * `2026-01-05T00:00:00-05:00`. Records come back with UTC times whichever you pass.
   */
  start: Date | string;
  /** End of the range. Records come back newest first, so prefer an `end` in the past. */
  end: Date | string;
}

/**
 * Bounds are always sent as UTC. The server ignores an offset and reads the clock time as UTC, so a range
 * ending at noon in New York would stop at 7 AM there and leave out the calls between (verified live
 * 2026-12-27, API 45.1; the count endpoint does the same).
 */
function rangeQuery(range: CdrRange): { path: string; query: Record<string, string> } {
  const at = (name: 'start' | 'end'): number => {
    const v = range[name];
    // Without a zone the same text would mean a different moment on each computer.
    if (typeof v === 'string' && !/\d(?:Z|[+-]\d{2}:?\d{2})$/i.test(v.replace(/^\d{4}-\d{2}-\d{2}$/, ''))) {
      throw new Error(`netsapiens-lib: call-record range ${name} needs a time and a zone, such as Z or -05:00`);
    }
    const ms = v instanceof Date ? v.getTime() : Date.parse(v);
    if (!Number.isFinite(ms)) throw new Error(`netsapiens-lib: call-record range has an invalid ${name}`);
    return ms;
  };
  if (!range.domain) throw new Error('netsapiens-lib: call-record range needs a domain');
  if (range.user === '') throw new Error('netsapiens-lib: call-record range has an empty user; omit it for the whole domain');
  const start = at('start');
  const end = at('end');
  if (start > end) throw new Error('netsapiens-lib: call-record range starts after it ends');
  const user = range.user === undefined ? '' : `/users/${enc(range.user)}`;
  return { path: `/domains/${enc(range.domain)}${user}/cdrs`, query: { 'datetime-start': new Date(start).toISOString(), 'datetime-end': new Date(end).toISOString() } };
}

/**
 * Every call record in the range, newest first, read to the end (one request per 100 calls).
 *
 * `raw=yes` is sent although the API reference does not list it: without it, a page larger than 100
 * comes back with about 30 fields instead of 100, and the missing ones include the codec, the audio
 * counters and the trace link (verified live 2026-12-27, API 45.1). At this library's page size the
 * full record comes back either way; the flag keeps that true if the page size changes.
 *
 * Calls that finish while a range ending "now" is being read push older records onto the next page, so
 * the same record can arrive twice. Repeats are dropped by `id`.
 */
export async function listCdrs(client: NsClient, range: CdrRange): Promise<CdrRecord[]> {
  const { path, query } = rangeQuery(range);
  const seen = new Set<string>();
  return (asArray(await withoutPartial(client.get(path, { ...query, raw: 'yes' }))) as CdrRecord[]).filter((r) => {
    if (!r.id) return true;
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });
}

export interface CdrCount {
  total: number;
  minutes: number;
  seconds: number;
}

/** How many calls are in the range, and their total time, in one request. */
export async function countCdrs(client: NsClient, range: CdrRange): Promise<CdrCount> {
  const { path, query } = rangeQuery(range);
  const r = asArray(await client.get(`${path}/count`, query))[0] ?? {};
  const num = (k: string): number => {
    const n = Number(r[k] ?? NaN);
    // A missing total must not read as "no calls".
    if (!Number.isFinite(n)) throw new Error(`netsapiens-lib: call-record count answered without a numeric "${k}"`);
    return n;
  };
  return { total: num('total'), minutes: num('minutes'), seconds: num('seconds') };
}

/** The two sides the server relays audio between. See {@link relaySideOf} for which party is which. */
export type RelaySide = 'a' | 'b';

/** A 20 ms G.711 packet: 160 bytes of audio plus a 12-byte RTP header. */
export const G711_PACKET_BYTES = 172;
const G711_BYTES_PER_SECOND = G711_PACKET_BYTES * 50;

export interface CallAudioLeg {
  /** Bytes the server received FROM this side. */
  bytes: number;
  remoteIp: string | null;
}

/** Both relay legs of a call, or `null` when the record has no audio counters (the call was not relayed). */
export function callAudioLegs(cdr: CdrRecord): Record<RelaySide, CallAudioLeg> | null {
  const leg = (s: RelaySide): CallAudioLeg | null => {
    const bytes = cdr[`call-audio-relay-side-${s}-packet-count`];
    if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return null;
    return { bytes, remoteIp: cdr[`call-audio-relay-side-${s}-remote-ip`] || null };
  };
  const a = leg('a');
  const b = leg('b');
  return a && b ? { a, b } : null;
}

/**
 * Which relay side faces the caller or the called party, or `null` when the record does not say.
 *
 * The side letter alone does not tell you: the same direction appears both ways round, depending on how
 * the call was routed. This matches each side's media address to the party's signalling address, and
 * answers only when exactly one side matches. When a second core server sits between, the matching
 * address is that server's, and the side still carries the party's audio.
 */
export function relaySideOf(cdr: CdrRecord, party: 'caller' | 'called'): RelaySide | null {
  const host = (v: unknown): string => String(v ?? '').trim().replace(/^(\d+(?:\.\d+){3}):\d+$/, '$1');
  const want = host(cdr[party === 'caller' ? 'call-orig-ip-address' : 'call-term-ip-address']);
  if (!want) return null;
  const a = host(cdr['call-audio-relay-side-a-remote-ip']) === want;
  const b = host(cdr['call-audio-relay-side-b-remote-ip']) === want;
  return a === b ? null : a ? 'a' : 'b';
}

export type CallAudioDelivery =
  | {
      measurable: true;
      /** Bytes that arrived from the side being measured. */
      receivedBytes: number;
      /** Bytes that arrived from the other side over the same call: what a loss-free leg would match. */
      referenceBytes: number;
      /** `1 - received / reference`. 0.05 means 5% short. Slightly negative is normal. */
      shortfall: number;
    }
  | { measurable: false; reason: 'no-audio-counters' | 'too-short' | 'codec-not-g711' | 'no-reference-audio' };

/**
 * How much of the audio one side should have sent actually reached the server, using the other side of
 * the same call as the yardstick. Both sides of a G.711 call send a packet every 20 ms whether or not
 * anyone is speaking, so their totals should match.
 *
 * `side` is the leg to measure, normally the phone's: {@link relaySideOf} the caller on an outbound call,
 * the called party on an inbound one.
 *
 * What it cannot tell you:
 * - Loss on the way TO the phone. The server counts what it receives, not what the phone does.
 * - Where the audio went missing. A phone that never sent it looks the same as a network that dropped it.
 * - Hold. A phone that stops sending while a call is on hold reads short. Leave those calls out.
 * - Anything about one short call. On calls under about 20 seconds a healthy leg can read 2% short from
 *   setup timing alone, so compare many calls against a known-good period.
 *
 * The API's `packet-count` fields hold bytes: on healthy calls they track 8,600 per second, which is
 * exactly G.711 at 172 bytes per packet (observed 2026-12, API 45.1; not documented).
 */
export function callAudioDelivery(cdr: CdrRecord, side: RelaySide, opts: { minTalkSeconds?: number } = {}): CallAudioDelivery {
  const legs = callAudioLegs(cdr);
  if (!legs) return { measurable: false, reason: 'no-audio-counters' };
  if (!/^(PCM[UA]|G\.?711)/i.test(String(cdr['call-audio-codec'] ?? ''))) return { measurable: false, reason: 'codec-not-g711' };
  const talk = Number(cdr['call-talking-duration-seconds'] ?? 0);
  if (!(talk >= (opts.minTalkSeconds ?? 8))) return { measurable: false, reason: 'too-short' };
  const received = legs[side].bytes;
  const reference = legs[side === 'a' ? 'b' : 'a'].bytes;
  // A yardstick that is itself missing half the call (one-way audio, a muted far end) measures nothing.
  if (!(reference > 0) || reference < talk * G711_BYTES_PER_SECOND * 0.5) return { measurable: false, reason: 'no-reference-audio' };
  return { measurable: true, receivedBytes: received, referenceBytes: reference, shortfall: 1 - received / reference };
}
