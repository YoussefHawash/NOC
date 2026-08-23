# Isolated services

`services/` is the 24/7 data plane. It is a separate Python process from both
the Express API and the React dashboard. A web deployment can restart without
interrupting a collection cycle.

Each catalog module under `services/scripts/` exports a `ServiceSpec`. The
Python runner handles discovery, scheduling, heartbeats, timeouts, run history,
errors, and immediate-run commands. It launches a one-shot Python collector
in a separate process; that module contacts monitored systems, writes snapshots
to the shared store, and returns a JSON-safe summary. Express never performs the
SNMP or ICMP/TCP requests.

## Run locally

```bash
# Uses DATA_DIR/services.json when DATABASE_URL is not set.
python3 -m pip install -r services/requirements.txt
pnpm features:export
python3 -m services
```

`pnpm dev` starts this process together with the API and web app. The runner
automatically registers every catalog entry, and the Services dashboard appears
at `/`.

## Run against PostgreSQL

```bash
python3 -m venv .venv
.venv/bin/pip install -r services/requirements.txt
pnpm db:deploy
DATABASE_URL=postgresql://... .venv/bin/python -m services
```

The API and Python runner must use the same `DATABASE_URL`. PostgreSQL is the
production control plane; JSON is a single-machine development adapter.

## Add a service

1. Add a one-shot collector such as `services/scripts/my_service.py`.
2. Add its small Python `ServiceSpec` wrapper and import that wrapper in
   `services/catalog.py`.
3. Restart the runner so it replaces the registered catalog.

The service immediately gains persisted cycle configuration, enable/disable,
heartbeat monitoring, bounded history, timeout handling, and “Run now.” Only
the collector process may contact the external system. Do not put credentials
in a result: `lastResult` is visible to every signed-in portal user.

Set `execution_mode="on_demand"` on the `ServiceSpec` when a new script should
never run automatically. An administrator can also change any registered script
between **Scheduled** and **On demand** from the dashboard. On-demand scripts run
only after `POST /api/services/:id/run`; the runner heartbeat does not execute
their collection function.

UCM collection is intentionally split in two, with both collectors using the
read-only Grandstream SNMP MIB. `ucm` collects the slower PBX identity, calls,
resources, network state, trunks, and security events. `ucm-extensions` walks
the live extension table independently and defaults to a one-second cycle, so
changing live-call cadence does not multiply the larger system walk.

Grandstream HTTPS control is deliberately outside these collectors. Add future
setting mutations as a separate control module and credential namespace so
monitoring remains available when control is unconfigured or unavailable.

## Keep it running

Use a process supervisor in production. An example systemd unit lives at
`deploy/noc-services.service`; replace its paths and user before enabling it.
