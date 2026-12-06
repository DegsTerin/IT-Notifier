# Terraform infrastructure management

**Status:** [CREATED] Read-only Hyper-V discovery pilot. Existing infrastructure is not managed by Terraform yet.  
**Reference date:** 6 December 2026

## 1. Purpose

Terraform is the Infrastructure as Code (IaC) tool for declaring and managing the lifecycle of supported infrastructure resources.

The project uses Terraform and Ansible for different responsibilities:

| Tool | Responsibility |
|---|---|
| Terraform | Provision and manage infrastructure resources, such as Hyper-V virtual machines, virtual disks and virtual switches. |
| Ansible | Configure guest operating systems, install packages, manage services, deploy Prometheus and Grafana, and apply Linux configuration. |
| Docker Compose | Define and run the application containers on the Linux host when the backend is implemented. |
| GitHub Actions | Run formatting and static validation. It must not apply infrastructure changes automatically. |

Do not use Terraform to replace Ansible configuration management. Do not use Ansible to recreate infrastructure resources that Terraform owns.

## 2. Current implementation

The first Terraform configuration is located at:

`infra/terraform/hyperv-lab/`

It uses the community-maintained `windsorcli/hyperv` provider, pinned to version `0.6.0`.

The provider is pre-1.0. Its schema and behaviour can change. Keep the exact version constraint until an explicit provider upgrade has been reviewed and tested.

The initial configuration uses read-only data sources:

- `hyperv_host` reads Hyper-V host metadata.
- `hyperv_vm_state` reads the power state and reported IP addresses of `lab-ubuntu-srv01`.

It contains no managed `resource` blocks. A plan must not create, update or destroy infrastructure.

**Current status:**
- [CREATED] Terraform configuration and documentation.
- [PENDING] Terraform CLI installation in WSL2.
- [PENDING] Provider initialisation and lock-file generation.
- [PENDING] SSH transport validation against Windows.
- [PENDING] Read-only plan against the actual Hyper-V host.
- [PENDING] Import and lifecycle management of existing Hyper-V resources.

Do not describe the existing VM, virtual switch or disks as Terraform-managed until they have been imported and a reviewed plan confirms that Terraform will preserve their current configuration.

## 3. Why Hyper-V is the first target

The current lab runs Terraform from Ubuntu on WSL2. The physical Windows host provides Hyper-V and already has an OpenSSH endpoint used by Ansible.

The selected provider supports a remote SSH backend. It runs Terraform on Linux and invokes PowerShell operations on the Windows host.

The provider documentation lists Windows 10/11 Pro or Enterprise as supported host operating systems. Its documented privilege matrix was verified on Windows Server 2022. Validate the provider against this Windows 11 lab before relying on it for lifecycle operations.

The SSH backend requires:
- OpenSSH Server on Windows.
- PowerShell as the SSH server's default shell.
- A reachable SSH endpoint and a trusted host key.
- An identity with the required Hyper-V permissions.
- Membership in the Windows **Hyper-V Administrators** group for the host, VM and virtual-switch operations used by this project.

The current Ansible setting `ansible_shell_executable=powershell.exe` does not prove that PowerShell is the Windows SSH server's default shell. Verify the SSH default shell separately. Do not change OpenSSH, WinRM, firewall rules or group membership as part of the initial Terraform read-only pilot.

## 4. Configure the provider connection

Run Terraform from WSL2. Set the provider environment variables using the Windows connection details already stored in the untracked Ansible inventory. Do not copy real addresses, usernames or private-key paths into tracked Terraform files.

Example:

```bash
export HYPERV_BACKEND=ssh
export HYPERV_HOST="<ansible_host from the Windows inventory entry>"
export HYPERV_PORT="<ansible_port from the Windows inventory entry>"
export HYPERV_USERNAME="<ansible_user from the Windows inventory entry>"
export HYPERV_SSH_PRIVATE_KEY_PATH="<ansible_ssh_private_key_file from the Windows inventory entry>"
```

The provider also supports `HYPERV_SSH_KNOWN_HOSTS_PATH` when a non-default known-hosts file is required.

Do not disable SSH host-key verification. Do not place private keys, passwords or tokens in HCL, `*.tfvars`, GitHub Actions variables that are not required, or the repository.

## 5. Initialise and validate

### Install Terraform on WSL2

If the Terraform CLI is not installed, use HashiCorp's official Ubuntu package repository:

```bash
sudo apt-get update
sudo apt-get install -y gnupg software-properties-common wget

wget -O- https://apt.releases.hashicorp.com/gpg \
  | gpg --dearmor \
  | sudo tee /usr/share/keyrings/hashicorp-archive-keyring.gpg > /dev/null

echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/hashicorp-archive-keyring.gpg] https://apt.releases.hashicorp.com $(grep -oP '(?<=UBUNTU_CODENAME=).*' /etc/os-release || lsb_release -cs) main" \
  | sudo tee /etc/apt/sources.list.d/hashicorp.list

sudo apt-get update
sudo apt-get install terraform
terraform version
```

See the [official Terraform installation instructions](https://developer.hashicorp.com/terraform/install).

From the repository root:

```bash
cd infra/terraform/hyperv-lab

terraform version
terraform init
terraform fmt -check
terraform validate
terraform plan
```

The first `terraform init` downloads the pinned provider and creates `.terraform.lock.hcl`. Review and commit that lock file so future runs use the same provider build.

The plan performs read-only host and VM lookups. It must not contain resource creation, update or destruction actions. No `terraform apply` is required for this discovery-only configuration.

If the connection or permission check fails, stop and inspect the error. Do not weaken SSH verification or grant additional Windows permissions without reviewing the impact.

## 6. State and secret handling

Terraform state can contain infrastructure identifiers, addresses and sensitive values returned by providers. Treat state and saved plan files as sensitive.

- Keep `.terraform/`, state files, saved plans, crash logs and local variable files out of Git.
- Commit `.terraform.lock.hcl`.
- Use a restrictive file-creation mask before running Terraform:

  ```bash
  umask 077
  ```

- Do not upload state files or plan files to public storage.
- Do not store credentials in HCL or tracked variable files.
- Back up state before any backend migration or state manipulation.
- Use a remote backend with access control and state locking only when an appropriate secure service is selected and its cost and operational requirements are understood.

The initial pilot uses Terraform's local state. It does not require a paid service.

## 7. Resource adoption strategy

Existing infrastructure must be adopted gradually.

1. Run the read-only discovery configuration.
2. Record the current VM, switch, disk and network configuration independently.
3. Write Terraform resource definitions that match the existing resources.
4. Add import declarations or use the supported import command.
5. Run `terraform plan` and inspect every proposed change.
6. Adjust the configuration until the plan shows no unintended changes.
7. Apply the import only after reviewing the exact plan.
8. Manage future lifecycle changes through reviewed Terraform plans.

Import does not automatically guarantee that the configuration matches the real resource. Terraform's import documentation explicitly requires review of the resulting plan.

Never run `terraform apply` or `terraform destroy` against the existing lab without explicit approval. Do not recreate the existing VM, disks or virtual switch as a first-use exercise.

## 8. Tool boundaries for this lab

| Resource or task | Tool |
|---|---|
| Hyper-V VM lifecycle | Terraform, after import and validation |
| Hyper-V virtual switches and virtual disks | Terraform, after import and validation |
| WSL2 distribution and WSL configuration | Manual Windows/WSL administration unless a suitable supported provider is selected |
| Ubuntu package installation and service configuration | Ansible |
| PostgreSQL and MySQL configuration | Ansible and database-native tools |
| Prometheus, Grafana, Loki and exporters | Ansible |
| Application containers | Docker Compose |
| Quick Tunnel | `cloudflared` service managed by Ansible or systemd |
| Named Cloudflare Tunnel and DNS | Potential future Terraform scope, only if a domain is acquired |

Quick Tunnels use temporary hostnames and do not provide the stable DNS resources required by the named-tunnel workflow. Do not add a Cloudflare Terraform provider or domain resources to the current no-domain setup.

## 9. References

- [Terraform documentation](https://developer.hashicorp.com/terraform/docs)
- [Terraform state](https://developer.hashicorp.com/terraform/language/state)
- [Terraform sensitive data](https://developer.hashicorp.com/terraform/language/manage-sensitive-data)
- [Terraform import](https://developer.hashicorp.com/terraform/language/import)
- [Terraform provider requirements](https://developer.hashicorp.com/terraform/language/providers/requirements)
- [Hyper-V provider documentation](https://registry.terraform.io/providers/windsorcli/hyperv/latest/docs)
- [Hyper-V provider source and support matrix](https://github.com/windsorcli/terraform-provider-hyperv)
- [Ansible documentation](https://docs.ansible.com/)
