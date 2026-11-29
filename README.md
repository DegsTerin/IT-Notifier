# Infrastructure Monitor

Plataforma modular e extensível para monitoramento de infraestrutura de TI e automação de configuração.

O projeto utiliza Prometheus, Grafana e Ansible para coletar, organizar e visualizar métricas de sistemas e serviços. A arquitetura foi planejada para receber integrações com servidores, computadores, bancos de dados, aplicações e equipamentos de rede.

> **Estado do projeto:** laboratório funcional com Ubuntu Server, Ubuntu no WSL2 e Windows 11 monitorados. Dashboard central, regras de alerta e o aplicativo Infrastructure Notifier ainda estão em desenvolvimento.

## Objetivos

- Centralizar métricas de diferentes sistemas e tecnologias.
- Monitorar disponibilidade e utilização de recursos.
- Automatizar instalações e configurações com Ansible.
- Criar dashboards gerais e específicos por tecnologia.
- Detectar indisponibilidade e condições anormais.
- Desenvolver um aplicativo Windows que apresente estados e notificações na bandeja do sistema.
- Permitir a inclusão de novos equipamentos por configuração, sem modificar a estrutura principal da automação.
- Documentar como reconstruir o laboratório a partir de uma instalação limpa.

## Arquitetura atual

```text
Ubuntu Server (Hyper-V) -- Node Exporter -------+
                                                |
Ubuntu 24.04 (WSL2) ----- Node Exporter --------+--> Prometheus --> Grafana
                                                |
Windows 11 ------------- Windows Exporter ------+

Prometheus e Grafana estão hospedados no Ubuntu 24.04 WSL2.
Ansible gerencia a instalação e a configuração dos componentes Linux.
```

Os exporters disponibilizam métricas. O Prometheus consulta esses endpoints periodicamente e o Grafana utiliza o Prometheus como fonte de dados.

## Arquitetura planejada

```text
Servidores, desktops, notebooks, VMs, bancos,
aplicações, switches, roteadores e dispositivos IP
                         |
                         v
        Exporters, agentes, SNMP, APIs e probes
                         |
                         v
                    Prometheus
                         |
              +----------+----------+
              |                     |
              v                     v
           Grafana            Alertas/eventos
              |                     |
              v                     v
        Dashboards          Infrastructure Notifier
                            Aplicativo Windows (planejado)
```

A arquitetura planejada não significa que todas as integrações já estejam implementadas.

## Tecnologias

| Tecnologia | Finalidade | Estado |
|---|---|---|
| Prometheus | Coleta e armazenamento de métricas | Implementado |
| Grafana OSS | Dashboards e visualização | Implementado |
| Ansible | Automação de configuração | Implementado, em evolução |
| Node Exporter | Métricas de Linux | Implementado |
| Windows Exporter | Métricas de Windows | Implementado |
| Hyper-V | Virtualização do laboratório | Em uso no laboratório |
| C# / .NET | Aplicativo Infrastructure Notifier | Planejado |

## Ambientes atualmente monitorados

| Ambiente | Coletor | Identificação no Prometheus |
|---|---|---|
| Ubuntu Server em VM Hyper-V | Node Exporter | `Ubuntu Server - Hyper-V` |
| Ubuntu 24.04 no WSL2 | Node Exporter | `Ubuntu 24.04 - WSL2` |
| Windows 11 (host) | Windows Exporter | `Windows 11 - Notebook` |

Os três ambientes foram validados como `UP` no Prometheus após reinicialização dos sistemas. O próprio Prometheus também possui um target de saúde.

### Métricas disponíveis

Nos ambientes Linux, estão disponíveis métricas de CPU, memória, sistemas de arquivos e rede, conforme os coletores habilitados.

No Windows, estão disponíveis métricas de CPU, memória física, volumes lógicos, informações do sistema operacional e outras métricas disponibilizadas pelos coletores habilitados.

## Expansão prevista

A arquitetura poderá receber integrações específicas para cada tecnologia:

| Categoria | Exemplos | Integração possível |
|---|---|---|
| Sistemas operacionais | Linux e Windows | Node Exporter e Windows Exporter |
| Bancos de dados | MySQL, MariaDB, PostgreSQL, SQL Server, Oracle, MongoDB e Redis | Exporters específicos |
| Aplicações e serviços | APIs, aplicações Java/.NET, Apache, Nginx e IIS | Exporters, métricas próprias e OpenTelemetry |
| Rede | Switches, roteadores, firewalls e access points | SNMP Exporter e APIs dos fabricantes |
| Dispositivos IP | Impressoras, câmeras, NAS e nobreaks | SNMP, HTTP, TCP, ICMP e APIs |

A disponibilidade de um dispositivo por IP não garante acesso a métricas internas. CPU, memória, temperatura e interfaces dependem de suporte a agente, SNMP, API ou protocolo compatível.

## Infrastructure Notifier

O Infrastructure Notifier é o nome provisório de um aplicativo próprio para Windows, inspirado no conceito de aplicações que permanecem na área de notificação do sistema e informam mudanças de estado.

### Funcionalidades planejadas

- Ícone verde para ambientes operacionais.
- Ícone amarelo para condições de atenção.
- Ícone vermelho para incidentes críticos.
- Estado desconhecido quando o serviço central de monitoramento estiver indisponível.
- Menu com situação individual dos equipamentos.
- Notificações nativas do Windows.
- Histórico de eventos e recuperação.
- Atalho para abrir o dashboard Grafana.
- Inicialização automática com o Windows.

A implementação está planejada em C#/.NET. O aplicativo ainda não foi desenvolvido. Será uma implementação independente, sem código ou recursos proprietários de terceiros e sem afiliação a outros produtos.

## Estrutura do repositório

```text
ansible/
├── .gitignore
├── AGENTS.md
├── README.md
├── ansible.cfg
├── inventory/
│   ├── hosts.ini.example
│   └── group_vars/
│       ├── linux_lab.yml
│       └── local.yml.example
├── playbooks/
└── roles/
```

A listagem detalhada de playbooks, roles, variáveis, templates e procedimentos está no [AGENTS.md](AGENTS.md).

## Pré-requisitos

Para reproduzir o laboratório atual:

- Windows 11 com virtualização habilitada.
- Hyper-V.
- WSL2 com Ubuntu 24.04.
- Uma VM Ubuntu Server 24.04.
- Python 3, Ansible Core e Git.
- Acesso administrativo aos sistemas que receberão os agentes.
- Conectividade SSH do control node para os hosts Linux.
- PowerShell com privilégios administrativos para instalar o Windows Exporter.

Consulte `AGENTS.md` para versões, decisões de arquitetura e procedimentos operacionais registrados. As versões e instruções devem ser revistas antes de atualizar ou reconstruir o ambiente.

## Instalação e configuração

Os arquivos `.example` são modelos. Copie-os para os nomes locais e ajuste os valores para sua rede. Os arquivos reais não devem ser commitados.

### 1. Clonar o repositório

```bash
git clone <URL_DO_REPOSITORIO>
cd <DIRETORIO_DO_REPOSITORIO>
```

### 2. Preparar o inventário

```bash
cp inventory/hosts.ini.example inventory/hosts.ini
```

Edite `inventory/hosts.ini` e configure os hosts, endereços, usuários, portas e caminhos de chave SSH apropriados ao seu ambiente.

### 3. Preparar os targets do Prometheus

```bash
cp inventory/group_vars/local.yml.example inventory/group_vars/local.yml
```

Edite `inventory/group_vars/local.yml` com os endpoints que o servidor Prometheus consegue alcançar. Cada target pode receber labels, como `monitor_host`, para identificação nos dashboards e consultas.

### 4. Validar inventário e conectividade

```bash
ansible-inventory --graph
ansible linux_lab -m ping
```

O exemplo de inventário usa valores ilustrativos. Ajuste o grupo e os hosts conforme o ambiente real. Se o nome do grupo for alterado, atualize também os `hosts:` dos playbooks correspondentes.

### 5. Instalar Node Exporter em um host Linux

```bash
ansible-playbook playbooks/monitoramento.yml --ask-become-pass
```

O inventário e os grupos precisam corresponder aos hosts definidos no playbook.

### 6. Instalar Node Exporter no WSL2

```bash
ansible-playbook playbooks/monitoramento_wsl.yml --ask-become-pass
```

Esta etapa se aplica quando o WSL2 também será monitorado e o Ansible estiver executando dentro dele.

### 7. Instalar Prometheus e Grafana

```bash
ansible-playbook playbooks/monitoramento_local.yml --ask-become-pass
```

A role `monitoring_stack` instala e configura Prometheus e Grafana, provisiona o datasource e registra o provider de dashboards. A configuração adicional de scrape é carregada de `inventory/group_vars/local.yml`.

### 8. Instalar Windows Exporter

Instale o Windows Exporter no Windows pelo instalador oficial publicado em:

https://github.com/prometheus-community/windows_exporter/releases

Configure o firewall para permitir a conexão apenas das origens necessárias. Não exponha a porta do exporter indiscriminadamente.

### 9. Validar serviços e targets

No Ubuntu que hospeda Prometheus:

```bash
systemctl is-active prometheus grafana-server prometheus-node-exporter
curl -fsS http://127.0.0.1:9090/-/healthy
```

Consultar targets ativos:

```bash
curl -sS http://127.0.0.1:9090/api/v1/targets
```

A interface Grafana estará disponível em `http://localhost:3000`, conforme a configuração local.

> **Limite da documentação:** o laboratório existente foi montado e validado. O procedimento de reconstrução descrito aqui é um guia inicial; ainda precisa ser executado integralmente em um ambiente limpo antes de ser considerado reproduzível de ponta a ponta.

## Dashboards e alertas

O Grafana possui datasource Prometheus provisionado e provider de dashboards configurado. O dashboard Node Exporter Full foi importado manualmente durante a montagem do laboratório.

Ainda estão pendentes:

- Dashboard central de infraestrutura provisionado pelo Ansible.
- Dashboard específico de Windows versionado no projeto.
- Regras de alerta para disponibilidade, CPU, memória e disco.
- Contact points e políticas de notificação.
- Testes documentados de alertas ativos, resolvidos e notificações.

## Segurança

- Não versionar senhas, tokens, chaves privadas, certificados ou credenciais.
- Manter inventários e arquivos de configuração locais fora do Git.
- Utilizar Ansible Vault para segredos de automação.
- Restringir portas de exporters por firewall e origem.
- Não expor Prometheus e Grafana diretamente à Internet.
- Utilizar contas com privilégios mínimos.
- Revisar arquivos e histórico Git antes da publicação.

O `.gitignore` ajuda a excluir arquivos locais, mas não substitui uma auditoria de segurança.

## Documentação técnica

O [AGENTS.md](AGENTS.md) é o dossiê técnico e a referência operacional do projeto. Contém arquitetura, inventário, versões, configurações, playbooks, roles, templates, consultas PromQL, procedimentos de operação, plano de reconstrução e roadmap.

Leia o documento antes de alterar a infraestrutura ou a automação.

## Roadmap

| Fase | Entrega | Estado |
|---|---|---|
| 1 | Laboratório Linux e Windows | Concluído |
| 2 | Prometheus e Grafana | Concluído |
| 3 | Automação Ansible | Em evolução |
| 4 | Dashboard central | Pendente |
| 5 | Regras de alerta e notificações | Pendente |
| 6 | Infrastructure Notifier para Windows | Planejado |
| 7 | Integração com bancos de dados | Planejado |
| 8 | Monitoramento de rede via SNMP | Planejado |
| 9 | Integração com aplicações e APIs | Planejado |
| 10 | Reconstrução integral e publicação | Pendente |

## Contribuição

Antes de enviar alterações:

1. Leia o `AGENTS.md`.
2. Preserve a separação entre defaults universais e configurações locais.
3. Valide YAML e playbooks Ansible.
4. Valide templates Prometheus com `promtool`.
5. Documente alterações de arquitetura.
6. Não inclua informações privadas do ambiente de laboratório.

## Licença

A licença de código aberto ainda não foi definida. Até que uma licença seja adicionada, não presuma permissões amplas de uso, modificação ou redistribuição.

## Aviso

Este é um projeto independente. A menção a tecnologias, protocolos, fabricantes ou produtos tem finalidade de compatibilidade e documentação e não implica afiliação ou endosso.

---

**Projeto:** Infrastructure Monitor
**Documentação técnica:** [AGENTS.md](AGENTS.md)
**Estado:** desenvolvimento ativo
