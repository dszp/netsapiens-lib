# Changelog

All notable changes to `@dszp/netsapiens-lib` are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## 0.16.2 — 2026-12-27

### Fixed

- **`listCdrs()` and `countCdrs()` read the right hours when a date string has an offset.** The server
  ignores the offset and reads the clock time as UTC, so a range ending at noon in New York stopped at
  7 AM there and silently left out later calls. Bounds are now converted to UTC. `Date` values were not
  affected.
- A date string with no zone now throws, because it means a different moment on each computer.

## 0.16.1 — 2026-12-27

### Security

- **All three NetSapiens clients refuse a path that holds a `.` or `..` segment.** URL parsing resolves
  those, so a user id of `..` turned a request for one user's records into a request for the whole
  domain. If your code passes ids from a browser or another untrusted source into this library, upgrade.
  The gap was in earlier versions too.

## 0.16.0 — 2026-12-27

### Added

- **Call records:** `listCdrs()` reads every call that started in a date range, and `countCdrs()` counts
  them in one request.
- **Audio delivery:** `callAudioDelivery()` measures how much of one side's audio reached the server.
  `relaySideOf()` finds which side faces the caller or the called party, and `callAudioLegs()` returns both.
- **Registrations:** `listRegistrations()` and `listPhones()` return each device's registration state,
  model and, for registrations, address, firmware and latency. The passwords in the source records are
  never returned. `registrationFromRecord()`, `phoneFromRecord()` and `isRegistrationLive()` are exported
  for callers that read the records themselves.
- **SIP traces (experimental):** `getSipTrace()` returns a call's SIP messages without phone numbers or
  authentication headers, and `countResends()` counts requests that were sent more than once.

## 0.15.4 — 2026-12-21

### Fixed

- **`/sites/list` reads to the end when it holds a multiple of 100 sites.** That route answers `404`
  instead of `[]` for a page past its end, so a list of exactly 100, 200 or more sites threw
  `NsApiError` on its last, empty page. `get()`, `NsWriteClient.get()` and `readAllPages()` now treat a
  `404` on a later page, after full pages, as the end of the list. A `404` on the first page, and any
  other error on a later page, still throws.

## 0.15.3 — 2026-12-21

### Fixed

- **A list read fails when a later page is not a list.** `NsClient.get()`, `NsWriteClient.get()` and
  `readAllPages()` used to return the records read so far when page 2 or later answered an object, an
  empty body or plain text, so a broken page looked like the end of a complete list. They now throw
  `NsIncompleteListError`, whose `partial` holds the records read before the bad page. A first answer
  that is not a list (a detail route) is still returned unchanged, and an empty page still ends the list.

## 0.15.2 — 2026-10-21

### Fixed

- **`NsSubscriptionsClient.remove()` no longer documents `domain` as required below Super User.** A
  Reseller-scope token deletes subscriptions without it, and sending `domain` for a subscription whose
  domain has been deleted fails with `401 Invalid Scope`. The doc comment now says `domain` is optional
  and when to leave it out. No code change.

## 0.15.1 — 2026-10-17

### Fixed

- **`letterPrintScript()` prints on a white page when the host sets a dark `color-scheme` inline.** A
  page that sets `color-scheme` as an inline style on `<html>` (the standalone viewer's theme switcher
  does) overrode the print stylesheet, leaving a dark band around the printed diagram. The print rules
  for the root now take precedence.

## 0.15.0 — 2026-10-17

### Added

- **`letterPrintScript()`** — injectable browser JS defining `cfLetterPrint(getSvg, getHead)`, the US
  Letter print layout the themed gallery uses: one page when the diagram stays at 70% scale or more,
  otherwise strips cut between nodes and packed onto as few pages as possible, in the better orientation.
  It runs whenever the page prints, from a button calling `window.print()` or the browser's Print
  command, and adds its own print stylesheet and page container. `getSvg()` returns the live diagram
  (or null to print the page as it is); `getHead()` returns the line printed atop each page.

The themed gallery now uses this export instead of its own copy. Its printed output is unchanged.

## 0.14.0 — 2026-10-17

### Added

- **`peleScriptTag(src?)`** — the `<script>` tag that loads Pele, pinned to the version this library
  tests against, with Subresource Integrity on the default CDN build. A self-hosted `src` gets no
  integrity attribute.
- **`svgSanitizerScript()`** — injectable browser JS defining `cleanSvg(svgString)`, which parses Pele's
  output as SVG XML, keeps only the elements and presentation attributes a flowchart uses, and returns a
  node to insert. A host that draws Pele output itself should insert it through this, never through
  `innerHTML`.

The themed gallery now uses both exports itself, so a host that renders its own diagrams loads the same
Pele build and the same sanitizer the gallery does. The gallery behaves as before; only the
sanitizer's indentation in the page changed.

## 0.13.2 — 2026-10-17

### Fixed

- The single-flow view's control buttons center their labels. "PNG", "SVG" and "PDF" sat to the right
  because the browser's default button padding left them less room than their text.

## 0.13.1 — 2026-10-17

### Fixed

- **Light-theme PNG and SVG exports have a white background.** 0.13.0 exported them on the diagram
  panel's light grey, with edge-label boxes in the same grey. They now use white for both, matching the
  printed PDF. Dark-theme exports keep the dark panel color, since their light text needs it.

### Changed

- Themed flow cards show the node count without the edge count ("24 nodes", not "24 nodes · 36 edges").
  The legacy gallery is unchanged.

## 0.13.0 — 2026-10-17

### Changed

- **The themed gallery draws diagrams with [Pele](https://github.com/obsidianmd/pele) instead of
  Mermaid.** This applies to `renderGalleryHtml()` with a `theme`. Pele reads the same Mermaid text and
  writes plain SVG, so node and edge labels no longer clip. The page loads Pele 1.5.2 from jsDelivr,
  pinned with Subresource Integrity.
  - Node colors from `classDef` still apply. Mermaid's `look: neo`, `themeVariables` and `layout`
    settings are ignored; the page sets Pele's `--pele-*` CSS variables from the theme instead.
  - `<small>` in a label renders at full size. `<b>` and `<i>` still work.
  - If your page's Content Security Policy allows Mermaid from jsDelivr, it allows Pele too. To
    self-host, pass `peleSrc`.
- `svgToPngBlob()` (from `rasterizerScript()`) now replaces each `var()` in the SVG with the live
  element's computed value, and drops on-screen `transform` and sizing styles before drawing. A
  diagram colored by page CSS variables now exports with its colors.

### Security

- **The themed gallery sanitizes the renderer's SVG before inserting it.** Mermaid's
  `securityLevel: 'strict'` was the second layer behind `toMermaid()`'s escaping; Pele has no such
  mode. The gallery now parses Pele's output as SVG XML, keeps only the SVG elements and presentation
  attributes a flowchart uses, removes every event handler, link, `foreignObject`, `style` element and
  any `style` value that loads a URL, and inserts the parsed node. Output that doesn't parse as SVG is
  shown as an error, not inserted.

### Added

- **Single-flow galleries have PNG, SVG and PDF buttons.** PNG downloads the diagram at 2× scale. SVG
  downloads it as a vector file with its colors written in, for editing or scaling. PDF
  opens the print dialog, laid out for US Letter. A flow that is legible on one page (at least 70%
  scale) prints on one page in the orientation that fits it better. A larger flow is cut between nodes
  into strips, packed several to a page where they fit. The browser's own Print command uses the same
  layout.
- `svgToSvgBlob()` in `rasterizerScript()`: the same standalone copy as the PNG export, as an SVG file.
- `GalleryOptions.peleSrc` loads Pele from your own URL.

### Unchanged

- The legacy gallery (no `theme`), `renderFlowCards()`, `mermaidBootstrap()` and `toMermaid()` produce
  the same output as 0.12.0 and still use Mermaid.

## 0.12.0 — 2026-09-30

### Fixed

- **`NsClient.get()` and `NsWriteClient.get()` now read a list to the end.** Before this release,
  every list with more than 100 records was cut off at 100, with no error.
  - **Cause:** NetSapiens v2 returns only the first 100 records of a list when the request has no
    `limit`, and says nothing about it. Verified live: a domain with 152 users listed 100, with 158
    phone numbers listed 100, and with 112 dial rules listed 100.
  - **Who it affected:** `fetchDomainSnapshot` and `listDomains` read bare, so a domain past 100 users
    or DIDs got a call-flow diagram and entity list missing the rest, and a reseller with more than
    100 domains got a short domain list.
  - **The fix:** `get()` pages with `limit=100&start=n` until a short page. `start` is the platform's
    offset; `offset`, `page` and `skip` are ignored by the API.

### Added

- **`readAllPages(fetchPage, path, query?)`** — the paging loop, exported so a client with its own
  transport pages identically.
- **`NsIncompleteListError`** — thrown when a route ignores `start` (a page repeats) or runs past
  1,000 pages. `partial` holds the records read before it stopped.
- **`NS_LIST_PAGE_SIZE`** (100).

### Changed

- **Every `get()` without a caller-supplied `limit` or `start` now sends `limit=100&start=0`**, detail
  routes included. The API ignores the parameters on a detail route, and a single object is returned
  unchanged. A caller that passes its own `limit` or `start` (in `query` or the path) gets exactly one
  request, as before — that is how to read a single page on purpose.
- A list larger than 100 costs one request per 100 records. On Cloudflare Workers, count them toward
  the subrequest limit.

## 0.11.0 — 2026-09-10

### Added

- **`EligUser.listedInDirectory` and `EligibilityConfig.unlistedUsers` (`soft` by default, `ignore` to
  opt out) — a user whose NetSapiens directory listing is off is a soft eligibility reason, overridable
  by a reseller like the other soft categories.** `SoftCategory` gains `'unlisted'`, and the reason
  reads `not listed in the directory`. The field is tri-state on purpose: set it `true`/`false` from
  the `directory-name-visible-in-list-enabled` field, and leave it undefined when you did not read it —
  unknown is not `false`, so the rule does not fire and no consumer changes behaviour until it starts
  supplying the field. The config key is optional and defaults to `'soft'`, so an existing consumer
  that builds the config without it compiles unchanged and gets the new rule the moment it populates
  `listedInDirectory`. Precedence is unchanged: the check runs after the name and extension rules (so a
  user caught by both still reports the name reason) and before the email precondition.

## 0.10.0 — 2026-09-08

### Changed

- **`DEFAULT_DEVICE_SUFFIXES` now matches what NetSapiens ships today: `t` is SNAPmobile Tablet and the
  TeamMate Microsoft Teams connector is `tm`.** The table is four entries — `wp` SNAPmobile Web, `m`
  SNAPmobile, `t` SNAPmobile Tablet, `tm` Teams (`teams: true`) — because NetSapiens reassigned `t` to
  the mobile app on a tablet and now recommends `tm` for the connector. ⚠️ **A consumer whose TeamMate
  devices still register as `<ext>t` and who supplies no `deviceSuffixes` loses Teams detection on
  upgrade**: those devices read as handsets, so `teamsConnected` falls to 0 and `deviceCount`,
  `deviceModels` and `devices.total` rise by the same number. To keep the old behaviour, supply a legend
  — `deviceSuffixes: { …, t: { label: 'Teams', teams: true }, tm: { label: 'Teams', teams: true } }`, or
  just `t` on a deployment that has no `<ext>tm` device at all. Marking both is supported: nothing
  requires that only one suffix carries `teams`. This is the whole of the change and it is a MINOR bump
  rather than a patch because the counts move on a real deployment without any code changing.
- `resolveFlow` draws a `…t` sim-ring target or queue agent with 📱 (a mobile app) rather than 💻, and
  `…tm` with 💻. `deviceKindBySuffix` reads the same default legend, so the diagram's labels and the
  inventory's kinds still cannot drift.

## 0.9.0 — 2026-09-06

### Added

- **`e911Endpoints` — the E911 unit that is actually billed.** An Emergency Endpoint is a callback
  number, a caller name, a billing address and a vendor; it is what the carrier routes a 911 call on and
  what it charges for. `includeAddresses` now reads `/domains/{d}/addresses/endpoints` into
  `snapshot.addressEndpoints` alongside the addresses (two calls under the one flag), and the counter
  reports `e911Endpoints` with an `EndpointItem` list behind it — `itemsFor(detail, 'e911Endpoints')`,
  labelled `<callback> — <caller name>, <billing address>`. ⚠️ An endpoint record holds its callback
  NUMBER in the `emergency-address-id` field, which on an address record is that record's own `a-…` id.
- **`e911Legacy` — the pre-endpoint model, which has no API object at all.** On a legacy domain every
  user carries a blank `emergency-address-id` and a hand-set `caller-id-number-emergency`, and the
  carrier bills per one of those numbers. `e911Legacy` counts the distinct ones (a device's number counts
  when its user sets none), excluding any that is also an endpoint callback so a half-migrated domain is
  not billed twice for one place. `itemsFor(detail, 'e911Legacy')` and a `LegacyE911Item` list behind it.
  **It requires the endpoint list**: that exclusion is what keeps the two dimensions apart, so the count
  is 0 whenever `snapshot.addressEndpoints` is `undefined` (the fetch never asked). An empty array —
  asked, and the domain has none — is the state that does support a count.
- **`resolveEmergency(snapshot)`**, the one place the two E911 fallbacks are applied: a user with a
  blank `emergency-address-id` is read as referencing the domain's default address (`domain_default`),
  and one with a blank `caller-id-number-emergency` as referencing that address's endpoint. Both the
  counter and `attributeDomainInventory` read it, so the count and the site placement cannot disagree
  about who references what. **Both fallbacks are this library's inference rather than documented
  platform behaviour** — read the ⚠️ on `EmergencyModel` before relying on the placement; they fail
  closed, and they move placement rather than counts. `emergencyDigits` and `legacyEmergencyNumber` are
  exported beside it.
- `attributeDomainInventory` places endpoints and legacy numbers on **every** site that references them,
  the rule an address already had — each is a fact about a place, and a consumer billing per site needs
  all of them.

### Changed

- **`DomainInventoryDetail` gains `e911Endpoints` and `e911Legacy`**, both required. Code constructing
  one as a literal (an empty detail, a test fixture) must add the two fields; `countInventoryDetail`
  tolerates their absence at runtime so a detail serialised by an older version still counts.
- `attributeDomainInventory` now resolves the domain default before deciding an ADDRESS is unreferenced.
  A domain whose users mostly leave `emergency-address-id` blank previously reported its default address
  as `unattributed:unreferenced`; it is now attributed to those users' sites.

## 0.8.0 — 2026-09-05

### Added

- **A configurable device-suffix legend.** A device's SUFFIX is what its name carries after the extension number (`1001wp` on ext `1001` → `wp`; a bare `1001` → `''`), and `InventoryOptions.deviceSuffixes` — `{ suffix: { label, teams? } }` — says what each one means on your deployment. Compared case-insensitively.
- `DEFAULT_DEVICE_SUFFIXES`, the three suffixes NetSapiens itself ships: `wp` SNAPmobile Web, `m` SNAPmobile, `t` Teams (`teams: true`). Used whenever no legend is supplied, so a caller who passes nothing gets 0.7.0's behaviour exactly. Exported with its type `DeviceSuffixLegend`.
- `ExtensionItem.devices[]` entries carry `suffix` and `kind` — the legend's label for that suffix, `''` when the suffix is empty or the legend does not carry it. `model`, `teams`, `deviceCount`, `deviceModels` and `anyDevice` are unchanged in meaning.

### Changed

- **Teams detection is now the legend's `teams: true` suffix**, not a hardcoded `<ext>t` test, and the comparison is **case-insensitive** — a device named `1001T` is the connector 0.7.0's exact-match test counted as a handset, so a domain naming its connectors in upper case sees `teamsConnected` rise and `deviceCount`/`devices.total` fall by the same number. Under the default legend it is otherwise `<ext>t` as before; a supplied legend with no `teams` suffix — a deployment with no TeamMate — turns Teams detection off entirely, and every `<ext>t` device is a handset counted like any other. A supplied legend REPLACES the default wholesale rather than merging with it, which is the only way to express that absence.
- `resolveFlow` labels a simultaneous-ring device from `DEFAULT_DEVICE_SUFFIXES` instead of its own private table, so a suffix means one thing across the library. The labels it prints therefore change: `wp` reads **SNAPmobile Web** (was "web app") and `m` reads **SNAPmobile** (was "mobile app"). `t` is Teams as before, `r` is still "app" and anything else is still a desk phone — those two are the resolver's own fallbacks for suffixes the legend does not name, and the icons are unchanged. The resolver takes no options: a call flow is drawn from a snapshot alone.

## 0.7.0 — 2026-09-05

### Changed

- `dids.total`, `dids.tollFree` and `dids.local` now **exclude fax lines** when fax-server hosts are configured. A number handed to the fax server is billed as a fax line, not as a DID, and counting it as both would bill one number twice on a rulebook with a rule for each. `itemsFor('dids.total'|'dids.tollFree'|'dids.local')` excludes them to match — an item list longer than the count above it is a list of rows an operator cannot act on. With no hosts supplied nothing is a fax line and every one of those numbers is what it was in 0.6.0.
- `destinationOf(p, userByExt, faxServerHosts?)` takes an optional third argument. A fax line reads `to fax server`, host omitted: the alternative was `to connection`, which names plumbing rather than a destination, or a bare IP address printed beside a customer's phone number.

### Added

- `listDomainInventory(snapshot, opts?)` and `countDomainInventory(snapshot, opts?)` take `InventoryOptions` — today just `faxServerHosts`, the hosts a fax line is handed to. Matched on the trimmed `dial-rule-translation-destination-host`, case-insensitively, and on nothing else: never the `dial-rule-description`, which an operator can edit. **No host list, no fax lines** — a library that hardcoded one deployment's fax server would be wrong everywhere else. `attributeDomainInventory` is unchanged.
- `NumberItem.fax`: this number is handed to a fax server. Its `kind` is still set — a fax number is local or toll-free like any other — and its key is unchanged, so routing an existing number to the fax server does not orphan a decision recorded against it.
- `DomainInventory.dids.fax` and `.all`: the fax lines, and every phone number including them. `total + fax === all`.
- `itemsFor` paths `dids.fax` and `dids.all`.

### Fixed

- **A device's NAME is read from `device`, falling back to `aor`.** A live `/users/<ext>/devices` record names the device in `device` and frequently carries no `aor` at all, so reading `aor` alone returned `''` for every device on live data — which blanked `ExtensionItem.devices[].name` and, worse, broke the `<ext>t` Microsoft Teams test: a connector read as `teams: false` and was counted as a handset, so `teamsConnected` under-reported and `deviceCount`, `deviceModels`, `extensions.byDeviceCount` and `devices.total` all over-reported on any domain with a TeamMate connector. Where a record carries both fields, `device` wins. A snapshot carrying only `aor` is unaffected.

## 0.6.0 — 2026-09-05

### Changed

- `attributeDomainInventory`: an E911 address now carries **every** site a real extension referencing it sits on, in the new `ItemAttribution.sites`. An address is a fact about a place, and a domain split between accounts can have four sites legitimately referencing one address; placing it on a single account left every other referencing account's E911 line short. `site` is unchanged in meaning — the single site when there is exactly one, `null` otherwise — so a consumer reading only `site` still reads the unambiguous case correctly.

### Added

- `ItemAttribution.sites`: every site the item belongs to, unique and sorted. One entry wherever `site` is set, none where nothing placed it. Only an address can hold more than one.

### Removed

- The `unattributed:shared-across:<sites>` reason. A multi-site address is now attributed as `via-users:<exts>` with several `sites`, because it is placed rather than unplaceable. A consumer matching on that string must read `sites.length > 1` instead.

## 0.5.0 — 2026-09-05

### Changed

- `attributeDomainInventory`: a number routed to a system user (a queue, an attendant, a time-of-day router) now inherits that user's site, same as a real user, when it has one — a queue at the North site is a North number. Only a site-less system user still falls back to `unattributed:routed-to:<service-code>`.

### Added

- `NumberItem.destination`: where a phone number routes, in words (`to user 100 — Ann Lee`, `to queue 701 — Sales`), built by the new exported `destinationOf(p, userByExt)`.
- `NumberItem.description`: `dial-rule-description` trimmed — the note the portal writes (e.g. `Portal Created: User - 1001`).
- `usersByExt(users)`: one record per non-blank `user`, first one wins — extracted out of `attribution.ts` so there is one copy of that lookup in the library.
- `ExtensionItem.devices`: every device on the extension, in record order, connector included — `{ name, model, teams }`, `name` being the `aor` local part the portal shows (`101b`, `103t`), `model` `''` for the Teams connector, and `teams` marking that connector row. `deviceCount`/`deviceModels`/`teams` stay handset-only. Still never the MAC, SIP password or email.

## [0.4.0] — 2026-09-05

### Added

- `attributeDomainInventory(snapshot)`: which site each inventory item belongs to (`own-site`, `via-user:<ext>`, `via-users:<exts>`) or why it cannot be placed (`unattributed:no-site|routed-to:<x>|shared-across:<sites>|unreferenced|sms-user-unknown`). Pure; no account knowledge.
- `countInventoryDetail(detail)`: count a filtered item list, so a consumer scoping a domain to one site or one billing account gets counts that agree with what it kept.
- `fetchDomainSnapshot(..., { includeUserSmsNumbers: true })` → `snapshot.smsNumbersByUser` and `snapshot.smsReadFailures`, one read per real extension. `smsReadFailures` and `deviceReadFailures` are both **sorted** before they are returned: they fill under concurrency, and a consumer that prints them at an operator would otherwise reshuffle the same list between two reads.

## [0.3.1] — 2026-09-04

### Fixed

- **A derived inventory item key no longer depends on array order.** `listDomainInventory`'s
  `<kind>:~<hash>` fallback — the key a record gets when its own identity field is blank — seeded the
  hash with the record's index for `ext`, `did` and `sms`, so a re-fetch that returned the same
  records in a different order handed them different keys and orphaned every decision a consumer had
  recorded against them. The seeds are now the record's own fields only. Two blank records whose
  remaining fields are identical consequently collapse onto one key: a number with no number is not a
  countable thing, and one derived row is more honest than two that shuffle.

## [0.3.0] — 2026-09-04

### Added

- **`listDomainInventory(snapshot)`** — the per-item lists behind `countDomainInventory`'s counts:
  extensions and system users (`ExtensionItem`), phone numbers (`NumberItem`), E911 addresses
  (`AddressItem`) and SMS numbers (`SmsItem`), each with a stable `key` (`ext:100`, `did:13175550100`,
  `addr:a-1`, `sms:13175550100`). Pure, same allowlist discipline as the counts: name, site and device
  *models* are carried; a device's MAC, SIP credentials and email never are.
- **`itemsFor(detail, path)`** — the items behind one of `countDomainInventory`'s dotted-path counts
  (`extensions.total`, `extensions.byScope.<scope>`, `extensions.byServiceCode.<code>`,
  `extensions.byDeviceCount.<0|1|2|3+>`, `extensions.withAnyDevice`, `extensions.withNoDevice`,
  `transcriptionEnabled`, `teamsConnected`, `dids.total`, `dids.tollFree`, `dids.local`,
  `e911Addresses`, `smsNumbers`). Returns `undefined` — not `[]` — for a dimension with no item list
  (`devices.*`, `systemUsers.*`) or an unrecognized path.
- **`itemLabel(item)`** — one display line for any `InventoryItem`, for an operator-facing accept/reject
  list.
- **`teamsConnected`** on `DomainInventory` and `teams` on `ExtensionItem` — an extension with a
  Microsoft Teams connector device (SIP `aor` local part `<ext>t`). That connector device is excluded
  from `devices`/`deviceCount`: it is a connector, not a handset.
- **`anyDevice`** on `ExtensionItem`, and **`extensions.withAnyDevice`** / **`extensions.withNoDevice`**
  on `DomainInventory` — whether an extension has a device of any kind (`deviceCount > 0 || teams`:
  handset or Teams connector, either counts). Some operators bill on device presence alone regardless of
  count or connector type, so it is its own countable dimension rather than something a caller derives
  from `byDeviceCount` and `teamsConnected`. `itemsFor` answers both new paths; the two leaves partition
  `extensions.total`.

### Fixed

- **`fetchDomainSnapshot` no longer swallows a per-extension devices read that fails.** With
  `includeDevices`, a `/devices` call that failed with anything other than 404 was caught and treated
  the same as "no devices" — a consumer counting devices saw zero for that extension with no way to
  tell it apart from a real zero. `Snapshot` gains **`deviceReadFailures?: string[]`**: the extensions
  whose read failed, present whenever `includeDevices` was asked for (`[]` when nothing failed, absent
  otherwise). A 404 is still softened to `[]` and is not a failure.
- **A blank identity field no longer hands two records the same item key.** `ext:`, `did:`, `addr:`
  and `sms:` with nothing after the colon collided, so a consumer keying an acceptance by that key
  accepted every nameless record of that kind at once; a blank id now derives `<kind>:~<hash>` (FNV-1a
  over the record's other allowlisted label fields, plus its position for a number or SMS number,
  which nothing else distinguishes). A blank `user` also no longer reads a device whose `aor` local
  part is a bare `t` as a Teams connector, and an address with no id keeps a non-empty label.

### Changed

- **`countDomainInventory` is now a fold over `listDomainInventory`'s lists** — same output shape and
  values as before, plus `teamsConnected`, and the two can no longer disagree because one is derived
  from the other.
- Lists carry names and sites by design, unlike the counts — that is the point of a per-item list — but
  still never a MAC or a SIP credential.

## [0.2.0] — 2026-09-03

### Added

- **`countDomainInventory(snapshot)`** — counts a domain along the dimensions an operator sells on:
  extensions (by scope, by service code, by device count), system users, transcription-enabled seats,
  phone numbers split local/toll-free, E911 addresses, SMS numbers, and devices by model. Pure: it
  reads a `Snapshot` and fetches nothing.

  It returns **counts and model names only, never device records** — a NetSapiens device record carries
  the SIP registration password, and an inventory view is exactly the kind of screen that would leak one.

- **Three optional reads on `fetchDomainSnapshot`**: `includeAddresses`, `includeSmsNumbers` and
  `includeDevices`, filling `snapshot.addresses`, `snapshot.smsnumbers` and `snapshot.devicesByUser`.
  All three default to false, so a routing caller pays nothing for them.

  `includeSmsNumbers` sends `?dest=*`. The endpoint is documented as taking no parameters, and a live
  server answers 400 without `dest` or `number`.

  `includeDevices` costs one call per real extension — NetSapiens has no domain-level device list —
  and skips `system-*` users, which hold no seat.

## [0.1.9] — 2026-08-12

### Changed

- **`notUsers` now also matches the operator behind a mask.** Previously it tested only the effective
  identity, so a denied account regained the capability simply by masquerading into another account —
  the denial evaporated exactly when someone went looking for a way around it.

  This is the one place this engine is deliberately asymmetric, and the asymmetry is the point. Every
  positive condition sees the **effective** principal, so a grant follows the role currently being
  performed; masquerading is full impersonation and is meant to be. A denial is not about a role. It
  names a person, and a denial that does not survive that person impersonating someone else is not a
  denial. So `notUsers` asks both "who is acting" and "who is behind this", and refuses if either is
  named.

  Nothing else changes: a principal with no operator is judged on its own id, as before, and denying an
  account that is not behind any mask behaves identically.

  ⚠️ This **narrows** existing policies rather than widening them, so it cannot grant anyone anything
  they did not already have. If you deny an account that legitimately performs work while masquerading,
  that work is now refused — which is the intended reading of a denial, but worth knowing before
  upgrading. `notUsers` shipped one day earlier in 0.1.8; nothing should yet depend on the old
  behaviour.

## [0.1.8] — 2026-08-11

### Added

- **`PolicyRule.notUsers` — the engine's one negative condition.** A rule may now name accounts it
  excludes: `{ scopes: ['Reseller'], notUsers: ['105@acme.example'] }` admits every reseller except that
  account. It ANDs with the rest of the rule, like every other condition, so it narrows the rule it sits
  on.

  It exists because the positive form cannot express "everyone at this scope except these accounts"
  without enumerating the complement — the list of accounts that *keep* the capability — which is wrong
  the moment an account is created, and wrong silently. Naming the exception stays correct as accounts
  come and go, because the scope side is evaluated from each caller's own token rather than from a list
  anyone maintains.

  Two properties worth knowing before you use it:

  - **It does not count as a condition of its own.** A rule carrying only `notUsers` never matches.
    "Everybody except X" as a standalone rule would be an allow-all wearing an exception, and this
    engine's shape is that a rule says who it admits before it says who it does not. Pair it with
    `scopes`, `domains` or `users`.
  - **It is per-rule, not per-policy.** Rules are OR'd, so a policy compiled from a "deny this account"
    intent must carry the negation on *every* rule it emits; one bare rule re-admits the account through
    it. The selftest pins this so a consumer distributing a denial can rely on the semantics rather than
    rediscovering them.

  Additive and optional — existing policies are unaffected.

## [0.1.7] — 2026-08-04

### Changed

- **`synchronous: 'yes'` is now injected only on the operations that accept it.** `NsWriteClient`
  previously added the flag to *every* POST and PUT, and its doc comment promised "200 + the created
  resource inline" for all of them. That promise was only ever true for a minority of endpoints:
  `synchronous` is a **per-operation** capability, declared by exactly **17 operations** in the v2
  spec (core 44.4.10) and almost all of them creates. Sending it elsewhere is inert — NetSapiens
  ignores unrecognized body fields and still answers `202 Accepted` — so the code merely *looked*
  as though its writes were confirmed.

  The new `supportsSynchronous(method, path)` and the `SYNCHRONOUS_OPERATIONS` table are exported,
  so other NetSapiens clients can share one answer instead of each keeping its own drifting copy.

  **What changes in practice:** `createDevice` (`POST .../devices`) still sends the flag and still
  returns the created device with its generated SIP password inline. `updateDevice`
  (`PUT .../devices/{device}`) no longer sends it, because that operation never accepted it; its
  response was already a bare 202 acknowledgement, and `ensureNsDevice` already falls back to the
  password it just set rather than trusting an echo. No caller behaviour should change — this
  removes a field the API was discarding.

  The absence worth knowing is **`PUT /domains/{domain}/users/{user}`**: a user *update* cannot be
  made synchronous, though a user *create* can. Verified live 2026-08-03 — the flag in the body, as
  `?synchronous=yes`, as `?synchronous=true`, both, and omitted all return an identical 202. Confirm
  a user update by reading the record back; there is no response that can confirm it for you.

## [0.1.6] — 2026-07-27

### Added

- **Event Subscriptions — `NsSubscriptionsClient`, plus a pure reconciliation planner.** NetSapiens can
  POST change events to a URL you own; this is the client for managing those subscriptions and the logic
  for keeping them correct. It is a **separate class on purpose**: `NsClient` is read-only by charter, and
  `NsWriteClient` is unsuitable here for two concrete reasons — it injects `synchronous: 'yes'` into every
  write, and its `delete()` sends no body, while `DELETE /subscriptions/{id}` *requires* one
  (`subscription_id`, plus `domain` below Super User scope).

  `planSubscriptions()` is pure — no I/O, no clock — so the whole decision surface is testable and
  shareable. It only ever acts on subscriptions whose `post-url` matches a prefix you own; anything else on
  the same domain is reported, never modified. Also exported: `SUBSCRIPTION_MODELS` (the 11-value enum,
  for validating config before it reaches the API), `isSubscriptionModel`, and `nsDatetime` /
  `parseNsDatetime`.

  Four API behaviours worth knowing, all observed against a live 44.4.x core and **not** what the published
  spec says:

  * **Always send an explicit `expiresAt`.** It is honoured verbatim *even when the request is
    authenticated with a one-hour OAuth access token* — the expiry is not clamped to the credential's
    lifetime. Omitting it makes the subscription's lifetime depend on how you authenticated (an API key
    yields ~20 years; a timed token yields that token's expiry).
  * **`subscription-geo-support` behaves as `no` when omitted**, though the spec documents the default as
    `yes`. Send it explicitly or delivery is pinned to one node and stops when that node is down.
  * **Datetimes are asymmetric.** Reads return ISO-8601 with an offset; the documented *write* format is
    `YYYY-MM-DD HH:MM:SS`. `parseNsDatetime` accepts both, `nsDatetime` emits the documented form, and a
    bare timestamp is read as UTC.
  * **`error-count > 0` is normal on a healthy subscription** — one live example sat at 7 errors across
    7,195 posts while `status` stayed `active`. Treat `status === 'error'` or a sustained error *rate* as
    the signal, and do not reset the counters as routine maintenance: they are the only history the API
    keeps.

  Note also that the domain-scoped routes (`/domains/{domain}/subscriptions`, v45+) are **absent on a v44
  core**, which answers `404 No Route Found`. The flat methods are the portable ones; treat the
  domain-scoped variants as an opt-in optimization.

- **`ensureNsDevice` — device orchestration, with optional SIP password rotation.** Ensures a named device
  exists and returns its SIP registration password: read it back with a per-device GET when present
  (a device *list* may omit the password), create it when absent, or refuse to create with
  `mayCreate: false`.

  `rotateExisting` replaces the password of a device that **already existed**, and it closes a failure that
  is genuinely hard to diagnose: reusing the stored password leaves any *other* endpoint still holding it
  with valid credentials for the same address-of-record. Both clients then register, the most recent wins,
  and they trade the registration back and forth — intermittent call failures with nothing obviously wrong
  in either system. Rotate only where something has just declared the device to belong to one client (a
  deliberate activation, or a first-time provision); **not** on a per-login path, where concurrent runs
  would churn the credential and can race a re-registration.

  Rotation is **best-effort and never throws**: on failure the result carries the pre-existing password
  plus `rotated: false` and `rotateError`, because failing the whole operation over a hardening step would
  be worse than the contention it prevents. A core without the device `PUT` lands there.

  Also exported: `generateSipPassword` (alphanumeric only — the value passes through SIP digest auth and
  provisioning templates, where punctuation buys no real entropy and risks an escaping bug; characters are
  rejection-sampled rather than modulo-reduced, and at least one uppercase, one lowercase and one digit are
  guaranteed), `SIP_PW_FIELD`, and the structural `NsDeviceWriter`.

- **`NsWriteClient.updateDevice()`**, and a convenience `NsWriteClient.ensureDevice()`.
  `updateDevice` exists so a password can be rotated **in place**: deleting and recreating the device would
  discard everything else on it — emergency caller id, the provisioning MAC/model link, SRTP and transport
  settings. `ensureDevice()` is a deliberate one-line delegation to `ensureNsDevice` so the capability is
  discoverable from a client you already hold; the logic stays a standalone function because every other
  method on that class is exactly one HTTP request, and because a consumer with its own write client can
  still use it.

### Fixed

- **Auto-attendant second-level menus ("Add Tier") now render as menus, not as a dead-end prompt.** A
  keypress that opens a nested tier appears in the dialplan as `Prompt_<menu>.Case_N → Prompt <tierId>`,
  which is indistinguishable from a plain play-a-prompt option unless you notice that `Prompt_<tierId>.`
  rules also exist. The resolver drew "🔊 Play prompt \<id\>" and stopped, hiding the entire submenu. It
  now recurses into the tier with the same grammar, taking the tier's script text from the
  `/autoattendants` detail's `option-N.auto-attendant` — the two endpoints each hold half of a tier (the
  dialplan has the id but not the nesting, the detail has the nesting but no id) and join only on the
  keypress digit. Recursion is unbounded, since the dialplan grammar is; a tier keyed back to an earlier
  menu draws the existing loops-back leaf. "Repeat greeting" nodes are now per-tier, so a submenu's
  timeout no longer collapses onto the top menu's.

- **A played message is no longer drawn as a dead end.** An `Announce` keypress is followed by an
  `Announce_<id>.Done` rule saying where the call goes when the message finishes — almost always back to
  the menu. That rule was never read, so every message node terminated the flow. It is now followed;
  a return to the same menu reuses the shared "Repeat greeting" node, since it is the same behavior as
  the no-key default.

## [0.1.5] — 2026-07-22

### Added

- **`evaluateEligibility` can waive the email precondition, and says when it did.** The precondition
  exists because activation typically *emails* credentials — but on an SSO/JIT path the account is created
  from the user's own directory credentials at first sign-in and nothing is mailed, so requiring an address
  there wrongly rejects eligible users. Set `EligContext.emailNotRequired` on those paths. It waives
  **only** the email precondition — never HARD, never SOFT. The caller still decides *when* to set it; the
  engine only guarantees the outcome is identical everywhere it is.

  A waived result stays distinguishable: `EligResult.emailWaived` is `true` (and the missing address is
  stated in `reasons`) while `tier` is `'ok'`. So a caller can still branch on "eligible, but there is no
  address to mail anything to" — previously the only way to know that was to re-implement the waiver
  outside the engine, which is exactly the duplication this removes.

  Additive and backward-compatible: omit `emailNotRequired` and behavior is unchanged; `emailWaived` is
  absent unless a waiver actually happened.

## [0.1.4] — 2026-07-19

### Added

- **`NsAuthClient` — the NetSapiens OAuth2 password-grant surface.** Node-free, two jobs off one call:
  `verifyCredentials(username, password)` confirms an end user's credentials (the check an external SSO
  webhook needs), and `passwordGrant(...)` mints an access token for a reseller/admin user — an alternative
  to a static API key for the write client. Fail-closed by contract: a 4xx means "bad credentials"
  (`{ ok: false }`), while a 5xx or network error **rethrows**, so a caller can't mistake an upstream outage
  for a failed login. `ok` is true **if and only if** a non-empty `access_token` was issued (NetSapiens can
  answer `200` with an in-band error body). Reuses the `assertBareServer` SSRF guard; adds `NsAuthError`.
- **`evaluateEligibility` — a generic, deployment-neutral predicate** answering "is this NetSapiens user a
  real end-user candidate?" for any app integration. Pure; precedence is HARD (system/service users, i.e. a
  non-blank service code, and structurally-invalid extensions — never overridable) → SOFT (name matchers,
  extension lists, a no-device heuristic that only *tightens* a name match; overridable per configured
  category, or by an explicit per-request force) → an email precondition → ok. Consumers supply an
  `EligibilityConfig`; env parsing stays in the consumer.

## [0.1.3] — 2026-07-17

### Added

- **`NsWriteClient` — the write surface this library was planned to grow.** A separate class over a
  private fetch transport (`post`/`put`/`delete`, injecting `synchronous: 'yes'` so a create returns the
  created resource inline instead of a 202), with typed device methods (`getDevices`, `getDevice`,
  `createDevice`, `deleteDevice`). The read-only `NsClient` charter is untouched: reads and writes are two
  classes, so a consumer that only wants to read holds `NsClient` and has no write method to call. Both
  share the `assertBareServer` SSRF guard. Offline tests use a recording mock fetch.

### Changed

- **`NsApiError` gains an optional trailing `method`** (set by the write client, unset for reads). Purely
  additive — existing `(message, status, path, body)` call sites are unchanged.

## [0.1.2] — 2026-07-16

A security-hardening release. Every item below hardens the library **as a dependency in someone
else's app** — none is exploitable through this project's own Worker (which passes only hex accents,
fronts a single NS core, and doesn't reach the vulnerable paths), but a consumer who wired the library
up differently could be. No breaking changes to the documented API.

### Security

- **`accent` is now validated, not trusted.** `renderGalleryHtml`'s `accent` was interpolated into a
  `<style>` block raw — no escaping, no validation — while every value beside it was escaped. A host
  that sourced it per-tenant (which the doc comment invited: *"pass your own brand color… from your
  host's config"*) handed any tenant who could set an accent a `</style><script>` breakout against
  every other viewer. Non-hex values are now ignored in favour of the theme's link color.
- **`escapeHtml` now escapes quotes** (`"`, `'`). It was used in attribute position
  (`<script src="${escapeHtml(url)}">`) but escaped only `& < >`, so `mermaidSrc: 'x.js" onload="…'`
  injected an attribute. The escaping *looked* applied, which is worse than none.
- **`MemoryVerdictCache` is now bounded** (1000-entry FIFO, expired entries swept on insert). Entries
  expired only lazily on a `get()` for that same key, so an attacker sending each token once never
  triggered a sweep. A negative verdict is cached for tokens anyone can mint (correct `aud`/`iss`/`exp`
  need no signing key), so an unbounded map was a remote OOM of the isolate.
- **The verdict cache key now includes the `server`.** `verify()` keyed the cache on the token hash
  alone, so a consumer fronting two NS cores with one shared cache could be served a token validated
  against server A as `ok` for a request bound to server B (B never contacted). The key is now
  `SHA-256(server + NUL + token)`. `tokenKey(token, server?)` gained the optional argument.
- **`server` is validated as a bare host** in both `NsClient` and `verify()`. A consumer that derived
  `server` from request input would otherwise let `api.example.com@evil.example` or `evil.example#…`
  redirect the Bearer token off-origin. New exported `assertBareServer(server)`.
- **`nbf` (not-before) is now enforced.** A token dated in the future passed every local check and
  still cost an upstream `/jwt` roundtrip; `verify(…, {mode:'format', signingSecret})` even returned
  `ok:true` for it. Rejected locally now, with a 60s clock-skew leeway.
- **The read-only clients are private at runtime, not just in TypeScript.** `RingotelReadClient`'s
  transport and `NsClient`'s token were TS-`private` (erased at runtime), so the fleet API key / bearer
  token were reachable via `(client as any).http` / `.token`. They are ECMAScript `#private` now, so
  the read-only-capability guarantee the docs make actually holds when a client is handed to a
  less-trusted module.
- **`flowAnchorId` sanitizes `entity.kind`**, not just `entity.ref` — `resolveFlow` emits only four
  literal kinds so nothing it produces changes, but a hand-built `FlowGraph` can no longer put an
  unescaped string into `id="…"` / `href="#…"`.
- **The super-user scope is matched by synonym.** `can()`/policy matching now treats `Super User`,
  `superuser`, and `super-user` as one scope, closing a fail-closed lockout where a core emitting one
  spelling was denied by a policy written with another.

### Fixed

- **`NsApiError.message` is bounded to 500 chars on both branches.** The object branch previously
  `JSON.stringify`'d the whole upstream body unbounded, so a consumer logging `err.message` could log
  an arbitrarily large NS response.
- **Published `dist/` no longer points at source maps that were never shipped.** Every `.js`/`.d.ts`
  carried a `//# sourceMappingURL` comment while `files` excludes the maps, so consumers' devtools
  404'd. The publish build emits no pointer; a normal `pnpm build` still writes maps for `link:` consumers.
- **A prerelease can no longer be published as `latest`.** The release workflow derives npm's dist-tag
  from the version — prerelease ⇒ `next`, else `latest`.
- **`require()` gives an accurate error, or works.** Added `require`/`default` export conditions, so
  `require('@dszp/netsapiens-lib')` works on Node ≥22.12 (`require(esm)`) and reports `ERR_REQUIRE_ESM`
  on older Node instead of the misleading `ERR_PACKAGE_PATH_NOT_EXPORTED`.

### Documentation

- README said "three capabilities" and omitted two shipped since 0.1.0: the principal/policy engine
  (`toPrincipal` / `can` / `isAllowed`) and the `THEMES` registry.
- Doc-comments pointing at absent files (`cli.ts`, a gitignored `CLAUDE.md`) and an internal tool name
  now read generically. These ship in `dist/*.d.ts` and surface on a consumer's IDE hover.

## [0.1.1] — 2026-07-16

### Fixed

- **`package.json` is now exported.** `exports` restricted the subpath map to `.`, so any consumer or
  tool reading `@dszp/netsapiens-lib/package.json` — bundlers, version checks, some test runners — hit
  `ERR_PACKAGE_PATH_NOT_EXPORTED`. Added the conventional `"./package.json": "./package.json"`.

### Notes

- First release published by CI via **OIDC trusted publishing**, so this is the first version to carry
  a **provenance attestation**. (`0.1.0` was published by hand out of necessity: npm can only attach a
  trusted publisher to a package that already exists.)

## [0.1.0] — 2026-07-15

Initial public release.

### Added

- **`NsClient` + `fetchDomainSnapshot`** — read-only NetSapiens API v2 client. `get()` is the entire
  surface, by charter.
- **`verify` / `validateJwtFormat` / `assertClaims`** — `ns_t` validation with a pluggable
  `VerdictCache`, a cheap local gate before any roundtrip, and `forceFresh` for the revocation window.
- **`resolveFlow` / `listEntities`** — deterministic domain snapshot → normalized `FlowGraph`.
- **`toMermaid`, `renderGalleryHtml`, `renderFlowCards`, `rasterizerScript`** — renderers that return
  strings; the caller picks the sink.
- **`THEMES`** — a vendor-neutral theme registry (node palettes + Mermaid base/look + app chrome) as
  plain data.
- **`toPrincipal` / `can` / `isAllowed`** — masking-aware identity normalization and a declarative,
  fail-closed policy engine.

### Notes

- **Zero runtime dependencies. Node-free**: the same built output runs unchanged in a Cloudflare
  Worker, in Node, and in the browser. `tsconfig` sets `types: []` and omits `@types/node`, so a stray
  `node:*` import fails the build.
- **Nothing is bound to a particular deployment.** `NsClient` requires `server`; `verify()` requires
  `expectedIss` (one host or a list, exact match) unless you opt out with `validateIss: false`, and
  fails closed when neither is given. Only `aud` has a default (`"ns"`), because the platform fixes it
  for everyone.
- **`verify()` cannot check the signature locally.** `ns_t` is HS256 with a core-held secret and no
  public JWKS, so the live `GET /jwt` call is the signature and revocation authority; `mode: 'format'`
  never means "authenticated" without a `signingSecret`. See ARCHITECTURE.md.

[Unreleased]: https://github.com/dszp/netsapiens-lib/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/dszp/netsapiens-lib/releases/tag/v0.1.2
[0.1.1]: https://github.com/dszp/netsapiens-lib/releases/tag/v0.1.1
[0.1.0]: https://github.com/dszp/netsapiens-lib/releases/tag/v0.1.0
