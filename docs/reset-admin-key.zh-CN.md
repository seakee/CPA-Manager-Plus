# 重置 Manager Server 管理员密钥

本文用于重置 CPAMP 完整 Docker / 原生 Manager Server 托管面板使用的管理员密钥。它不会重置 CPA Management Key，也不能恢复丢失的 `data.key`。

本文针对 CPAMP v2。若使用 1.x，请按 [1.x 重置指南](https://cpamp-docs.seakee.dev/operations/reset-admin-key.html) 使用源安装的镜像、命令和数据路径。

重置命令会直接修改本地 SQLite 数据库。执行前请先停止 Manager Server，避免服务运行中继续写入 SQLite。

## 命令作用

`cpamp reset-admin-key` 会替换 Manager Server SQLite 中的 `settings.admin_credential_v1`，写入新的盐和 HMAC 摘要。

- 不指定密钥时，会复用首次启动初始化方案，生成一个长随机 `cpamp_...` 管理员密钥。
- 指定密钥时，只保存摘要，命令不会把指定密钥回显到输出。
- 命令不会启动 HTTP 服务、采集器或后台任务。
- 命令不需要 CPA Management Key，也不需要 `data.key`。

也可以使用别名 `reset-admin-password`，方便把管理员密钥理解为登录密码的用户。

## 执行前检查

1. 停止 Manager Server。
2. 备份完整数据目录；如果存在 `usage.sqlite-wal`、`usage.sqlite-shm`，也要一起备份。
3. 确认命令指向真实的 Manager Server 数据库：
   - Docker 默认：`/data/usage.sqlite`
   - 原生 Linux 默认: `/opt/cpamp/data/usage.sqlite`
   - 自定义部署：`USAGE_DB_PATH` 的值

## Docker Compose

在部署时使用的 Compose 文件所在目录执行。如果服务名称不是 `cpamp`，请替换为实际名称：

```bash
docker compose stop cpamp
docker compose run --rm --no-deps --user 10002:10002 --entrypoint cpamp cpamp reset-admin-key --db-path /data/usage.sqlite
docker compose up -d cpamp
```

命令会输出一次新生成的密钥：

```text
CPAMP admin key reset.
New admin key: cpamp_...
Save this value now. It will not be shown again.
```

重启后在 Manager Server 登录页使用这个新密钥登录。

## Docker Named Volume

如果你手动运行容器并使用默认命名卷：

将 `CPAMP_IMAGE` 设为当前部署使用的精确镜像版本，如 `seakee/cpamp:<tag>` 或 `ghcr.io/cpamp-hq/cpamp:<tag>`，并将 `cpamp-data` 替换为部署实际使用的数据卷名（如有不同）。

```bash
docker stop cpamp
docker run --rm --user 10002:10002 --entrypoint cpamp \
  -v cpamp-data:/data \
  "$CPAMP_IMAGE" \
  reset-admin-key --db-path /data/usage.sqlite
docker start cpamp
```

## Docker 宿主机目录挂载

如果容器把宿主机目录映射到 `/data`，重置容器也要挂载同一个目录：

```bash
docker stop cpamp
cp -a /srv/cpamp-data /srv/cpamp-data.backup
docker run --rm --user 10002:10002 --entrypoint cpamp \
  -v /srv/cpamp-data:/data \
  "$CPAMP_IMAGE" \
  reset-admin-key --db-path /data/usage.sqlite
docker start cpamp
```

## 指定管理员密钥

推荐使用 `--admin-key-file`，避免密钥进入 shell history：

请先把新密钥写入权限受限的文件，确保容器中的 Manager 用户（`10002:10002`）可读。不要在命令行或 shell 历史中输入真实密钥。

```bash
docker stop cpamp
docker run --rm --user 10002:10002 --entrypoint cpamp \
  -v cpamp-data:/data \
  -v /srv/new-cpamp-admin-key.txt:/run/secrets/new_admin_key:ro \
  "$CPAMP_IMAGE" \
  reset-admin-key --db-path /data/usage.sqlite --admin-key-file /run/secrets/new_admin_key
docker start cpamp
```

`--admin-key` 也可用于受控环境，但可能被 shell history 或进程审计记录：

```bash
cpamp reset-admin-key --admin-key 'replace-with-a-long-random-admin-key'
```

## 原生包

默认 Linux 安装使用 `cpamp.service` 和 `/opt/cpamp`。先停服务，再运行安装目录中的二进制：

```bash
sudo systemctl stop cpamp.service
sudo /opt/cpamp/bin/cpamp reset-admin-key --db-path /opt/cpamp/data/usage.sqlite
sudo systemctl start cpamp.service
```

自定义安装请使用实际服务名、安装目录和数据库路径。重启后使用新密钥登录。

## 排障

- **`SQLite database not found`**：当前命令没有运行在 Manager Server 的真实配置环境中。请传入 `--db-path`，或挂载正确的 Docker volume / 宿主机目录。
- **`is empty` / `does not look like a CPAMP Manager Server database`**：路径指向了错误文件或新建的空文件。请从 Manager Server 数据目录中找到真实的 `usage.sqlite`。
- **`database is locked`**：Manager Server 或其他进程仍在使用 SQLite。停止相关进程后重试。
- **重置后仍无法登录**：确认面板访问的是同一个 Manager Server。Docker 场景请检查 volume 名称或宿主机挂载路径。
- **生成的新密钥没有保存**：在 Manager Server 停止状态下重新执行命令，会生成另一个随机密钥。

## 安全提示

- 把生成的 `cpamp_...` 当作密钥保存。
- 如果旧管理员密钥可能泄露，请同步轮换部署系统中保存的旧密钥。
- 该命令只修改 Manager Server 登录凭证，不会修改 CPA 凭证或已加密保存的 CPAMP 配置。
