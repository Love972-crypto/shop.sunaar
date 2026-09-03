# Day 3 MySQL closure

The Day 3 gate uses only the local, disposable database
`127.0.0.1:3307/sunaar_test`. Every script rejects a different host, port, or
database name before it can issue `DROP DATABASE`.

Start the native local stack, then run the complete gate with the pinned Node
22 toolchain on `PATH`:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/day10-native-services.ps1 Start
npm run verify:mysql
```

`verify:mysql` performs these operations in order:

1. Drops and recreates only `sunaar_test`.
2. Applies migrations `0000` through `0006`, then reruns the migrator and
   verifies that the database checksum did not change.
3. Seeds twice and verifies the deterministic catalogue/RBAC checksums and
   exact 48 product, 660 variant, 660 inventory, 11 collection, 6 role, and 19
   permission gates.
4. Runs the memory/MySQL repository parity, bearer-hash, restart persistence,
   deadlock retry, row-lock race, and transaction rollback suite.
5. Creates a single-transaction `mysqldump`, deliberately recreates the guarded
   test database, restores the dump, and compares every table's row count and
   SHA-256 checksum.

The latest redacted machine evidence is written to
`docs/evidence/day10/mysql/latest.json`; timestamped evidence is retained beside
it. The SQL dump remains outside the repository under the local Day 10 runtime
directory.

`latest.json` is a mutable convenience copy, not frozen-candidate closure
evidence. Accept a MySQL result only when its timestamped artifact, checksum,
candidate commit/build ID, and parent full-run report are entered in the
release ledger. Existing MySQL artifacts without that identity remain
historical targeted evidence.

For a Docker-backed local MySQL instance, provide its root password only through
the environment:

```powershell
$env:DAY10_MYSQL_ADMIN_URL = "mysql://root:sunaar_root_local_only@127.0.0.1:3307/mysql"
npm run verify:mysql
```
