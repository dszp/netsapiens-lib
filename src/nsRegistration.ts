/**
 * Phones and their registrations, as safe projections.
 *
 * SECURITY: the records behind these calls carry SIP and provisioning passwords (`/devices`:
 * `device-sip-registration-password`, `device-provisioning-password`; `/phones`:
 * `device-provisioning-password`, `global-one-time-pass`, and a free-text overrides block that may hold
 * more). Each projection below is an allowlist that names the fields it copies, so the result can be
 * cached, logged or sent to a browser. Keep it that way: never spread a raw record into the result.
 */

import type { Rec } from './model.js';
import { NsApiError, asArray, mapLimit, withoutPartial, type NsClient } from './nsClient.js';
import { deviceName, isSystemUser } from './inventory.js';

const enc = encodeURIComponent;
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());
const orNull = (v: unknown): string | null => str(v) || null;

/**
 * Is a registration still live at `nowMs`? Reads the EXPIRY: a phone unplugged months ago did register,
 * once, so the registration time alone would call it online.
 *
 * `null` means "cannot tell" (never registered, or an unreadable date), which is not the same as offline.
 */
export function isRegistrationLive(expiresAt: string | null, nowMs: number = Date.now()): boolean | null {
  if (!expiresAt) return null;
  const t = Date.parse(expiresAt);
  return Number.isFinite(t) ? t > nowMs : null;
}

export interface DeviceRegistration {
  /** The user (extension) that owns the device. */
  user: string;
  /** Device name as the portal shows it, e.g. `100` or `100a`. */
  device: string;
  /** `null` = cannot tell. See {@link isRegistrationLive}. */
  live: boolean | null;
  /** The platform's own word for it, e.g. `registered`. */
  state: string | null;
  registeredAt: string | null;
  expiresAt: string | null;
  /** Usually names the model and firmware. */
  userAgent: string | null;
  /** Public address the registration came from, `ip:port`. */
  address: string | null;
  coreServer: string | null;
  /** Transport the phone is PROVISIONED to use, which can differ from what it is using. */
  provisionedTransport: string | null;
  latencyMs: { current: number | null; average: number | null };
  mac: string | null;
  model: string | null;
}

/** Project one raw `/users/{user}/devices` record. No password survives it. */
export function registrationFromRecord(d: Rec, nowMs: number = Date.now()): DeviceRegistration {
  const ms = (v: unknown): number | null => {
    const s = str(v);
    const n = Number(s);
    return s && Number.isFinite(n) ? Math.round(n * 1000) : null;
  };
  const expiresAt = orNull(d['device-sip-registration-expires-datetime']);
  return {
    user: str(d['user']),
    device: deviceName(d),
    live: isRegistrationLive(expiresAt, nowMs),
    state: orNull(d['device-sip-registration-state']),
    registeredAt: orNull(d['device-sip-registration-datetime']),
    expiresAt,
    userAgent: orNull(d['device-sip-registration-user-agent']),
    address: orNull(d['device-sip-registration-ip-address']),
    coreServer: orNull(d['core-server']),
    provisionedTransport: orNull(d['device-provisioning-sip-transport-protocol']),
    latencyMs: { current: ms(d['device-sip-latency-seconds-current']), average: ms(d['device-sip-latency-seconds-average']) },
    mac: orNull(d['device-provisioning-mac-address']),
    model: orNull(d['device-models-model']),
  };
}

export interface ListRegistrationsOptions {
  /** Read only these users, and skip the `/users` read. Default: every user that is not a system user. */
  users?: string[];
  /** Device reads in flight at once. Default 6. */
  concurrency?: number;
  nowMs?: number;
}

export interface RegistrationList {
  registrations: DeviceRegistration[];
  /** Users whose devices could not be read. Their phones are UNKNOWN, not absent. */
  failedUsers: string[];
}

/**
 * Every device registration in a domain. Devices are only listed per user, so a domain of N extensions
 * costs N+1 requests; on Cloudflare Workers, count those against the subrequest limit.
 *
 * One user's failed read does not abort the rest (it lands in `failedUsers`), except a 401: a rejected
 * token fails every read, so it throws. A 404 is a user with no devices.
 */
export async function listRegistrations(client: NsClient, domain: string, opts: ListRegistrationsOptions = {}): Promise<RegistrationList> {
  const base = `/domains/${enc(domain)}/users`;
  const users =
    opts.users ??
    asArray(await withoutPartial(client.get(base)))
      .filter((u) => !isSystemUser(u))
      .map((u) => str(u['user']))
      .filter(Boolean);
  const nowMs = opts.nowMs ?? Date.now();
  const perUser: DeviceRegistration[][] = users.map(() => []);
  const failed = new Set<string>();
  await mapLimit(users, Math.max(1, opts.concurrency ?? 6), async (user, i) => {
    try {
      perUser[i] = asArray(await withoutPartial(client.get(`${base}/${enc(user)}/devices`))).map((d) => registrationFromRecord(d, nowMs));
    } catch (e) {
      if (e instanceof NsApiError && e.status === 404) return;
      if (e instanceof NsApiError && e.status === 401) throw e;
      failed.add(user);
    }
  });
  return { registrations: perUser.flat(), failedUsers: users.filter((u) => failed.has(u)) };
}

export interface ProvisionedPhone {
  mac: string;
  /** Brand and model, e.g. `Yealink SIP-T54W`. */
  model: string | null;
  /** Device names on the phone's lines, in line order. */
  lines: string[];
  live: boolean | null;
  state: string | null;
  expiresAt: string | null;
  transport: string | null;
  /** When the phone last fetched its configuration. */
  lastConfigFetchAt: string | null;
}

/** Project one raw `/phones` record. `null` when it has no MAC. No password survives it. */
export function phoneFromRecord(d: Rec, nowMs: number = Date.now()): ProvisionedPhone | null {
  const mac = str(d['device-provisioning-mac-address']);
  if (!mac) return null;
  const lines: string[] = [];
  for (let i = 1; i <= 8; i++) {
    const name = deviceName({ device: str(d[`device-provisioning-sip-uri-${i}`]) });
    if (name) lines.push(name);
  }
  const expiresAt = orNull(d['device-sip-registration-expires-datetime']);
  return {
    mac,
    model: orNull(d['device-models-brand-and-model'] ?? d['device-models-model']),
    lines,
    live: isRegistrationLive(expiresAt, nowMs),
    state: orNull(d['device-sip-registration-state']),
    expiresAt,
    transport: orNull(d['device-provisioning-sip-transport-protocol']),
    lastConfigFetchAt: orNull(d['device-provisioning-last-retrieved-datetime']),
  };
}

/**
 * Every phone provisioned by MAC in a domain, in one list read. Cheaper than {@link listRegistrations},
 * but softphones are missing and there is no address, firmware or latency.
 */
export async function listPhones(client: NsClient, domain: string, nowMs: number = Date.now()): Promise<ProvisionedPhone[]> {
  return asArray(await withoutPartial(client.get(`/domains/${enc(domain)}/phones`)))
    .map((d) => phoneFromRecord(d, nowMs))
    .filter((p): p is ProvisionedPhone => p !== null);
}
