# DEV deployment on the VPS (`dev-live-vps`)

A complete second copy of Samarveer Monitoring for testing, next to production on the same VPS and fully separate from it.

| | Dev | Production |
|---|---|---|
| Panel + live view | `https://srv2302222.hstgr.cloud:8082` | `:8081` |
| Database | `admin-web\.env.local` (dev DB) | `.env.production.local` |
| Logins | Samarveer **dev** backend (`sapbackend-dev-app…`) | production backend |
| Events | straight into the dev DB (`INGEST_MODE=direct`) | SQS |
| Screenshots | SeaweedFS (S3-compatible) on `https://…:8083` | AWS S3 |
| TURN | 3480 / 5352, relay UDP 40000–44999 | 3478 / 5349, 49152–65535 |
| Secrets | `dev-live-vps/.env` (generated) | `live-vps/.env` |

Both sit behind the VPS's Traefik (`/docker/traefik`). The setup adds the entry points `devmonitoring` (:8082) and `devs3` (:8083) to it.

## Deploy / update

On your PC, in the `Monitoring` folder:
```powershell
powershell -ExecutionPolicy Bypass -File deploy\live-vps\pack.ps1
scp dist\samarveer-vps.tar.gz root@201.58.243.56:/opt/
ssh root@201.58.243.56 "tar -xzf /opt/samarveer-vps.tar.gz -C /opt/samarveer"
scp admin-web\.env.local root@201.58.243.56:/opt/samarveer/dev-live-vps/panel.env
```
On the VPS:
```bash
cd /opt/samarveer/dev-live-vps && bash setup-dev.sh srv2302222.hstgr.cloud
```
In Hostinger's firewall (if it's on), also allow 8082/tcp, 8083/tcp, 3480 and 5352 (tcp+udp) and 40000–44999/udp.

**Settings that only work on your PC are replaced automatically:** the LocalStack addresses, the `localhost` backend, the LAN live-view server and a short enrollment key. Everything else comes from `panel.env`: the database, the session secret and the work rules.

## Dev agents

Use `dev_dist\install-agent.cmd` with the dev MSI. Its `SERVER` must be `https://srv2302222.hstgr.cloud:8082`, and its `ENROLLMENTKEY` must be the one `setup-dev.sh` prints.

A PC moves between environments by running the other environment's `install-agent.cmd`. It keeps the same device in each database.
