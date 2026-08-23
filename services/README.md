# Isolated services

`services/` is the 24/7 data plane. It is a separate Python process from both
the Express API and the React dashboard. A web deployment can restart without
interrupting a collection cycle.

Each module under `services/scripts/` exports one `ServiceSpec` and one async
collection function. The shared runner handles discovery, scheduling,
heartbeats, timeouts, run history, errors, and immediate-run commands. A script
only fetches or derives its data and returns a JSON-safe result.

## Run locally

```bash
# Uses DATA_DIR/services.json when DATABASE_URL is not set.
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

1. Add `services/scripts/my_service.py` with a `ServiceSpec` and `collect`.
2. Import it in `services/catalog.py`.
3. Restart the runner once so it syncs the definition.

The service immediately gains persisted cycle configuration, enable/disable,
heartbeat monitoring, bounded history, timeout handling, and “Run now.” Do not
put credentials in a result: `lastResult` is deliberately visible to every
signed-in portal user.

Set `execution_mode="on_demand"` on the `ServiceSpec` when a new script should
never run automatically. An administrator can also change any registered script
between **Scheduled** and **On demand** from the dashboard. On-demand scripts run
only after `POST /api/services/:id/run`; the runner heartbeat does not execute
their collection function.

## Keep it running

Use a process supervisor in production. An example systemd unit lives at
`deploy/noc-services.service`; replace its paths and user before enabling it.
