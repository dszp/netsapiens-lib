/**
 * SIP traces: fetch one call's signalling and reduce it to who sent what to whom, and when.
 *
 * EXPERIMENTAL. The API answers with a picture (a base64 SVG ladder diagram) whose script block holds
 * the messages as JSON. There is no documented data form, so a platform upgrade can break the parser;
 * when it cannot find the data it throws {@link SipTraceFormatError} rather than report an empty trace.
 *
 * A trace holds phone numbers and full SIP text, including authentication headers. The parser keeps
 * neither: each message is reduced to the fields of {@link SipMessage}, and errors never quote a trace.
 */

import type { CdrRecord } from './nsCdr.js';
import type { NsClient } from './nsClient.js';
import { asArray } from './nsClient.js';
import type { Rec } from './model.js';

export interface SipMessage {
  /** Epoch milliseconds, from the server that logged it. */
  at: number;
  /** From the logging server's point of view. */
  direction: 'sent' | 'received';
  /** The other end, `ip:port`. */
  peer: string;
  /** The trace's own label for that address, often a device or trunk name; `null` when it has none. */
  peerName: string | null;
  transport: 'udp' | 'tcp' | 'tls';
  /** The request method, or for a response the method it answers. */
  method: string;
  /** Response code; `null` for a request. */
  status: number | null;
  /** Chosen by the device that made the call, so it can hold any text. Control characters are removed. */
  callId: string;
  cseq: string;
  /** Top Via branch. A resend repeats it; a fork to another device does not. */
  branch: string;
}

/** The trace answered, but not in the shape this parser knows. */
export class SipTraceFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SipTraceFormatError';
  }
}

/**
 * The JSON value starting at `open` in `text`: bracket-matched, ignoring brackets inside strings. The
 * source is JavaScript, where a string may hold raw control characters; JSON forbids them, so they are
 * escaped on the way through.
 */
function jsonAt(text: string, open: number): unknown {
  let depth = 0;
  let inString = false;
  let json = '';
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (inString) {
      if (c === '\\') {
        json += c + (text[++i] ?? '');
        continue;
      }
      if (c === '"') inString = false;
      json += c < ' ' ? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}` : c;
      continue;
    }
    json += c;
    if (c === '"') inString = true;
    else if (c === '[' || c === '{') depth++;
    else if ((c === ']' || c === '}') && --depth === 0) {
      try {
        return JSON.parse(json);
      } catch {
        break; // JSON.parse's own message quotes the input, so it must not escape
      }
    }
  }
  throw new SipTraceFormatError('netsapiens-lib: the SIP trace data could not be parsed');
}

/** The far end chooses these values, and a terminal obeys control characters. */
const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#039': "'", amp: '&' };
const unescapeHtml = (s: string): string => s.replace(/&(lt|gt|quot|apos|#0?39|amp);/g, (_, e: string) => ENTITIES[e]!);

const HEADER_LINE = /^\s*(Received Packet from|Sending to)\s+(?:(tcp|tls|udp)\/)?(\[[0-9a-f:.]+\]:\d+|[\d.]+:\d+)(?:\s+\((tcp|tls|udp))?/i;

function messageFrom(raw: string, at: number, names: Map<string, string>): SipMessage | null {
  const text = unescapeHtml(raw);
  const nl = text.indexOf('\n');
  const head = HEADER_LINE.exec(nl < 0 ? text : text.slice(0, nl));
  if (!head || nl < 0) return null; // the server's own log line, not a packet
  // Headers end at the first blank line; a body (SDP) must never be searched for header names.
  const lines = text.slice(nl + 1).replace(/^\s+/, '').split(/\r?\n/);
  const first = lines[0] ?? '';
  const header = (...wanted: string[]): string => {
    for (const line of lines.slice(1)) {
      if (line.trim() === '') break;
      const colon = line.indexOf(':');
      if (colon > 0 && wanted.includes(line.slice(0, colon).trim().toLowerCase())) return line.slice(colon + 1).trim();
    }
    return '';
  };
  const response = /^SIP\/2\.0\s+(\d{3})/.exec(first);
  const request = /^([A-Z]+)\s+\S+\s+SIP\/2\.0/.exec(first);
  if (!response && !request) return null; // e.g. a keep-alive
  const cseq = clean(header('cseq'));
  return {
    at,
    direction: head[1]!.toLowerCase().startsWith('sending') ? 'sent' : 'received',
    peer: head[3]!,
    peerName: names.get(head[3]!) ?? null,
    transport: ((head[2] ?? head[4])?.toLowerCase() as SipMessage['transport'] | undefined) ?? 'udp',
    method: request ? request[1]! : (/^\d+\s+([A-Z]+)$/.exec(cseq)?.[1] ?? ''),
    status: response ? Number(response[1]) : null,
    callId: clean(header('call-id', 'i')),
    cseq,
    branch: clean(/;\s*branch=([^;,\s]+)/i.exec(header('via', 'v'))?.[1] ?? ''),
  };
}

/** Parse a `/sipflow` answer. Messages come back in time order. */
export function parseSipTrace(payload: unknown): SipMessage[] {
  const svg = asArray(payload)[0]?.['svg'];
  if (typeof svg !== 'string' || !svg) throw new SipTraceFormatError('netsapiens-lib: the SIP trace answer has no diagram');
  let page: string;
  try {
    page = new TextDecoder().decode(Uint8Array.from(atob(svg), (c) => c.charCodeAt(0)));
  } catch {
    throw new SipTraceFormatError('netsapiens-lib: the SIP trace diagram is not base64');
  }
  const field = (name: string, open: string): unknown => {
    const m = new RegExp(`"${name}"\\s*:\\s*\\${open}`).exec(page);
    return m ? jsonAt(page, m.index + m[0].length - 1) : undefined;
  };
  const entries = field('msgs', '[');
  if (!Array.isArray(entries)) throw new SipTraceFormatError('netsapiens-lib: the SIP trace has no message list');
  const names = new Map<string, string>();
  for (const [address, d] of Object.entries((field('devices', '{') ?? {}) as Record<string, Rec | null>)) {
    const name = clean(String(d?.['name'] ?? '')) // `display_name` can be a caller's name or number;
    if (name) names.set(address, name);
  }
  const out: SipMessage[] = [];
  for (const entry of entries as Rec[]) {
    const at = Number(entry?.['ts_ms'] ?? NaN);
    if (!Number.isFinite(at)) continue;
    for (const raw of Array.isArray(entry['msg']) ? entry['msg'] : [entry['msg']]) {
      const m = typeof raw === 'string' ? messageFrom(raw, at, names) : null;
      if (m) out.push(m);
    }
  }
  if (entries.length > 0 && out.length === 0) throw new SipTraceFormatError('netsapiens-lib: the SIP trace holds no message this parser recognizes');
  return out.sort((x, y) => x.at - y.at);
}

/**
 * Fetch and parse one call's SIP trace. Resolves to `null` when the record has no trace link; the
 * platform keeps traces for a short time only (about a week on the server this was built against).
 *
 * Only the link's query is used. The request always goes to the client's own server, so a record can
 * never steer the client's token to another host or path.
 *
 * `server` replaces the core server named in the link. A call handled by two cores is logged on both,
 * and the link may name the one that did not talk to the phone; that name is specific to your cluster.
 */
export async function getSipTrace(client: NsClient, cdr: CdrRecord, opts: { server?: string } = {}): Promise<SipMessage[] | null> {
  const link = String(cdr['prefilled-trace-api'] ?? '');
  const mark = link.indexOf('?');
  if (mark < 0) return null;
  const query: Record<string, string> = {};
  new URLSearchParams(link.slice(mark + 1)).forEach((v, k) => (query[k] = v));
  if (opts.server) query['servers'] = opts.server;
  return parseSipTrace(await client.get('/sipflow', query));
}

export interface PeerResends {
  peer: string;
  peerName: string | null;
  direction: SipMessage['direction'];
  transport: SipMessage['transport'];
  /** Distinct requests. */
  requests: number;
  /** Requests that had to be sent more than once. */
  resent: number;
}

/**
 * Count requests that were sent more than once, per peer and direction. Over UDP, SIP repeats a request
 * until it is answered, so a resend means the request or its answer was lost or late.
 *
 * ACK is left out: it is repeated whenever its response is, so it would count one loss twice. Over TCP
 * and TLS the network layer hides loss, so zero there says nothing.
 */
export function countResends(messages: readonly SipMessage[]): PeerResends[] {
  const peers = new Map<string, { row: PeerResends; times: Map<string, Set<number>> }>();
  for (const m of messages) {
    if (m.status !== null || m.method === 'ACK') continue;
    const key = `${m.direction} ${m.transport} ${m.peer}`;
    let p = peers.get(key);
    if (!p) peers.set(key, (p = { row: { peer: m.peer, peerName: m.peerName, direction: m.direction, transport: m.transport, requests: 0, resent: 0 }, times: new Map() }));
    const id = JSON.stringify([m.method, m.callId, m.cseq, m.branch]);
    // A set of times, because one packet logged twice at the same instant is not a resend.
    const times = p.times.get(id) ?? new Set<number>();
    p.times.set(id, times.add(m.at));
  }
  return [...peers.values()].map(({ row, times }) => ({ ...row, requests: times.size, resent: [...times.values()].filter((t) => t.size > 1).length }));
}
