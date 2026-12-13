# Laboratory documentation

This directory contains the network design and implementation roadmap for the IT-Notifier development laboratory.

| Document | Purpose |
|---|---|
| [Network Architecture](NETWORK-ARCHITECTURE.md) | Current network baseline, proposed segmentation, SSH paths, traffic policy, discovery and change-control requirements. |
| [Environment Rebuild Roadmap](ENVIRONMENT-REBUILD-ROADMAP.md) | Ordered plan for Docker Desktop SSH and MongoDB containers, database relocation, backend delivery, clean rebuilds and acceptance tests. |
| [Database Migration Runbook](database-migration-runbook.md) | Current PostgreSQL/MySQL placement, audit state and migration controls. |
| [Database Test Environments](database-test-environments.md) | Earlier test-lab proposal and monitoring context. |

## Status rules

- Existing and validated configuration is labelled as such.
- Proposed architecture is not an implemented configuration.
- A planned task is not complete until execution evidence and acceptance checks are recorded.
- Do not apply infrastructure, change routing or firewall policy, migrate databases or retire source systems without the required review and explicit approval.
- Keep real IP addresses, credentials, private keys and sensitive network mappings in local private configuration, not in this public repository.

## Recommended reading order

1. [Network Architecture](NETWORK-ARCHITECTURE.md)
2. [Environment Rebuild Roadmap](ENVIRONMENT-REBUILD-ROADMAP.md)
3. [Database Migration Runbook](database-migration-runbook.md)
