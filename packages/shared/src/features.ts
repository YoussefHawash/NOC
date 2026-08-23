import type { FeatureManifest, SettingField, SidebarLayout } from './types.js';

/**
 * THE FEATURE REGISTRY
 * ====================
 * Every capability of the portal is declared here exactly once. A manifest
 * drives three things automatically, with no extra wiring:
 *
 *   1. the sidebar entry            (via `nav`)
 *   2. the Settings page section    (via `settings`)
 *   3. server-side config resolution (`getFeatureConfig(id)`)
 *
 * To add a feature: append a manifest, then create its page component and,
 * if it needs one, its API router. Nothing else needs to know it exists.
 */

/** Small helper so manifests stay declarative and typo-resistant. */
function defineFeature(manifest: FeatureManifest): FeatureManifest {
  return manifest;
}

export const FEATURES: FeatureManifest[] = [
  /* ---------------------------------------------------------------- */
  /* Platform                                                          */
  /* ---------------------------------------------------------------- */
  defineFeature({
    id: 'platform',
    name: 'Portal',
    description: 'Identity of this NOC instance and defaults applied everywhere.',
    category: 'platform',
    icon: 'Settings',
    alwaysOn: true,
    enabledByDefault: true,
    settings: [
      {
        key: 'portalName',
        label: 'Portal name',
        type: 'text',
        description: 'Shown in the sidebar header and browser title.',
        defaultValue: 'NOC Portal',
        required: true,
        group: 'Identity',
      },
      {
        key: 'organizationName',
        label: 'Organization',
        type: 'text',
        placeholder: 'Acme Corp',
        group: 'Identity',
      },
      {
        key: 'logo',
        label: 'Organization logo',
        type: 'image',
        description: 'Shown in the portal sidebar. Use a compact PNG, JPEG or WebP with a transparent background when possible.',
        accept: ['image/png', 'image/jpeg', 'image/webp'],
        maxBytes: 262144,
        group: 'Identity',
      },
      {
        key: 'environment',
        label: 'Environment',
        type: 'select',
        description: 'Rendered as a badge so operators always know where they are.',
        defaultValue: 'production',
        options: [
          { value: 'production', label: 'Production' },
          { value: 'staging', label: 'Staging' },
          { value: 'lab', label: 'Lab' },
        ],
        group: 'Identity',
      },
      {
        key: 'timezone',
        label: 'Display timezone',
        type: 'text',
        description: 'IANA timezone used for timestamps. Blank uses the browser timezone.',
        placeholder: 'Africa/Cairo',
        group: 'Regional',
      },
      {
        key: 'uiRefreshSeconds',
        label: 'UI auto-refresh',
        type: 'duration',
        description: 'How often live views re-fetch from the API.',
        defaultValue: 30,
        min: 5,
        max: 600,
        group: 'Regional',
      },
      {
        key: 'retentionDays',
        label: 'Metric retention',
        type: 'number',
        description: 'Days of historical telemetry to keep before roll-up.',
        defaultValue: 90,
        min: 1,
        max: 3650,
        group: 'Data',
      },
      {
        key: 'supportContact',
        label: 'Support contact',
        type: 'text',
        placeholder: 'noc@example.com',
        description: 'Surfaced on error screens so users know who to call.',
        group: 'Data',
      },
    ],
  }),

  defineFeature({
    id: 'microsoft-sso',
    name: 'Microsoft Entra ID SSO',
    description:
      'Single sign-on against Microsoft Entra ID. These values are read from the environment because they are needed before anyone can sign in.',
    category: 'platform',
    icon: 'Microsoft',
    alwaysOn: true,
    enabledByDefault: true,
    docsUrl: 'https://learn.microsoft.com/entra/identity-platform/quickstart-register-app',
    settings: [
      {
        key: 'tenantId',
        label: 'Directory (tenant) ID',
        type: 'text',
        envVar: 'AZURE_TENANT_ID',
        envOnly: true,
        required: true,
        group: 'Application',
      },
      {
        key: 'clientId',
        label: 'Application (client) ID',
        type: 'text',
        envVar: 'AZURE_CLIENT_ID',
        envOnly: true,
        required: true,
        group: 'Application',
      },
      {
        key: 'clientSecret',
        label: 'Client secret',
        type: 'secret',
        envVar: 'AZURE_CLIENT_SECRET',
        envOnly: true,
        required: true,
        group: 'Application',
      },
      {
        key: 'redirectUri',
        label: 'Redirect URI',
        type: 'url',
        description: 'Must match the redirect URI registered in Entra exactly.',
        envVar: 'AZURE_REDIRECT_URI',
        envOnly: true,
        required: true,
        group: 'Application',
      },
      {
        key: 'adminRole',
        label: 'Admin app role',
        type: 'text',
        description: 'App role value in the ID token that grants full access.',
        defaultValue: 'NOC.Admin',
        envVar: 'ENTRA_ADMIN_ROLE',
        envOnly: true,
        group: 'Role mapping',
      },
      {
        key: 'operatorRole',
        label: 'Operator app role',
        type: 'text',
        description: 'App role that may acknowledge alerts and run actions.',
        defaultValue: 'NOC.Operator',
        envVar: 'ENTRA_OPERATOR_ROLE',
        envOnly: true,
        group: 'Role mapping',
      },
    ],
  }),

  /* ---------------------------------------------------------------- */
  /* Operations                                                        */
  /* ---------------------------------------------------------------- */
  defineFeature({
    id: 'dashboard',
    name: 'Services dashboard',
    description: 'Operate the isolated Python workers that collect and persist monitoring data.',
    category: 'monitoring',
    icon: 'LayoutDashboard',
    alwaysOn: true,
    enabledByDefault: true,
    nav: { path: '/', label: 'Services', icon: 'LayoutDashboard', order: 10, section: 'operations' },
    settings: [],
  }),

  defineFeature({
    id: 'alerts',
    name: 'Alerts',
    description: 'Alert stream, acknowledgement and escalation rules.',
    category: 'monitoring',
    icon: 'TriangleAlert',
    enabledByDefault: true,
    nav: { path: '/alerts', label: 'Alerts', icon: 'TriangleAlert', order: 20, section: 'operations' },
    settings: [
      {
        key: 'minSeverity',
        label: 'Minimum severity to record',
        type: 'select',
        defaultValue: 'warning',
        options: [
          { value: 'info', label: 'Info' },
          { value: 'warning', label: 'Warning' },
          { value: 'critical', label: 'Critical' },
        ],
        group: 'Rules',
      },
      {
        key: 'dedupeWindowSeconds',
        label: 'Deduplication window',
        type: 'duration',
        description: 'Identical alerts inside this window collapse into one.',
        defaultValue: 300,
        min: 0,
        max: 86400,
        group: 'Rules',
      },
      {
        key: 'autoAckAfterSeconds',
        label: 'Auto-resolve after recovery',
        type: 'duration',
        description: 'Close an alert automatically once the device has been healthy this long. 0 disables.',
        defaultValue: 600,
        min: 0,
        max: 86400,
        group: 'Rules',
      },
      {
        key: 'escalationEnabled',
        label: 'Enable escalation',
        type: 'boolean',
        description: 'Notify the on-call chain when a critical alert stays unacknowledged.',
        defaultValue: false,
        group: 'Escalation',
      },
      {
        key: 'escalateAfterSeconds',
        label: 'Escalate after',
        type: 'duration',
        defaultValue: 900,
        min: 60,
        max: 86400,
        group: 'Escalation',
      },
    ],
  }),

  defineFeature({
    id: 'diagnostics',
    name: 'Diagnostics',
    description: 'Run one-off reachability and TCP port checks while troubleshooting.',
    category: 'monitoring',
    icon: 'Wrench',
    enabledByDefault: true,
    nav: {
      path: '/diagnostics',
      label: 'Diagnostics',
      icon: 'Wrench',
      order: 30,
      section: 'operations',
      minRole: 'operator',
    },
    settings: [],
  }),

  defineFeature({
    id: 'tunnel-watchdog',
    name: 'Tunnel Watchdog',
    description:
      'Continuously ping branch firewalls from this server and retain a seven-day tunnel availability history.',
    category: 'monitoring',
    icon: 'ShieldCheck',
    enabledByDefault: true,
    nav: {
      path: '/tunnel-watchdog',
      label: 'Tunnel Watchdog',
      icon: 'ShieldCheck',
      order: 35,
      section: 'operations',
    },
    settings: [
      {
        key: 'pollIntervalSeconds',
        label: 'Ping interval',
        type: 'duration',
        description: 'How often the API server pings every enabled firewall.',
        defaultValue: 60,
        min: 10,
        max: 3600,
        required: true,
        group: 'Polling',
      },
      {
        key: 'timeoutSeconds',
        label: 'Ping timeout',
        type: 'duration',
        description: 'How long the server waits for a firewall to reply.',
        defaultValue: 3,
        min: 1,
        max: 30,
        required: true,
        group: 'Polling',
      },
      {
        key: 'maxConcurrentPings',
        label: 'Concurrent pings',
        type: 'number',
        description: 'Maximum firewall probes running at the same time.',
        defaultValue: 10,
        min: 1,
        max: 100,
        group: 'Polling',
      },
      {
        key: 'failuresBeforeDown',
        label: 'Failures before Down',
        type: 'number',
        description: 'A shorter failure streak is shown as degraded to absorb an isolated lost packet.',
        defaultValue: 2,
        min: 1,
        max: 10,
        group: 'Health rules',
      },
      {
        key: 'degradedLatencyMs',
        label: 'Degraded latency',
        type: 'number',
        description: 'Successful replies at or above this latency are marked degraded.',
        defaultValue: 250,
        min: 1,
        max: 10000,
        group: 'Health rules',
      },
      {
        key: 'retentionSeconds',
        label: 'Sample retention',
        type: 'duration',
        description:
          'How far back the per-check sample window reaches. This is the high-resolution latency history behind the live view; the seven-day availability rollup is kept separately.',
        defaultValue: 3600,
        min: 300,
        max: 86400,
        required: true,
        group: 'History',
      },
      {
        key: 'manualCollectMinIntervalSeconds',
        label: 'Minimum gap between manual collections',
        type: 'duration',
        description:
          'Shortest time between two operator-triggered "Collect now" runs for the same tunnel. The portal reads from the stored window, so this only limits the button — it stops a refresh from becoming a flood.',
        defaultValue: 15,
        min: 5,
        max: 3600,
        group: 'History',
      },
    ],
  }),

  defineFeature({
    id: 'ucm',
    name: 'UCM Fleet',
    description:
      'Monitor Grandstream UCM availability, SIP trunks, registered extensions, and their branch tunnel context.',
    category: 'monitoring',
    icon: 'PhoneCall',
    enabledByDefault: true,
    nav: {
      path: '/ucm',
      label: 'UCM Fleet',
      icon: 'PhoneCall',
      order: 37,
      section: 'operations',
    },
    settings: [
      {
        key: 'pollIntervalSeconds',
        label: 'UCM refresh interval',
        type: 'duration',
        description: 'How often the API server refreshes every enabled UCM.',
        defaultValue: 60,
        min: 15,
        max: 3600,
        required: true,
        group: 'Polling',
      },
      {
        key: 'timeoutSeconds',
        label: 'Request timeout',
        type: 'duration',
        description: 'Maximum time allowed for each UCM API request.',
        defaultValue: 8,
        min: 2,
        max: 60,
        required: true,
        group: 'Polling',
      },
      {
        key: 'maxConcurrentPolls',
        label: 'Concurrent UCM polls',
        type: 'number',
        defaultValue: 4,
        min: 1,
        max: 20,
        group: 'Polling',
      },
      {
        key: 'retentionSeconds',
        label: 'Sample retention',
        type: 'duration',
        description:
          'How far back the collected sample window reaches. Every UCM page reads from this store rather than from the appliance, so this is exactly how much history an operator can scroll.',
        defaultValue: 3600,
        min: 300,
        max: 86400,
        required: true,
        group: 'History',
      },
      {
        key: 'manualCollectMinIntervalSeconds',
        label: 'Minimum gap between manual collections',
        type: 'duration',
        description:
          'Shortest time between two operator-triggered "Collect now" runs for the same UCM. The portal reads from the stored window, so this only limits the button — it stops a refresh from becoming a flood.',
        defaultValue: 15,
        min: 5,
        max: 3600,
        group: 'History',
      },
    ],
  }),

  defineFeature({
    id: 'ucm-extensions',
    name: 'Extensions',
    description: 'Search extension names, registered IP addresses, endpoint types, and live status by branch.',
    category: 'monitoring',
    icon: 'Users',
    enabledByDefault: true,
    nav: {
      path: '/extensions',
      label: 'Extensions',
      icon: 'Users',
      order: 38,
      section: 'operations',
    },
    settings: [],
  }),

  defineFeature({
    id: 'voice-quality',
    name: 'Voice Quality',
    description: 'Track per-call MOS, jitter, packet loss, latency, codecs, and quality history across every branch.',
    category: 'monitoring',
    icon: 'Activity',
    enabledByDefault: true,
    nav: {
      path: '/voice-quality',
      label: 'Voice Quality',
      icon: 'Activity',
      order: 39,
      section: 'operations',
    },
    settings: [
      {
        key: 'poorMosThreshold',
        label: 'Poor call threshold',
        type: 'number',
        description: 'Calls below this MOS-LQ value are classified as poor and surfaced for investigation.',
        defaultValue: 3,
        min: 1,
        max: 4.9,
        group: 'Quality bands',
      },
      {
        key: 'fairMosThreshold',
        label: 'Fair call threshold',
        type: 'number',
        defaultValue: 3.5,
        min: 1.1,
        max: 5,
        group: 'Quality bands',
      },
      {
        key: 'goodMosThreshold',
        label: 'Good call threshold',
        type: 'number',
        defaultValue: 4,
        min: 1.2,
        max: 5,
        group: 'Quality bands',
      },
      {
        key: 'retentionDays',
        label: 'Call history retention',
        type: 'number',
        description: 'Completed call records older than this are removed when a new batch is received.',
        defaultValue: 90,
        min: 1,
        max: 3650,
        group: 'Data',
      },
      {
        key: 'ingestToken',
        label: 'Collector ingest token',
        type: 'secret',
        description: 'Bearer token used by external CDR or RTP-quality collectors. Stored encrypted and never returned to the browser.',
        group: 'Data',
      },
    ],
  }),

  /* ---------------------------------------------------------------- */
  /* Inventory                                                         */
  /* ---------------------------------------------------------------- */
  defineFeature({
    id: 'branches',
    name: 'Branches',
    description: 'Sites and their locations across the network.',
    category: 'monitoring',
    icon: 'Building2',
    enabledByDefault: true,
    nav: { path: '/branches', label: 'Branches', icon: 'Building2', order: 30, section: 'inventory' },
    settings: [
      {
        key: 'source',
        label: 'Inventory source',
        type: 'select',
        description: 'Where the branch list comes from.',
        required: true,
        options: [
          { value: 'manual', label: 'Managed in this portal' },
          { value: 'api', label: 'Synced from an external system' },
        ],
        group: 'Source',
      },
      {
        key: 'syncEndpoint',
        label: 'Sync endpoint',
        type: 'url',
        placeholder: 'https://cmdb.example.com/api/v1/sites',
        description: 'Only used when the inventory source is an external system.',
        group: 'Source',
      },
      {
        key: 'syncApiKey',
        label: 'Sync API key',
        type: 'secret',
        description: 'Sent as `Authorization: Bearer <key>`.',
        group: 'Source',
      },
      {
        key: 'syncIntervalSeconds',
        label: 'Sync interval',
        type: 'duration',
        defaultValue: 3600,
        min: 60,
        max: 86400,
        group: 'Source',
      },
    ],
  }),

  defineFeature({
    id: 'topology',
    name: 'Topology',
    description: 'Link-level view of how branches connect back to the core.',
    category: 'monitoring',
    icon: 'Network',
    enabledByDefault: false,
    nav: { path: '/topology', label: 'Topology', icon: 'Network', order: 50, section: 'inventory' },
    settings: [
      {
        key: 'layout',
        label: 'Default layout',
        type: 'select',
        defaultValue: 'hierarchical',
        options: [
          { value: 'hierarchical', label: 'Hierarchical' },
          { value: 'force', label: 'Force-directed' },
          { value: 'geographic', label: 'Geographic' },
        ],
      },
      {
        key: 'discoveryEnabled',
        label: 'Enable LLDP/CDP discovery',
        type: 'boolean',
        defaultValue: false,
      },
    ],
  }),

  defineFeature({
    id: 'snmp-monitoring',
    name: 'SNMP monitoring',
    description:
      'Poll network devices over SNMP from this server. Add a device, attach the MIB objects you care about, and the built-in poller collects them on a schedule.',
    category: 'monitoring',
    icon: 'Router',
    enabledByDefault: false,
    nav: { path: '/snmp', label: 'SNMP Monitoring', icon: 'Router', order: 40, section: 'network' },
    settings: [
      {
        key: 'pollIntervalSeconds',
        label: 'Poll interval',
        type: 'duration',
        description:
          'How often every enabled device is polled. Shorter intervals cost more CPU on the device than on this server — 60s suits most access switches.',
        defaultValue: 60,
        min: 10,
        max: 86400,
        required: true,
        group: 'Polling',
      },
      {
        key: 'timeoutSeconds',
        label: 'Request timeout',
        type: 'duration',
        description: 'How long to wait for a reply before the attempt is retried.',
        defaultValue: 5,
        min: 1,
        max: 60,
        required: true,
        group: 'Polling',
      },
      {
        key: 'retries',
        label: 'Retries',
        type: 'number',
        description: 'Extra attempts after the first timeout. SNMP is UDP — one retry absorbs a dropped packet.',
        defaultValue: 1,
        min: 0,
        max: 5,
        group: 'Polling',
      },
      {
        key: 'maxConcurrentPolls',
        label: 'Concurrent polls',
        type: 'number',
        description: 'How many devices are polled at once. Raise it for large fleets, lower it on a small VM.',
        defaultValue: 10,
        min: 1,
        max: 200,
        group: 'Polling',
      },
      {
        key: 'failuresBeforeDown',
        label: 'Failures before "Down"',
        type: 'number',
        description: 'Consecutive failed polls before a device is reported down. Absorbs a single lost packet.',
        defaultValue: 2,
        min: 1,
        max: 10,
        group: 'Polling',
      },
      {
        key: 'defaultVersion',
        label: 'Default SNMP version',
        type: 'select',
        description: 'Used for new devices. v3 is the only version with authentication and encryption.',
        defaultValue: '2c',
        required: true,
        options: [
          { value: '1', label: 'v1' },
          { value: '2c', label: 'v2c' },
          { value: '3', label: 'v3 (authenticated)' },
        ],
        group: 'Credentials',
      },
      {
        key: 'defaultCommunity',
        label: 'Default community string',
        type: 'secret',
        description:
          'Used for v1/v2c devices that have no community of their own. Stored encrypted and never sent to the browser.',
        group: 'Credentials',
      },
      {
        key: 'walkMaxRows',
        label: 'Walk row limit',
        type: 'number',
        description: 'Maximum rows kept from a table walk, so one 10,000-interface chassis cannot flood the poller.',
        defaultValue: 50,
        min: 1,
        max: 5000,
        group: 'Limits',
      },
      {
        key: 'retentionSeconds',
        label: 'Sample retention',
        type: 'duration',
        description:
          'How far back the collected sample window reaches. Every SNMP page reads from this store rather than from the device, so this is exactly how much history an operator can scroll.',
        defaultValue: 3600,
        min: 300,
        max: 86400,
        required: true,
        group: 'History',
      },
      {
        key: 'manualCollectMinIntervalSeconds',
        label: 'Minimum gap between manual collections',
        type: 'duration',
        description:
          'Shortest time between two operator-triggered "Collect now" runs for the same device. The portal reads from the stored window, so this only limits the button — it stops a refresh from becoming a flood.',
        defaultValue: 15,
        min: 5,
        max: 3600,
        group: 'History',
      },
      {
        key: 'localAgentListenAddress',
        label: 'Agent listen address',
        type: 'text',
        description:
          'IPv4 address where snmpd listens on this Ubuntu server. Keep 127.0.0.1 when the portal monitors itself locally.',
        defaultValue: '127.0.0.1',
        required: true,
        group: 'Ubuntu agent',
      },
      {
        key: 'localAgentAllowedSource',
        label: 'Allowed polling source',
        type: 'text',
        description:
          'IPv4 address or CIDR allowed to query this agent, for example 127.0.0.1 or 10.20.0.0/24.',
        defaultValue: '127.0.0.1',
        required: true,
        group: 'Ubuntu agent',
      },
      {
        key: 'localAgentLocation',
        label: 'Agent location',
        type: 'text',
        description: 'Physical or logical location reported by the agent as sysLocation.',
        placeholder: 'Cairo data centre, rack A1',
        group: 'Ubuntu agent',
      },
      {
        key: 'localAgentContact',
        label: 'Agent contact',
        type: 'text',
        description: 'Operations contact reported by the agent as sysContact.',
        placeholder: 'noc@example.com',
        group: 'Ubuntu agent',
      },
      {
        key: 'localAgentCommunity',
        label: 'Agent community string',
        type: 'secret',
        description:
          'Read-only v2c community installed on this Ubuntu server. Use at least 8 letters, numbers, dots, underscores, @ signs, or hyphens.',
        group: 'Ubuntu agent',
      },
      {
        key: 'allowLocalAgentInstall',
        label: 'Allow server-side agent installation',
        type: 'boolean',
        description:
          'Explicitly permits an administrator to install or reconfigure snmpd on the portal host from this page.',
        defaultValue: false,
        group: 'Ubuntu agent',
      },
    ],
  }),

  /* ---------------------------------------------------------------- */
  /* Integrations & notifications                                      */
  /* ---------------------------------------------------------------- */
  defineFeature({
    id: 'telemetry-ingest',
    name: 'Telemetry ingest',
    description: 'Where collectors push metrics, and the credentials they use.',
    category: 'integrations',
    icon: 'Database',
    enabledByDefault: false,
    settings: [
      {
        key: 'protocol',
        label: 'Protocol',
        type: 'select',
        defaultValue: 'prometheus',
        options: [
          { value: 'prometheus', label: 'Prometheus remote read' },
          { value: 'influx', label: 'InfluxDB line protocol' },
          { value: 'otlp', label: 'OpenTelemetry (OTLP/HTTP)' },
        ],
        group: 'Endpoint',
      },
      {
        key: 'endpoint',
        label: 'Endpoint URL',
        type: 'url',
        placeholder: 'https://metrics.example.com/api/v1/write',
        required: true,
        group: 'Endpoint',
      },
      {
        key: 'apiKey',
        label: 'API key',
        type: 'secret',
        description: 'Stored encrypted at rest and never returned to the browser.',
        group: 'Endpoint',
      },
      {
        key: 'verifyTls',
        label: 'Verify TLS certificate',
        type: 'boolean',
        defaultValue: true,
        group: 'Endpoint',
      },
      {
        key: 'batchSize',
        label: 'Batch size',
        type: 'number',
        defaultValue: 500,
        min: 1,
        max: 100000,
        group: 'Delivery',
      },
    ],
  }),

  defineFeature({
    id: 'notifications',
    name: 'Notifications',
    description: 'Outbound channels used to page humans when something breaks.',
    category: 'notifications',
    icon: 'Bell',
    enabledByDefault: false,
    settings: [
      {
        key: 'emailEnabled',
        label: 'Enable email',
        type: 'boolean',
        defaultValue: false,
        group: 'Email (SMTP)',
      },
      { key: 'smtpHost', label: 'SMTP host', type: 'text', placeholder: 'smtp.office365.com', group: 'Email (SMTP)' },
      { key: 'smtpPort', label: 'SMTP port', type: 'number', defaultValue: 587, min: 1, max: 65535, group: 'Email (SMTP)' },
      { key: 'smtpUser', label: 'SMTP username', type: 'text', group: 'Email (SMTP)' },
      { key: 'smtpPassword', label: 'SMTP password', type: 'secret', group: 'Email (SMTP)' },
      { key: 'smtpFrom', label: 'From address', type: 'text', placeholder: 'noc-alerts@example.com', group: 'Email (SMTP)' },
      {
        key: 'teamsEnabled',
        label: 'Enable Microsoft Teams',
        type: 'boolean',
        defaultValue: false,
        group: 'Microsoft Teams',
      },
      {
        key: 'teamsWebhookUrl',
        label: 'Teams webhook URL',
        type: 'secret',
        description: 'Incoming webhook for the channel that should receive alerts.',
        group: 'Microsoft Teams',
      },
      {
        key: 'webhookEnabled',
        label: 'Enable generic webhook',
        type: 'boolean',
        defaultValue: false,
        group: 'Webhook',
      },
      { key: 'webhookUrl', label: 'Webhook URL', type: 'url', group: 'Webhook' },
      { key: 'webhookSecret', label: 'Signing secret', type: 'secret', description: 'Used for the `X-NOC-Signature` HMAC header.', group: 'Webhook' },
    ],
  }),
];

/* ------------------------------------------------------------------ */
/* Registry helpers                                                    */
/* ------------------------------------------------------------------ */

export const FEATURE_MAP: Record<string, FeatureManifest> = Object.fromEntries(
  FEATURES.map((f) => [f.id, f]),
);

export function getFeature(id: string): FeatureManifest | undefined {
  return FEATURE_MAP[id];
}

export function getField(featureId: string, key: string): SettingField | undefined {
  return getFeature(featureId)?.settings.find((f) => f.key === key);
}

/** Features that contribute a sidebar entry, already sorted. */
export function navFeatures(): FeatureManifest[] {
  return FEATURES.filter((f) => f.nav).sort((a, b) => a.nav!.order - b.nav!.order);
}

export const NAV_SECTIONS = [
  { id: 'operations', label: 'Operations' },
  { id: 'network', label: 'Network' },
  { id: 'inventory', label: 'Inventory' },
  { id: 'system', label: 'System' },
] as const;

export const FEATURE_CATEGORIES = [
  { id: 'platform', label: 'Platform', description: 'Instance identity and authentication.' },
  { id: 'monitoring', label: 'Features', description: 'Portal capabilities you can enable and configure.' },
  { id: 'integrations', label: 'Integrations', description: 'Systems this portal talks to.' },
  { id: 'notifications', label: 'Notifications', description: 'How people get told.' },
] as const;

/** Fills missing entries and discards stale ids so saved sidebar layouts survive manifest changes. */
export function normalizeSidebarLayout(
  layout?: (Partial<SidebarLayout> & { sectionOrder?: string[] }) | null,
): SidebarLayout {
  const legacyOrder = layout?.sectionOrder ?? [];
  const savedSections = layout?.sections ?? legacyOrder
    .map((id) => NAV_SECTIONS.find((section) => section.id === id))
    .filter((section): section is (typeof NAV_SECTIONS)[number] => Boolean(section));
  const sections = savedSections
    .filter(
      (section, index, items) =>
        /^[a-z0-9][a-z0-9-]*$/.test(section.id) &&
        section.label.trim().length > 0 &&
        items.findIndex((item) => item.id === section.id) === index,
    )
    .map((section) => ({ id: section.id, label: section.label.trim().slice(0, 60) }));
  if (sections.length === 0) sections.push(...NAV_SECTIONS);

  // A feature added after a layout was saved brings its manifest section with it,
  // instead of being dumped into whichever section happens to be first. Once the
  // operator saves a layout the assignment is explicit, so this never re-fires.
  for (const feature of FEATURES) {
    if (!feature.nav) continue;
    if (layout?.featureSections?.[feature.id]) continue;
    if (sections.some((section) => section.id === feature.nav!.section)) continue;
    const known = NAV_SECTIONS.find((section) => section.id === feature.nav!.section);
    if (known) sections.push({ id: known.id, label: known.label });
  }

  const sectionIds = sections.map((section) => section.id);
  const navFeatures = FEATURES.filter((feature) => feature.nav);
  const featureIds = navFeatures.map((feature) => feature.id);
  const validSections = new Set<string>(sectionIds);
  const validFeatures = new Set(featureIds);

  const featureOrder = [
    ...new Set((layout?.featureOrder ?? []).filter((id) => validFeatures.has(id))),
    ...featureIds.filter((id) => !layout?.featureOrder?.includes(id)),
  ];
  const featureSections = Object.fromEntries(
    navFeatures.map((feature) => {
      const saved = layout?.featureSections?.[feature.id];
      const fallback = validSections.has(feature.nav!.section) ? feature.nav!.section : sectionIds[0]!;
      return [feature.id, saved && validSections.has(saved) ? saved : fallback];
    }),
  );

  return {
    sections,
    featureOrder,
    featureSections: featureSections as SidebarLayout['featureSections'],
  };
}
