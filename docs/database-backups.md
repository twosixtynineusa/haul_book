# Database backup and restore — v1

Introduced 2026-11-14. These commands transfer a Haul Book database between installations.
Run them in the repository folder through `make`, including on Windows in Git Bash.

## Create a backup on the client's computer

```sh
make backup
```

This starts Postgres if needed and creates `backup/backup-YYYYMMDD-HHMMSS-XXXXXX.sql`.
The random suffix prevents same-second collisions. The folder is created automatically.
Only complete dumps receive the `.sql` extension; failed/interrupted dumps are cleaned up.
Existing backups are retained. Files are created by the host user, with restrictive permissions
where the operating system supports them. The entire `backup/` folder is Git-ignored.

The portable SQL dump includes all database tables, saved companies/trucks, inbox records,
conversion history, stored CSV snapshots/state mileage, and Prisma migration history.
Ownership and grants are omitted so the dump can be restored under the local database role.
Postgres takes a consistent snapshot; the client's portal can remain running during backup.

Source reports in `INPUT_DIR`, archived/failed originals, `.env`, Redis jobs, and loose files
in `OUTPUT_DIR` are outside the database and are not included. Saved database CSV snapshots
remain downloadable after restoration. Copy original reports separately when testing inbox
processing or reprocessing; restoration does not recreate those source files.

## Restore on your local computer

Set up the local checkout first with `make setup`. Use the same application version as the
client or a newer version with the necessary migrations.

1. Copy the client's `.sql` file into your local repository's `backup/` folder.
2. If needed, preserve your existing local data with `make backup` first.
3. Run:

   ```sh
   make restore
   ```

   With exactly one `.sql` file in `backup/`, that file is selected automatically. With several,
   the command lists them and asks for the full file path. You can instead specify the file:

   ```sh
   make restore FILE="backup/backup-20261114-120000-ABC123.sql"
   ```

4. Check the displayed source file and destination database, then type `yes` to replace it.
5. Run `make migrate-deploy` to apply any migrations newer than the backup, then `make up`.
   For a production-image installation use its normal `make up-prod` target instead.

Restore validates that the file is nonempty SQL from `pg_dump`, starts Postgres, stops the
portal/API/worker processes in both development and production profiles, and replaces the
`public` schema. Schema replacement and SQL replay share one transaction: a SQL failure rolls
back the database changes. The portal remains stopped on success or SQL failure, so you can
check the result and migrations before starting it. The backup file is kept.

Before starting a restored client snapshot locally, check your local input/output paths.
The worker scans the local input folder, and saved inbox paths refer to the client's original
files. Use the corresponding copied files when testing that workflow, or a separate empty
local input folder when testing saved reports only.

## Compatibility and scripting

- `make db-backup` and `make db-restore` remain aliases. `F=path` still works for restoration,
  including older root-level `backup-*.sql` files. `FILE=path` takes precedence over `F=path`.
- Use `CONFIRM=1` only for an intentional unattended restore with an explicit file.
- `DB` defaults to `haulbook`; `DB_USER` defaults to `DB`. Overrides support older installations
  and isolated verification databases. `BACKUP_DIR` defaults to the repository's `backup/`.
- This restores application data in the `public` schema, not Postgres cluster roles or other
  databases. Do not pass an unrelated database's dump to this command.

## Change management

Update this version and verify a backup/restore round trip plus failed-restore rollback when
changing the dump format or replacement behavior. Verification uses a disposable database
with fictional data, never replaces the owner's working database, and cleans up its fixtures.
