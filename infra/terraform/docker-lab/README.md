# Docker Desktop MongoDB lab

**Status:** Configuration created. Not initialised, planned, applied or runtime-validated.

## Purpose

Provision one isolated MongoDB service on the Docker Desktop Linux engine. The service is separate from the disposable Ubuntu SSH/Ansible target.

Terraform manages the MongoDB image, container, internal Docker network and named data volume. Ansible does not manage the MongoDB container lifecycle.

## Safety design

- Uses the official MongoDB image pinned to `mongo:8.0.38-noble`.
- Uses a dedicated internal bridge network.
- Does not publish TCP port 27017 to the Windows host or LAN.
- Requires bootstrap credentials through read-only local file mounts.
- Keeps credentials out of Terraform variables and state values.
- Persists database files in a Docker named volume.
- Does not bind-mount MongoDB database files from the Windows filesystem.
- Applies a 1 GB memory limit and a 1 CPU limit by default.
- Keeps the named volume when the container is destroyed.
- Does not configure a public route or Cloudflare Tunnel.

The official MongoDB image supports the `MONGO_INITDB_ROOT_USERNAME_FILE` and `MONGO_INITDB_ROOT_PASSWORD_FILE` variables. It also recommends Docker-managed volumes for database files on Windows hosts because shared Windows filesystems are not suitable for MongoDB memory-mapped database files.

## Prerequisites

1. Docker Desktop is installed and running with Linux containers.
2. WSL integration is enabled for the Ubuntu control distribution.
3. The Docker CLI in WSL 2 can communicate with the intended Docker Engine.
4. Terraform 1.5 or later is installed.
5. The host has enough free memory for MongoDB and the existing monitoring stack.
6. The secret files exist in the WSL 2 filesystem and are readable by the Docker daemon through Docker Desktop's WSL integration.

Do not expose the Docker Engine API over an unauthenticated TCP endpoint.

## Create local bootstrap credentials

Run these commands in WSL 2. They create files outside the repository.

```bash
install -d -m 700 "$HOME/.config/it-notifier/mongodb"
umask 077
printf '%s\n' 'lab-root-admin' > "$HOME/.config/it-notifier/mongodb/root_username"
openssl rand -base64 48 > "$HOME/.config/it-notifier/mongodb/root_password"
chmod 600 "$HOME/.config/it-notifier/mongodb/root_username"
chmod 600 "$HOME/.config/it-notifier/mongodb/root_password"
```

The bootstrap account receives the MongoDB `root` role in the `admin` authentication database. Use it only for administration. Create a separate least-privilege application user before connecting an application.

Do not display, paste or commit the password.

## Read-only preflight

From WSL 2:

```bash
docker context show
docker version
docker info
docker network ls
docker volume ls
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
```

Confirm that the selected Docker context points to Docker Desktop. Check existing container, network and volume names for conflicts. Confirm that the WSL 2 Docker socket is available.

## Initialise and validate

Run from this directory:

```bash
terraform init -input=false
terraform fmt -check
terraform validate
terraform plan -input=false -out=tfplan
terraform show tfplan
```

Review the plan. It must create only the dedicated MongoDB network, named volume, image and container. It must not change existing Hyper-V, WSL 2, Windows networking or monitoring resources.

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

The MongoDB service endpoint for containers attached to the network is `it-notifier-mongodb-lab:27017` by default.

## Destruction and data retention

The MongoDB data volume uses Terraform's `prevent_destroy` lifecycle rule. Terraform must not destroy or replace this volume while the protection is active.

Destroying the MongoDB container does not remove the named data volume. The image resource and Docker network have separate lifecycles.

Do not remove the named volume until the data is backed up or confirmed disposable. Any intentional volume deletion requires a separate review, a verified backup or confirmation that the data is disposable, and explicit authorisation.

Never use broad Docker prune commands as a cleanup shortcut.

## References

- [Terraform Docker provider](https://registry.terraform.io/providers/kreuzwerker/docker/4.7.0/docs)
- [Docker container resource](https://registry.terraform.io/providers/kreuzwerker/docker/4.7.0/docs/resources/container)
- [Docker network resource](https://registry.terraform.io/providers/kreuzwerker/docker/4.7.0/docs/resources/network)
- [Docker volume resource](https://registry.terraform.io/providers/kreuzwerker/docker/4.7.0/docs/resources/volume)
- [Official MongoDB image](https://hub.docker.com/_/mongo/)
