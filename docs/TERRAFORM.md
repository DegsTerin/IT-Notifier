# Terraform infrastructure management

**Status:** [PROPOSED] Cross-platform Infrastructure as Code strategy. The first provider pilot is read-only Hyper-V discovery.  
**Reference date:** 6 December 2026  
**Language:** English (United Kingdom)

## 1. Purpose

Terraform is the project's Infrastructure as Code control plane. It is intended to manage supported infrastructure resources across the laboratory and connected services. It is not limited to Hyper-V.

Terraform uses providers to communicate with each platform. Each provider must be evaluated and adopted independently. A platform is not considered Terraform-managed merely because it appears in this strategy.

The objectives are to:
- describe infrastructure as version-controlled configuration;
- create, update and retire supported infrastructure resources through reviewed plans;
- import existing resources without recreating them;
- provide repeatable infrastructure changes across supported platforms;
- keep infrastructure lifecycle separate from operating-system configuration and application deployment.

## 2. Tool ownership

| Tool | Owns | Does not replace |
|---|---|---|
| Terraform | Lifecycle of supported infrastructure resources exposed by validated providers. | Guest OS configuration, application deployment, database migration or operational troubleshooting. |
| Ansible | Operating-system configuration, packages, users, services, exporters, monitoring and repeatable host operations. | Infrastructure lifecycle resources already owned by Terraform. |
| Docker Compose | Application container definitions and deployment for the API, Worker and PostgreSQL when implemented. | Host/VM lifecycle or network infrastructure. |
| Native database tools and migrations | Backup, restore, data movement, schema migration, integrity checks and cutover. | Infrastructure provisioning. |
| GitHub Actions | Formatting, static validation and controlled CI workflows. | Automatic infrastructure apply. |

Every managed resource must have one lifecycle owner. Do not manage the same VM, switch, disk, container, database role or other resource through Terraform and another automation tool at the same time.

## 3. Platform coverage

| Environment / platform | Intended Terraform scope | Current boundary and status |
|---|---|---|
| Windows 11 Enterprise / Hyper-V | Hyper-V host metadata, VM lifecycle, virtual disks and virtual switches through windsorcli/hyperv. | First provider pilot. Read-only data sources only. Windows configuration, OpenSSH, firewall and services remain Ansible/PowerShell responsibilities. |
| WSL 2 Ubuntu | Only external Windows or virtualisation resources exposed through a suitable, validated provider. | Direct WSL distribution lifecycle and internal Linux service configuration are not adopted. Use Windows/WSL administration and Ansible. |
| Ubuntu Server guest | VM and virtual hardware lifecycle through the Hyper-V provider. | Guest OS, packages, users, services and database configuration remain Ansible/native-tool responsibilities. |
| Cloudflare | Supported account resources, named tunnels, DNS records and access policies through cloudflare/cloudflare. | Future provider integration. The current Quick Tunnel is temporary and process-managed. It is not a named Tunnel resource. No domain purchase is assumed. |
| GitHub | Optional repository settings, environments, variables and supported Actions configuration through integrations/github. | Future provider integration when a concrete configuration-management need is established. Source changes, reviews and workflow execution remain Git/GitHub Actions responsibilities. |
| Docker | Container resources only if an infrastructure ownership case is established and provider behaviour is validated. | Docker Compose remains the approved application deployment interface. Do not manage the same containers through both tools. |
| PostgreSQL / MySQL | Consider logical resources only when provider support, ownership and lifecycle behaviour are clear. | Backup, restore, data migration, schema evolution and data validation remain database-native workflows, Ansible and versioned migrations. SQL Server remains a monitoring-only target. |

The objective is to cover all relevant environments where a provider offers reliable resource management. It is not to force Terraform into unsupported areas. WSL 2 is a specific limitation: do not use ad-hoc local-exec scripts as a substitute for a maintained provider or as a general guest-configuration mechanism.

## 4. Repository layout and provider strategy

The current first-stage configuration is:

```text
infra/
└── terraform/
    └── hyperv-lab/
        ├── versions.tf
        ├── providers.tf
        ├── variables.tf
        ├── data.tf
        └── outputs.tf
```

Keep provider configurations isolated by platform or deployment stack. Add a new provider directory or root module only when its scope, authentication, state and ownership are defined. Do not add placeholder providers solely to make the directory look complete.

Initial provider candidates:

| Provider | Source | Planned use | Adoption gate |
|---|---|---|---|
| Hyper-V | windsorcli/hyperv | Local Windows Hyper-V host, VMs, virtual disks and switches. | Validate SSH backend, Windows shell, permissions and read-only discovery. |
| Cloudflare | cloudflare/cloudflare | Named Tunnel, DNS and access policy resources. | Requires a defined named-tunnel design, account token permissions and domain availability for DNS hostnames. |
| GitHub | integrations/github | Repository and Actions settings where useful. | Define exact resources, least-privilege token permissions and secret handling. |
| Docker | kreuzwerker/docker | Optional container-level resources. | Use only if Compose is no longer the single deployment owner for those containers. |
| PostgreSQL | cyrilgdn/postgresql | Optional logical database resources. | Validate provider compatibility and ensure database migrations remain separately controlled. |
| MySQL | petoju/mysql | Optional logical database resources. | Validate provider compatibility and ensure it cannot alter source data unexpectedly. |

The candidate list is not a statement that these providers are installed, configured, approved for production use or used by the current state. Pin exact versions when a provider is adopted. Check the official registry and upstream maintenance status before selection.

## 5. Current Hyper-V discovery pilot

The initial configuration is located at infra/terraform/hyperv-lab/ and uses windsorcli/hyperv pinned to 0.6.0.

It reads:
- Hyper-V host metadata through hyperv_host;
- the power state and reported IP addresses of lab-ubuntu-srv01 through hyperv_vm_state.

It contains no managed resource blocks. It does not import or change existing VMs, disks or switches.

The provider is pre-1.0. Keep the exact version constraint until an upgrade has been reviewed and tested.

### 5.1. Windows and SSH requirements

The provider uses an SSH backend and invokes PowerShell on the Windows host. Its requirements must be validated separately from Ansible.

Check:
- Microsoft OpenSSH Server is running and reachable;
- PowerShell is the SSH server's default shell, not merely the Ansible shell executable;
- SSH host-key verification is enabled;
- the selected identity has only the required Hyper-V permissions;
- the provider supports the actual Windows 11 Enterprise host version.

Do not change OpenSSH, WinRM, firewall rules or group membership as part of a read-only test without a separate impact review.

### 5.2. Connection variables

Set connection details from the private Ansible inventory. Do not commit real host addresses, usernames, private-key paths or credentials.

```bash
export HYPERV_BACKEND=ssh
export HYPERV_HOST="<Windows SSH host from the private inventory>"
export HYPERV_PORT="<Windows SSH port from the private inventory>"
export HYPERV_USERNAME="<Windows SSH user from the private inventory>"
export HYPERV_SSH_PRIVATE_KEY_PATH="<private key path on the WSL 2 control node>"
```

Do not disable SSH host-key verification.

## 6. Installation and static validation

Install Terraform from HashiCorp's official package repository. Follow the current [official installation instructions](https://developer.hashicorp.com/terraform/install).

From the repository root:

```bash
terraform version
terraform fmt -check -recursive infra/terraform
cd infra/terraform/hyperv-lab
terraform init -backend=false -input=false
terraform validate
```

The init -backend=false and validate steps download the pinned provider and validate the configuration. They do not connect to the Hyper-V host or change infrastructure.

Review and commit .terraform.lock.hcl. Keep the .terraform directory, state, saved plans, crash logs and local variable files out of Git.

A live read-only plan is a separate step. Confirm the provider connection, shell, host key and permissions first. Inspect the complete plan and verify that no resource creation, update, replacement or destruction is proposed.

## 7. State and secret handling

Terraform state and saved plans can contain infrastructure identifiers, addresses and sensitive values. Treat them as sensitive.

- Keep .terraform/, *.tfstate, *.tfstate.*, *.tfplan, crash logs and local *.tfvars out of Git.
- Commit .terraform.lock.hcl.
- Use umask 077 before initialising or running Terraform locally.
- Do not upload state or saved plans to public storage.
- Do not store credentials in HCL or tracked variable files.
- Back up state before backend migration or state manipulation.
- Start with local state for the pilot. Select a remote backend only after access control, locking, backup, cost and recovery requirements are understood.

## 8. Provider adoption and existing resources

Adopt resources gradually:

1. Record the platform resources and the current system of record.
2. Confirm provider maintenance, platform compatibility, authentication and permissions.
3. Pin the provider version and initialise the working directory.
4. Start with read-only data sources where available.
5. Write resource definitions that match existing infrastructure.
6. Back up state and review import instructions.
7. Import one resource or tightly related group at a time.
8. Run a plan and adjust configuration until no unintended changes remain.
9. Apply only the reviewed import or lifecycle plan after explicit approval.
10. Keep rollback and recovery steps available.

Import does not guarantee that the configuration matches the real resource. Review the resulting plan before any apply.

## 9. CI policy

GitHub Actions may run:
- terraform fmt -check -recursive;
- terraform init -backend=false;
- terraform validate;
- provider lock-file consistency checks where configured.

CI must not:
- run terraform apply or terraform destroy;
- access the live Hyper-V host for the static validation job;
- print credentials or state;
- disable provider or SSH security checks.

## 10. Operational safety

1. Keep discovery separate from resource mutation.
2. Review the complete plan before every apply.
3. Never run terraform apply or terraform destroy against the existing lab without explicit approval.
4. Do not delete or recreate existing VMs, disks, switches, databases or cloud resources as a first-use exercise.
5. Keep source databases intact until migration and cutover are separately validated and approved.
6. Do not publish internal management, database or monitoring endpoints.
7. Record actual provider versions and validation evidence in the technology inventory.

## 11. References

- [Terraform installation](https://developer.hashicorp.com/terraform/install)
- [Terraform documentation](https://developer.hashicorp.com/terraform/docs)
- [Terraform state](https://developer.hashicorp.com/terraform/language/state)
- [Terraform sensitive data](https://developer.hashicorp.com/terraform/language/manage-sensitive-data)
- [Terraform import](https://developer.hashicorp.com/terraform/language/import)
- [Terraform provider requirements](https://developer.hashicorp.com/terraform/language/providers/requirements)
- [Hyper-V provider documentation](https://registry.terraform.io/providers/windsorcli/hyperv/latest/docs)
- [Hyper-V provider source](https://github.com/windsorcli/terraform-provider-hyperv)
- [Cloudflare provider](https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs)
- [GitHub provider](https://registry.terraform.io/providers/integrations/github/latest/docs)
- [Docker provider](https://registry.terraform.io/providers/kreuzwerker/docker/latest/docs)
- [PostgreSQL provider](https://registry.terraform.io/providers/cyrilgdn/postgresql/latest/docs)
- [MySQL provider](https://registry.terraform.io/providers/petoju/mysql/latest/docs)
- [Ansible documentation](https://docs.ansible.com/)
