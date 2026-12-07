# Docker Desktop MongoDB lab

**Status:** MongoDB and MongoDB Exporter are deployed in the Docker Desktop environment. MongoDB uses an internal Docker network and does not publish port 27017. Docker Desktop port-publishing tests confirmed that WSL loopback (`127.0.0.1`) is reachable, while the WSL host gateway binding is not. The exporter is being changed to use `127.0.0.1:9216`; runtime publication and Prometheus scrape validation are pending. Administrative authentication, exporter authentication and data-persistence checks have passed. Application-user, unauthorised-access and backup/restore tests remain pending.

## Purpose

Provision an isolated MongoDB service and its Prometheus exporter on the Docker Desktop Linux engine. The service is separate from the disposable Ubuntu SSH/Ansible target.

Terraform manages the MongoDB and exporter images and containers, the dedicated internal MongoDB network, the exporter-only bridge network, and the named volumes for database and configuration files. Ansible does not manage this Docker workload.

Prometheus and Grafana remain central services in the WSL 2 Ubuntu distribution. The MongoDB exporter runs beside MongoDB in the Docker Desktop environment. Prometheus scrapes the exporter through WSL loopback.

## Architecture and security

- Uses the official MongoDB image pinned to `mongo:8.0.38-noble`.
- Runs the container as UID 999 with primary GID 2000.
- Uses numeric GID 2000 only for access to the MongoDB bootstrap secret files.
- Keeps the secret directory owned by `root:2000` with mode `750`.
- Keeps both secret files owned by `root:2000` with mode `640`.
- Prevents the local Prometheus identity (UID 999, GID 989) from reading the MongoDB secrets.
- Uses the official `MONGO_INITDB_ROOT_USERNAME_FILE` and `MONGO_INITDB_ROOT_PASSWORD_FILE` variables.
- Mounts the secret files read-only at `/run/secrets/`.
- Uses a dedicated internal Docker bridge network.
- Does not publish TCP port 27017 to the Windows host or LAN.
- Persists database files in a dedicated named volume mounted at `/data/db`.
- Persists configuration files in a dedicated named volume mounted at `/data/configdb`.
- Does not bind-mount MongoDB database files from the Windows filesystem.
- Applies a 1 GB memory limit and a 1 CPU limit by default.
- Protects both named volumes with Terraform `prevent_destroy`.
- Keeps both named volumes when the container is destroyed.
- Does not configure a public route or Cloudflare Tunnel.
- Builds the MongoDB exporter image locally from the version-pinned Percona MongoDB exporter binary (0.55.0) and the repository's exporter/ build context.
- Runs the exporter as UID 65535 with primary GID 2000.
- Mounts the exporter password file read-only at /run/secrets/exporter_password.
- Connects the exporter to the dedicated internal MongoDB network and to a separate, non-internal bridge network used only for port publication.
- Attaches the exporter to the publishable bridge before the internal network. Docker Desktop does not publish ports for containers attached only to an internal network.
- Publishes only exporter TCP port 9216, bound to WSL loopback address 127.0.0.1.
- Does not publish MongoDB TCP port 27017. MongoDB remains attached only to the internal network.
- Keeps the exporter-only bridge network separate from MongoDB. The loopback-only exporter port is the deliberate monitoring ingress from the WSL 2 Prometheus host.
- Configures the Prometheus mongodb scrape job to use 127.0.0.1:9216 and the label monitor_host: "MongoDB - Docker Desktop".

The official MongoDB image normally starts with elevated privileges and then switches to the `mongodb` account. That switch can discard supplementary group access needed for the secret files. The container therefore runs directly as UID 999 and primary GID 2000. The pinned image stores its MongoDB data directories with UID 999 ownership, so the database process can write to both Docker volumes.

GID 2000 does not need a named group inside the container. It must remain unused by named groups in the WSL distribution and must be reserved for this purpose. The local Prometheus account uses UID 999 and GID 989. The different primary group prevents that account from reading the secret files.

The secret file contents are not passed to Terraform. Terraform receives only the local file paths. The variables are marked sensitive to reduce accidental disclosure in Terraform output.

Docker-managed volumes are used for database files. Shared Windows filesystems are not suitable for MongoDB memory-mapped database files.

## Prerequisites

1. Docker Desktop is installed and running with Linux containers.
2. WSL integration is enabled for the Ubuntu control distribution.
3. The Docker CLI in WSL 2 can communicate with the intended Docker Engine.
4. Terraform 1.5 or later is installed.
5. The host has enough free memory for MongoDB and the existing monitoring stack.
6. Numeric GID 2000 is not assigned to a named group in WSL.
7. The secret files exist in the WSL 2 filesystem with the ownership and permissions described below.

Do not expose the Docker Engine API over an unauthenticated TCP endpoint.

## Create local bootstrap credentials

Run this setup once, before the first Terraform apply. It creates files outside the repository. Do not run it again against an already-initialised MongoDB deployment: changing the files does not rotate the password stored inside MongoDB.

First, confirm that GID 2000 is not assigned:

```bash
if getent group 2000 >/dev/null; then
  echo "GID 2000 is already assigned. Stop and choose another dedicated GID."
  exit 1
fi
```

Create the protected directory:

```bash
sudo install -d -o root -g 2000 -m 750 \
  /var/lib/it-notifier/mongodb-secrets
```

Generate and install the credentials:

```bash
set -euo pipefail

STAGING_DIR="$(mktemp -d "$HOME/.mongodb-secrets.XXXXXX")"
chmod 700 "$STAGING_DIR"

cleanup() {
  rm -rf -- "$STAGING_DIR"
}
trap cleanup EXIT

printf '%s\n' 'lab-root-admin' > "$STAGING_DIR/root_username"
openssl rand -base64 48 > "$STAGING_DIR/root_password"

chmod 600 "$STAGING_DIR/root_username" "$STAGING_DIR/root_password"

sudo install -o root -g 2000 -m 640 \
  "$STAGING_DIR/root_username" \
  /var/lib/it-notifier/mongodb-secrets/root_username

sudo install -o root -g 2000 -m 640 \
  "$STAGING_DIR/root_password" \
  /var/lib/it-notifier/mongodb-secrets/root_password

# Install the exporter credential separately.
# It must match the password of the dedicated MongoDB monitoring user.
read -rsp "MongoDB exporter user password: " EXPORTER_PASSWORD
printf '\n'
printf '%s' "$EXPORTER_PASSWORD" > "$STAGING_DIR/exporter_password"
unset EXPORTER_PASSWORD

sudo install -o root -g 2000 -m 640 \
  "$STAGING_DIR/exporter_password" \
  /var/lib/it-notifier/mongodb-secrets/exporter_password

sudo stat -c '%A %a %u:%g %n' \
  /var/lib/it-notifier/mongodb-secrets \
  /var/lib/it-notifier/mongodb-secrets/root_username \
  /var/lib/it-notifier/mongodb-secrets/root_password \
  /var/lib/it-notifier/mongodb-secrets/exporter_password
```

Expected ownership and permissions:

| Path | Owner and group | Mode |
|---|---|---:|
| `/var/lib/it-notifier/mongodb-secrets` | `root:2000` | `750` |
| `root_username` | `root:2000` | `640` |
| `root_password` | `root:2000` | `640` |
| `exporter_password` | `root:2000` | `640` |

Do not display, paste or commit the password. Do not place real credentials in `terraform.tfvars`, source control, command-line arguments or Terraform state.

The bootstrap account receives the MongoDB `root` role in the `admin` authentication database. Use it only for administration. Create a separate least-privilege application user before connecting an application.

If GID 2000 is already assigned, stop. Select another dedicated GID and update the container's numeric user/group and the host secret ownership consistently before applying.

## Read-only preflight

Run from WSL 2:

```bash
docker context show
docker version
docker info
docker network ls
docker volume ls
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
getent group 2000 || true
sudo stat -c '%A %a %u:%g %n' \
  /var/lib/it-notifier/mongodb-secrets \
  /var/lib/it-notifier/mongodb-secrets/root_username \
  /var/lib/it-notifier/mongodb-secrets/root_password
```

Confirm that the selected Docker context points to Docker Desktop. Check existing container, network and volume names for conflicts. Confirm that the WSL 2 Docker socket is available. Confirm that the secret directory and files have the expected ownership and permissions.

## Configure Terraform

Copy `terraform.tfvars.example` to `terraform.tfvars` in this directory. Keep the local file out of source control. The example file points to the protected secret files:

```hcl
mongo_root_username_file = "/var/lib/it-notifier/mongodb-secrets/root_username"
mongo_root_password_file = "/var/lib/it-notifier/mongodb-secrets/root_password"
docker_host = "unix:///var/run/docker.sock"
```

The exporter password file is read by the exporter container from
`/var/lib/it-notifier/mongodb-secrets/exporter_password`. Do not add the exporter password to Terraform variables or commit it to source control.

The Terraform module uses the Docker provider pinned to version `4.7.0`. Do not change the provider version as part of routine lab setup.

## Initialise and validate

Run from this directory:

```bash
terraform init -input=false
terraform fmt -check
terraform validate
```

Review the validation output. Static validation does not create Docker resources.

When ready for a separate review, create and inspect a plan:

```bash
terraform plan -input=false -out=tfplan
terraform show tfplan
```

The plan must create only the dedicated MongoDB network, two named volumes, image and container. It must preserve the existing database volume and must not change existing Hyper-V, WSL 2, Windows networking or monitoring resources.

Do not run `terraform apply` until the Docker preflight, plan and resource names have been reviewed and explicitly approved.

## Connectivity and functional validation

After an approved apply:

1. Confirm the container is healthy.
2. Confirm port 27017 is not published on the host.
3. Attach an authorised client container to the dedicated network.
4. Connect using the MongoDB administrator account and the `admin` authentication database.
5. Create a separate least-privilege application user.
6. Verify that unauthorised connections fail.
7. Create and query a disposable test collection.
8. Recreate the container without deleting the named volume.
9. Confirm the test data remains available.
10. Test a backup and restore before storing useful data.

### Validation completed

The deployed environment passed the following checks:

- Terraform created the MongoDB container, image, internal network and two named volumes.
- The container reached the `healthy` state after creation and recreation.
- MongoDB administrative authentication and the `ping` command succeeded.
- TCP port 27017 was not published on the host.
- The container ran as UID 999 and primary GID 2000.
- The configured memory and CPU limits were 1 GiB and 1 CPU.
- The database volume at `/data/db` and configuration volume at `/data/configdb` were mounted read-write.
- Both named volumes are managed by Terraform and protected by `prevent_destroy`.
- A test document remained available after both a container restart and container recreation.
- The previous anonymous `/data/configdb` volume was retained and not removed.
- The MongoDB exporter authenticated successfully and exposed `mongodb_up{cluster_role="mongod"} 1`.
- The exporter container ran as UID 65535 and primary GID 2000.
- A temporary Nginx test confirmed that Docker Desktop publishes container ports on WSL loopback (`127.0.0.1`) when attached to the default bridge network.
- Docker Desktop did not publish ports for containers attached only to an internal network, even when the configured host binding was correct.
- A second temporary Nginx test confirmed that port publication remains active when a container is created on the default bridge and then connected to the internal network.
- The exporter Terraform configuration now uses a dedicated exporter-only bridge network and the internal MongoDB network. Runtime publication and Prometheus scrape validation remain pending.

The new configuration volume was empty at the time of inspection, apart from its MongoDB-owned root directory. This is not treated as a failure.

Application-user permissions, unauthorised-access behaviour, and backup/restore have not yet been validated. Complete those checks before using the service for useful data.

The MongoDB service endpoint for containers attached to the network is `it-notifier-mongodb-lab:27017` by default.

The MongoDB exporter listens on TCP port `9216` inside the Docker network. Prometheus uses the WSL loopback endpoint `127.0.0.1:9216`. Bind the published port to loopback, not to all host interfaces. Do not publish MongoDB port `27017`.

The Prometheus scrape job is:

```yaml
- job_name: mongodb
  static_configs:
    - targets:
        - "127.0.0.1:9216"
      labels:
        monitor_host: "MongoDB - Docker Desktop"
```

After the Terraform change is applied and the Prometheus configuration is reloaded, verify the target in Prometheus. A valid configuration file alone does not prove that the scrape target is active.

## Destruction and data retention

Both MongoDB volumes use Terraform's `prevent_destroy` lifecycle rule. Terraform must not destroy or replace either volume while the protection is active.

Destroying the MongoDB container does not remove the named volumes. The container is configured with `remove_volumes = false`. The image resource and Docker network have separate lifecycles.

An anonymous `/data/configdb` volume created by an earlier container instance is not managed by Terraform. It must be retained until its status and any need for manual cleanup have been reviewed. Do not remove either named volume until the data is backed up or confirmed disposable. Any intentional volume deletion requires a separate review, a verified backup or confirmation that the data is disposable, and explicit authorisation.

Never use broad Docker prune commands as a cleanup shortcut.

## References

- [Terraform Docker provider](https://registry.terraform.io/providers/kreuzwerker/docker/4.7.0/docs)
- [Docker container resource](https://registry.terraform.io/providers/kreuzwerker/docker/4.7.0/docs/resources/container)
- [Docker network resource](https://registry.terraform.io/providers/kreuzwerker/docker/4.7.0/docs/resources/network)
- [Docker volume resource](https://registry.terraform.io/providers/kreuzwerker/docker/4.7.0/docs/resources/volume)
- [Official MongoDB image](https://hub.docker.com/_/mongo/)
