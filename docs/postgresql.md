# PostgreSQL and Prisma

The portal uses local JSON files by default. Set `DATABASE_URL` to move portal
records to PostgreSQL through Prisma without changing feature code.

## Local setup

1. Create a PostgreSQL database and user.
2. Add the connection string to `.env`:

   ```dotenv
   DATABASE_URL=postgresql://noc:change-me@localhost:5432/noc_portal?schema=public
   ```

3. Apply the committed migrations and start the portal:

   ```bash
   pnpm db:deploy
   pnpm dev
   ```

The API log reports `storage: postgresql` when the database backend is active.
Without `DATABASE_URL`, it continues to use the files under `DATA_DIR`.

## Development workflow

After changing `packages/db/prisma/schema.prisma`:

```bash
pnpm db:migrate -- --name describe_the_change
pnpm db:generate
pnpm typecheck
```

Use `pnpm db:studio` to inspect records locally. In staging and production, run
`pnpm db:deploy` during the release phase before starting the new API version.
That command applies committed migrations without resetting data.

## Stored data

PostgreSQL stores settings, audit events, branches, tunnels and their history,
UCM appliances, SNMP devices, and MIB metadata. Uploaded MIB source files remain
under `DATA_DIR/mibs` because the SNMP parser requires a filesystem path; include
that directory in backups even when PostgreSQL is enabled.

Existing JSON data is not imported automatically. Keep `DATABASE_URL` unset
until the target database is migrated and the required records have been moved;
the JSON files remain untouched and can be used to roll back the storage choice.
