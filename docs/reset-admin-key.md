# Reset the Manager Server Admin Key

This guide resets the CPAMP Manager Server admin key used by the full Docker / native Manager Server-hosted panel. It does not reset the CPA Management Key, and it does not recover a lost `data.key`.

This guide applies to CPAMP v2. For 1.x, use the [1.x reset guide](https://cpamp-docs.seakee.dev/en/operations/reset-admin-key.html) with the source installation’s image, command, and data path.

The reset command edits the local SQLite database. Stop Manager Server first so SQLite is not being written while the credential changes.

## What the Command Does

`cpamp reset-admin-key` replaces `settings.admin_credential_v1` in the Manager Server SQLite database with a new salted HMAC credential.

- If no key is provided, it generates a long random `cpamp_...` key using the same generator as first startup.
- If a key is provided, the command stores only its digest and does not print the key back.
- The command does not start the HTTP server, collector, or background workers.
- The command does not need the CPA Management Key or `data.key`.

The alias `reset-admin-password` is also accepted for users who think of the admin key as a password.

## Before You Start

1. Stop Manager Server.
2. Back up the full data directory, including `usage.sqlite`, `usage.sqlite-wal`, and `usage.sqlite-shm` when those files exist.
3. Make sure you are pointing at the real Manager Server database:
   - Docker default: `/data/usage.sqlite`
   - Native Linux default: `/opt/cpamp/data/usage.sqlite`
   - Custom deployments: the value of `USAGE_DB_PATH`

## Docker Compose

Run this with the Compose file used for deployment. Substitute the actual service name if it is not `cpamp`:

```bash
docker compose stop cpamp
docker compose run --rm --no-deps --user 10002:10002 --entrypoint cpamp cpamp reset-admin-key --db-path /data/usage.sqlite
docker compose up -d cpamp
```

The command prints a generated key once:

```text
CPAMP admin key reset.
New admin key: cpamp_...
Save this value now. It will not be shown again.
```

Use that key on the Manager Server login page after restart.

## Docker Named Volume

If you run the container manually with the default named volume:

Set `CPAMP_IMAGE` to the exact image version already deployed, such as `seakee/cpamp:<tag>` or `ghcr.io/cpamp-hq/cpamp:<tag>`. Replace `cpamp-data` with your actual named volume if it differs.

```bash
docker stop cpamp
docker run --rm --user 10002:10002 --entrypoint cpamp \
  -v cpamp-data:/data \
  "$CPAMP_IMAGE" \
  reset-admin-key --db-path /data/usage.sqlite
docker start cpamp
```

## Docker Host Directory Mount

If your container maps a host directory to `/data`, mount the same directory in the reset container:

```bash
docker stop cpamp
cp -a /srv/cpamp-data /srv/cpamp-data.backup
docker run --rm --user 10002:10002 --entrypoint cpamp \
  -v /srv/cpamp-data:/data \
  "$CPAMP_IMAGE" \
  reset-admin-key --db-path /data/usage.sqlite
docker start cpamp
```

## Provide a Specific Admin Key

Prefer `--admin-key-file` so the key is not stored in shell history:

First store the new key in a restricted file readable by the Manager user in the container (`10002:10002`). Do not enter a real key on the command line or in shell history.

```bash
docker stop cpamp
docker run --rm --user 10002:10002 --entrypoint cpamp \
  -v cpamp-data:/data \
  -v /srv/new-cpamp-admin-key.txt:/run/secrets/new_admin_key:ro \
  "$CPAMP_IMAGE" \
  reset-admin-key --db-path /data/usage.sqlite --admin-key-file /run/secrets/new_admin_key
docker start cpamp
```

`--admin-key` is available for controlled environments, but it may be recorded by shell history or process auditing:

```bash
cpamp reset-admin-key --admin-key 'replace-with-a-long-random-admin-key'
```

## Native Packages

The default native Linux installation uses `cpamp.service` and `/opt/cpamp`. Stop the service and run the installed binary:

```bash
sudo systemctl stop cpamp.service
sudo /opt/cpamp/bin/cpamp reset-admin-key --db-path /opt/cpamp/data/usage.sqlite
sudo systemctl start cpamp.service
```

Use the actual unit, installation directory and database path for custom deployments. Log in with the new key after restarting.

## Troubleshooting

- **`SQLite database not found`**: you are not running the command in the same configured environment as Manager Server. Pass `--db-path`, or mount the correct Docker volume/host directory.
- **`is empty` / `does not look like a CPAMP Manager Server database`**: the path points to the wrong file or to a newly created empty file. Find the real `usage.sqlite` from the Manager Server data directory.
- **`database is locked`**: Manager Server or another process is still using SQLite. Stop it and rerun the command.
- **Login still fails**: confirm the panel is using the same Manager Server whose database was reset. For Docker, verify the volume name or host mount path.
- **Generated key was not saved**: rerun the command while Manager Server is stopped. A new random key will be generated.

## Security Notes

- Treat the generated `cpamp_...` value as a secret.
- Rotate any stored deployment secret if the old admin key may have leaked.
- This reset only changes Manager Server authentication. CPA credentials and encrypted CPAMP configuration are unchanged.
