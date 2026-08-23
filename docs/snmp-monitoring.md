# SNMP monitoring

Poll network devices over SNMP from the NOC server itself, and choose exactly
which MIB objects to collect from each one.

- Feature id: `snmp-monitoring` (Settings → Features → SNMP monitoring)
- Page: **Network → SNMP Monitoring** (`/snmp`)
- API: `/api/snmp/*`
- Storage: `data/snmp.json` (devices) and `data/mibs/*.mib` (uploaded modules)

---

## Where the SNMP software runs

**There is nothing to install for polling.** The SNMP *manager* — the side that
sends the GET and walk requests — is part of the API server (`apps/server`), so
it runs wherever you host the portal. No collector, no agent, no sidecar. When
the process starts it schedules a poll cycle and keeps cycling for as long as it
runs, whether or not anyone has the portal open; when it shuts down the schedule
stops with it.

Requirements on the host:

- **Outbound UDP/161** to every device you want to poll (SNMP is UDP; a firewall
  that only permits TCP will time out).
- Nothing else. No root, no raw sockets, no native modules.

On each *device*, the SNMP **agent** must be enabled and must accept this
server's address — that is configuration on the switch, router or server being
monitored, not here.

### Monitoring the NOC host itself

If you also want the portal's own machine in the fleet, that machine needs an
SNMP agent (`snmpd`) like any other device. Install it from **Settings → Features
→ SNMP monitoring → Ubuntu agent**. Set the address, allowed source, location,
contact and community, explicitly enable server-side installation, save, then
choose **Install Ubuntu agent**.

The action is admin-only, supports Ubuntu, backs up an existing config, and
requires the portal service to run as root or have passwordless sudo access. To
run the same installer manually:

```bash
printf '%s\n%s\n%s\n%s\n%s\n' \
  'unguessable-community' '127.0.0.1' '127.0.0.1' \
  'Cairo data centre, rack A1' 'noc@example.com' \
  | sudo ./scripts/install-local-snmp-agent.sh
```

The script installs the `net-snmp` agent, applies the configured listen address
and allowed source, gives it a read-only community, and starts it. Then add the
host as a device in the portal with port `161` and the same community. Nothing
about the poller changes — the NOC host is just another target.

To do it by hand instead, on Debian/Ubuntu:

```bash
sudo apt-get install -y snmpd
# in /etc/snmp/snmpd.conf
agentAddress udp:127.0.0.1:161
rocommunity <community-string> 127.0.0.1
sysLocation  Data centre, rack A1
sysContact   noc@example.com
sudo systemctl enable --now snmpd
snmpwalk -v2c -c <community-string> 127.0.0.1 system   # verify
```

Keep the agent read-only (`rocommunity`, never `rwcommunity`) and never expose
it to an untrusted network — SNMP v1/v2c community strings travel in clear text.

---

## Settings

| Setting | Meaning |
| ------- | ------- |
| Poll interval | How often every enabled device is polled. 60s suits most access switches. |
| Request timeout | How long to wait for a reply before retrying. |
| Retries | Extra attempts after a timeout. SNMP is UDP; one retry absorbs a dropped packet. |
| Concurrent polls | How many devices are polled at once. |
| Failures before "Down" | Consecutive failed polls before a device is reported down. |
| Default SNMP version | Applied to new devices. |
| Default community string | Used by v1/v2c devices with no community of their own. Encrypted at rest. |
| Walk row limit | Caps rows kept from a table walk, so one large chassis cannot flood a cycle. |
| Agent listen address | IPv4 address where the optional Ubuntu `snmpd` agent listens. |
| Allowed polling source | IPv4 address or CIDR permitted to query the local agent. |
| Agent location / contact | Values reported as `sysLocation` and `sysContact`. |
| Agent community string | Read-only v2c community used by the installed local agent. |
| Allow server-side installation | Explicit safety gate for the Ubuntu install action. |

Every one of these can also come from the environment
(`NOC_SNMP_MONITORING_POLL_INTERVAL_SECONDS`, and so on), in which case the
Settings page shows it locked.

Turning the feature **off** stops the poll loop. The page then says polling is
paused and shows the last known state rather than pretending the data is fresh.

---

## Adding a device

Network → SNMP Monitoring → **Add device** (admin only).

- **Host / port** — the agent's address; port defaults to 161.
- **Type** — router, switch, firewall, server, access point, gateway or other.
- **Branch** — optional inventory branch; standalone devices remain uncoupled.
- **Version** — v1, v2c or v3.
  - v1/v2c need a **community string**. Leave it blank to use the default from
    Settings.
  - v3 needs a **security name**, a **security level**, and the matching
    **authentication** and **privacy** keys (8 characters minimum).
- **Poll this device on the schedule** — turn it off to keep a device on file
  without polling it.

Credentials are encrypted with `SETTINGS_ENCRYPTION_KEY` (AES-256-GCM) before
they touch disk and are never sent to the browser: an edit form shows
"Stored — leave blank to keep", and saving with the field blank keeps the stored
value. Losing the encryption key means re-entering every credential.

**Test** does one round trip and reports what answered. **Poll now** runs a full
collection immediately, outside the schedule.

---

## Adding MIBs

The MIB library tab lists everything the portal can resolve. It ships with
`SNMPv2-MIB`, `RFC1213-MIB`, `RFC1158-MIB` and `IF-MIB`, which covers the system
group and interface counters on virtually every agent.

To add a vendor MIB, upload the `.mib` / `.txt` file. It is parsed on upload:

- a file that is not a MIB module, or that the parser rejects, is refused with
  the reason and never written to `data/`;
- a module whose name is already loaded is refused — remove the old one first;
- if the module imports definitions from other modules you have not uploaded,
  the library flags them as **missing imports**. Its objects still load, but
  types may be incomplete — upload the imported modules too.

Then open a device and pick objects from the module. Each object becomes:

- a **single value** (a GET; a scalar OID gets `.0` appended automatically if you
  leave it off), or
- a **table walk** (every row — one per interface, sensor, disk…), capped by the
  walk row limit.

You can also type an OID directly if you do not have the MIB file. The label is
yours; the OID must be dotted numbers.

Removing a MIB module does **not** stop collection: devices poll OIDs, not
module names.

---

## What is stored, and what is not

**The browser never triggers an SNMP request to read a value.** The poller runs
on its own schedule and writes every result to the collector store; the SNMP
pages read what is stored. However many operators have the page open, and
however fast they refresh, the device sees exactly one query per cycle.

Two things are kept per device:

- the **latest snapshot** — state, system info and every reading, walk tables
  included. This is what the device page renders, and it survives a restart.
- a **sample window** — one small point per cycle holding the state, the round
  trip time and every *scalar* numeric reading, kept for `retentionSeconds`
  (default one hour). Walk tables are not sampled: a table is not one number,
  and pretending otherwise would be inventing data.

A snapshot older than the retention window is **not** replayed at boot. It is
not the current state of anything, and showing it as fresh is the one thing an
NOC must never do — the device reads "unknown" until the next cycle instead.

`GET /api/snmp/devices/:id/history` serves the window; `?windowSeconds=` narrows
it, and is clamped to the configured retention.

### Collecting on demand

`POST /api/snmp/devices/:id/collect` (operator) asks the server to run a cycle
for one device now rather than waiting. It is still the poller doing the work
and the result still arrives through the store — the button only removes the
wait. Two guards keep it from becoming a flood:

- **Throttled per device** by `manualCollectMinIntervalSeconds` (default 15s).
  Too soon returns `429` with a `Retry-After` header.
- **Deduplicated** — concurrent requests, and the scheduled cycle itself, share
  one in-flight poll.

Retention beyond an hour belongs in a time-series store (see ARCHITECTURE.md §5)
rather than in this window; the sample shape is already the right handoff point.

---

## Troubleshooting

| Symptom | Cause |
| ------- | ----- |
| "No answer before the timeout" | Blocked UDP/161, wrong port, or the agent does not permit this server's IP. |
| "No community string for this device…" | Neither the device nor Settings has a community for v1/v2c. |
| "SNMPv3 needs a security (user) name" | The device is set to v3 without a user. |
| Object shows "The agent returned no value" | The agent does not implement that OID. |
| A walk returns fewer rows than expected | The walk row limit trimmed it; raise it in Settings. |

`POST /api/snmp/devices/:id/test` returns the same message the UI shows, which
makes it easy to check from the server with `curl` while debugging.
