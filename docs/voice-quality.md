# Voice quality ingestion

The Voice Quality page reads completed call records from `POST /api/voice-quality/calls`.
An administrator may submit a batch with their signed-in session. Automated collectors
should configure **Settings → Voice Quality → Collector ingest token** and send the same
value as an `Authorization: Bearer …` header.

```http
POST /api/voice-quality/calls
Authorization: Bearer <collector ingest token>
Content-Type: application/json

{
  "calls": [{
    "externalId": "ucm-a:1712345678.42",
    "startedAt": "2026-08-19T02:15:00Z",
    "endedAt": "2026-08-19T02:18:12Z",
    "durationSeconds": 192,
    "direction": "outbound",
    "disposition": "answered",
    "caller": "201",
    "callee": "+2025550101",
    "branchId": "<portal branch id>",
    "ucmId": "<portal UCM id>",
    "codec": "G.711 A-law",
    "mosLq": 4.31,
    "jitterMs": 8.2,
    "packetLossPercent": 0.1,
    "latencyMs": 72,
    "source": "ucm-cdr-collector"
  }]
}
```

`externalId` should be stable per source. The API derives an idempotent record ID from
`source + externalId`, so resending a call updates it instead of creating a duplicate.
Quality fields may be `null` when the source does not report them; the portal displays
those calls as **Not reported** rather than inventing a score. Batches accept up to 1,000
calls. Retention and MOS classification thresholds are configurable in Settings.
