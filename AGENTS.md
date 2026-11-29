# AGENTS.md

## Dossiê técnico e instruções para agentes de desenvolvimento

**Projeto:** plataforma modular de monitoramento de infraestrutura
**Documento:** baseline técnico, guia de operação, plano de reconstrução e orientação para desenvolvimento
**Versão do documento:** 0.1.2
**Data de referência:** 28/11/2026
**Idioma:** português (Brasil)
**Estado:** laboratório funcional; refatoração universal aplicada e documentada; dashboard central, alertas e Notifier ainda em desenvolvimento

> Este arquivo é a referência principal para pessoas e agentes de programação que trabalharem neste repositório. Leia-o antes de alterar código, playbooks, templates, dashboards ou o futuro aplicativo Windows.

---

# 1. Regras para agentes de programação

## 1.1. Regras obrigatórias

1. Leia este documento antes de propor ou executar alterações.
2. Não presuma que uma etapa foi executada só porque existe um arquivo ou uma instrução para executá-la. Diferencie sempre **criado**, **aplicado**, **validado** e **publicado**.
3. Preserve o funcionamento atual da coleta Prometheus e do Grafana. Faça alterações pequenas, idempotentes e reversíveis.
4. Use Ansible para instalar e configurar componentes Linux sempre que houver suporte adequado. Evite substituir automação existente por comandos manuais sem justificativa.
5. Não invente métricas, nomes de coletores, opções, APIs, versões ou compatibilidade. Consulte a documentação oficial e valide com comandos reais antes de implementar.
6. Valide YAML, templates Jinja2 e configuração Prometheus antes de reiniciar serviços. Use `promtool check config` para a configuração do Prometheus.
7. Não exponha serviços de métricas à rede inteira. Restrinja firewall e interfaces de escuta ao mínimo necessário.
8. Nunca registre no Git credenciais, senhas, tokens, chaves SSH, certificados privados, arquivos de banco de dados, dumps, dados de séries temporais ou inventários locais com endereços reais.
9. Não coloque credenciais diretamente em templates, dashboards, código C# ou arquivos versionados. Use Ansible Vault, variáveis de ambiente protegidas ou armazenamento seguro no Windows.
10. Não copie código, imagens, ícones, identidade visual ou recursos proprietários de MySQL Notifier. O produto será uma implementação independente, inspirada apenas no conceito de monitoramento na bandeja do sistema e notificações de mudança de estado.
11. Não use o nome, logotipo ou identidade de MySQL/Oracle para batizar ou apresentar o produto como oficial. O projeto não é afiliado à Oracle nem ao MySQL.
12. Mantenha a documentação sincronizada com o comportamento real. Quando uma decisão mudar, atualize este arquivo e os documentos relacionados.
13. Para operações destrutivas, migrações, remoção de dados ou abertura de portas, explique o impacto e forneça uma etapa de validação/rollback.
14. Prefira instruções passo a passo, com um comando ou alteração por etapa quando houver interação com o operador.

## 1.2. Convenções de estado

Use os seguintes marcadores na documentação e nas tarefas:

- **[VALIDADO]**: executado e confirmado por saída de comando ou teste.
- **[APLICADO]**: configuração implantada no ambiente, mas ainda sem teste funcional completo.
- **[CRIADO]**: arquivo ou código existe, mas não foi aplicado.
- **[PENDENTE]**: ainda não implementado.
- **[PROPOSTA]**: desenho recomendado, sujeito a validação/decisão.
- **[ATENÇÃO]**: limitação, risco ou premissa a confirmar.

Não transforme um item [CRIADO] ou [PROPOSTA] em [VALIDADO] sem evidência.

---

# 2. Visão do produto

O objetivo é construir uma plataforma de monitoramento de infraestrutura, inicialmente local e sem dependência de serviços pagos, que possa ser reconstruída do zero e publicada no GitHub.

A solução terá dois produtos integrados:

1. **Dashboard central no Grafana:** visão consolidada de disponibilidade, CPU, memória, discos, rede, alertas e histórico dos ambientes monitorados.
2. **Aplicativo Windows de bandeja, nome provisório `Infrastructure Notifier`:** experiência inspirada no conceito do MySQL Notifier. Deve permanecer na área de notificações do Windows, mostrar o estado geral e individual dos recursos monitorados e emitir notificações nativas quando houver mudanças relevantes.

O aplicativo Notifier não substitui Prometheus ou Grafana. Ele será uma interface leve para consulta rápida e notificações. O Grafana continuará sendo a interface de análise detalhada.

## 2.1. Experiência desejada do Notifier

Comportamento proposto:

- Ícone **verde**: recursos monitorados disponíveis e sem alertas relevantes.
- Ícone **amarelo**: existem alertas de atenção, por exemplo CPU, memória ou disco acima dos limites definidos.
- Ícone **vermelho**: existe falha crítica, como host/exporter indisponível ou disco em condição crítica.
- Ícone **cinza/desconhecido**: o próprio serviço central de monitoramento não responde ou os dados estão desatualizados. Não confundir falha do Prometheus com falha de todos os equipamentos.
- Menu de contexto com os ambientes e seus estados individuais.
- Notificações nativas do Windows para novas ocorrências, mudanças de severidade e recuperação.
- Opção para abrir o dashboard central no navegador.
- Inicialização automática com o Windows, configurável pelo usuário.
- Controle de frequência e deduplicação de notificações para evitar notificações repetitivas.

A aplicação deve distinguir pelo menos estes estados: `Healthy`, `Warning`, `Critical`, `Unknown` e `Recovering` (o último pode ser implementado numa fase posterior).

## 2.2. Escopo futuro

A arquitetura deve permitir adicionar, sem reconstruir a plataforma:

- Servidores físicos e virtuais Linux e Windows.
- Desktops e notebooks.
- Bancos de dados: MySQL, MariaDB, PostgreSQL, Microsoft SQL Server, Oracle, MongoDB, Redis e outros, conforme exporters/integradores disponíveis.
- Aplicações e serviços: sistemas ERP, IIS, Apache, Nginx, APIs, aplicações Java/.NET, containers e serviços Windows/Linux.
- Rede: switches, roteadores, firewalls, access points e equipamentos Wi-Fi.
- Dispositivos IP: impressoras, câmeras, NAS, nobreaks, sensores e outros dispositivos que exponham SNMP, HTTP, TCP, ICMP ou API.

**Limite importante:** um endereço IP alcançável pode ser monitorado quanto à disponibilidade, latência ou porta TCP, mas isso não garante acesso a métricas internas. CPU, memória, interfaces, temperatura, toner, estado de bateria e outros dados dependem de agente, SNMP, API ou protocolo suportado pelo dispositivo.

---

# 3. Arquitetura atual e arquitetura-alvo

## 3.1. Arquitetura atual validada

```mermaid
flowchart TB
    subgraph Sources[Ambientes monitorados]
      VM[Ubuntu Server na VM Hyper-V\nNode Exporter :9100]
      WSL[Ubuntu 24.04 WSL2\nNode Exporter :9100]
      WIN[Windows 11\nwindows_exporter :9182]
    end
    VM -->|Portproxy Windows / rede interna| PROM
    WSL -->|127.0.0.1:9100| PROM
    WIN -->|Gateway WSL / TCP 9182| PROM
    subgraph WSLHost[Ubuntu 24.04 no WSL2]
      PROM[Prometheus 3.16.0\n127.0.0.1:9090]
      GRAF[Grafana OSS 13.3.2\n127.0.0.1:3000]
      PROM --> GRAF
    end
```

Prometheus executa as coletas (pull) a cada 30 segundos. Grafana consulta Prometheus como datasource. Os três exporters de host são:

- Node Exporter da VM Ubuntu Hyper-V.
- Node Exporter do Ubuntu WSL2.
- Windows Exporter do Windows 11.

## 3.2. Arquitetura-alvo

```mermaid
flowchart TB
    subgraph Targets[Fontes de telemetria]
      HOSTS[Servidores, desktops e notebooks]
      DBS[Bancos de dados]
      NET[Switches, roteadores e dispositivos IP]
      APPS[Aplicações, APIs e serviços]
    end
    COL[Exporters, agentes e probes\nNode / Windows / Database / SNMP / Blackbox / OpenTelemetry]
    PROM[Prometheus]
    ALERT[Grafana Alerting / Alertmanager]
    GRAF[Grafana\nDashboard central e dashboards detalhados]
    NOTIFIER[Infrastructure Notifier\nAplicativo Windows de bandeja]
    LOGS[Opcional em fase futura:\nGrafana Alloy + Loki para logs]
    HOSTS --> COL
    DBS --> COL
    NET --> COL
    APPS --> COL
    COL --> PROM
    PROM --> GRAF
    PROM --> ALERT
    ALERT --> NOTIFIER
    GRAF --> NOTIFIER
    COL -. coleta de logs futura .-> LOGS
```

A arquitetura-alvo é uma proposta, não está toda implantada. A integração do Notifier com alertas, autenticação e disponibilidade do serviço central ainda precisa ser projetada e testada.

## 3.3. Princípios

- Manter uma fonte central de métricas Prometheus.
- Usar labels estáveis para identificar cada recurso, especialmente `monitor_host`, `job`, `instance`, `environment`, `site` e `role` quando fizerem sentido.
- Usar exporters específicos para cada tipo de fonte. Não presumir que Node Exporter monitora Windows, bancos ou equipamentos de rede.
- Separar métricas, logs e traces. Prometheus trata métricas; logs poderão ser adicionados futuramente com Loki e Grafana Alloy; traces poderão ser adicionados se houver necessidade.
- Manter a infraestrutura reproduzível por Ansible e os dashboards/alertas como código.
- Evitar dependência de nuvem ou custo recorrente para o laboratório inicial.

---

# 4. Ambiente de laboratório atual

Os endereços IP abaixo não são registrados neste documento para evitar publicar topologia local. Use variáveis e inventários locais não versionados.

## 4.1. Host físico Windows

- Notebook de laboratório com Windows 11 Enterprise.
- CPU observada: Intel Core i5-10300H, 4 cores / 8 threads.
- 16 GB RAM e SSD de 1 TB.
- O modelo comercial do notebook foi omitido desta documentação pública; os dados de hardware são mantidos apenas como referência de dimensionamento.
- Hyper-V habilitado.
- PowerShell 7.7.0 observado no laboratório.
- Serviço `iphlpsvc` em execução, utilizado pelo `netsh interface portproxy`.
- Windows Exporter 0.32.1 instalado como serviço `windows_exporter`.
- Serviço confirmado como `Running`.
- Porta TCP 9182 em estado `Listen`, endereço local observado `::`.
- `http://127.0.0.1:9182/metrics` respondeu HTTP 200.
- Regra de firewall criada: `Prometheus Windows Exporter from WSL2`, entrada TCP 9182, origem restrita ao IP atual do WSL2.

**Atenção:** o endereço IP do WSL2 pode mudar após reinicialização. A regra de firewall com endereço de origem fixo deve ser revisada/atualizada após mudanças de IP. Não abra 9182 para qualquer origem.

## 4.2. Ubuntu 24.04 WSL2

- Ubuntu 24.04.5 LTS.
- Kernel observado: `6.18.58.1-microsoft-standard-WSL2`.
- 4 CPUs visíveis.
- Aproximadamente 3,8 GiB de RAM visíveis e 4 GiB de swap na configuração observada.
- Ansible Core 2.16.3.
- Python 3.12.3.
- Git 2.43.0.
- Prometheus 3.16.0 instalado nativamente, serviço systemd `prometheus`.
- Grafana OSS 13.3.2, serviço `grafana-server`.
- Node Exporter instalado pelo pacote Ubuntu `prometheus-node-exporter`.
- Prometheus escuta em `127.0.0.1:9090`.
- Grafana escuta em `127.0.0.1:3000`.
- Node Exporter WSL escuta na porta 9100 e `/metrics` respondeu HTTP 200.
- Projeto Ansible atual em `~/lab/ansible`.

O `systemctl` pode indicar estado `degraded` por falha de `getty@tty1.service` no WSL2. Essa ocorrência foi considerada não bloqueante no laboratório, pois os serviços necessários funcionam. Reavaliar se afetar inicialização ou operação.

## 4.3. Ubuntu Server na VM Hyper-V

- Ubuntu Server 24.04.5 LTS.
- Hostname: `lab-ubuntu-srv01`.
- Kernel observado: `6.8.0-151-generic`.
- 2 vCPUs, aproximadamente 4 GiB RAM e 2 GiB swap.
- SSH ativo.
- Node Exporter instalado via Role Ansible `node_exporter`.
- Node Exporter escuta na porta 9100.
- VM está em uma rede interna do Hyper-V.
- A comunicação WSL2 → VM usa encaminhamento por `netsh interface portproxy` no Windows. Portas observadas: 2222 para SSH e 9100 para métricas.
- No inventário Ansible, o host remoto usa o alias `lab-ubuntu-srv01` e porta SSH 2222.

Não assuma que os endereços da VM, do gateway Windows ou do WSL2 são permanentes. Descubra os valores atuais antes de reproduzir o laboratório.

---

# 5. Versões e componentes confirmados

| Componente | Versão/estado observado | Observação |
|---|---|---|
| Windows | Windows 11 Enterprise | Host físico |
| PowerShell | 7.7.0 | Instalador do exporter executado aqui |
| Ubuntu WSL2 | 24.04.5 LTS | Control plane atual |
| Ubuntu VM | 24.04.5 LTS | Host Linux remoto |
| Ansible Core | 2.16.3 | Executado no WSL2 |
| Python | 3.12.3 | WSL2 |
| Git | 2.43.0 | WSL2 |
| Prometheus | 3.16.0 | Serviço no WSL2 |
| Grafana OSS | 13.3.2 | Serviço no WSL2 |
| Node Exporter | Pacote Ubuntu `prometheus-node-exporter` | WSL2 e VM |
| Windows Exporter | 0.32.1 | MSI oficial, serviço Windows |

As versões acima descrevem o laboratório no momento do registro. Antes de reconstruir ou publicar releases, confirmar versões suportadas e atualizar hashes/documentação em fontes oficiais.

---

# 6. Estrutura Ansible atual

**Diretório do projeto no WSL2:** `~/lab/ansible`.

## 6.1. Árvore atual observada

```text
ansible/
├── .gitignore
├── AGENTS.md
├── ansible.cfg
├── inventory/
│   ├── hosts.ini                  # inventário real, ignorado pelo Git
│   ├── hosts.ini.example          # exemplo público, sem dados reais
│   └── group_vars/
│       ├── linux_lab.yml          # variáveis não secretas do grupo Linux
│       └── local.yml              # targets e UID locais, ignorado pelo Git
├── playbooks/
│   ├── demo_handlers_role.yml
│   ├── diagnostico.yml
│   ├── diagnostico_armazenamento.yml
│   ├── diagnostico_armazenamento_role.yml
│   ├── diagnostico_servicos.yml
│   ├── diagnostico_vm.yml
│   ├── estrutura_diretorios.yml
│   ├── gerenciar_pacotes.yml
│   ├── gerenciar_servicos.yml
│   ├── gerenciar_servicos_role.yml
│   ├── identidade_sistema.yml
│   ├── monitoramento.yml
│   ├── monitoramento_host.yml
│   ├── monitoramento_local.yml
│   ├── monitoramento_wsl.yml
│   └── usuarios_grupos.yml
└── roles/
    ├── demo_handlers/
    │   ├── handlers/main.yml
    │   └── tasks/main.yml
    ├── diagnostico_armazenamento/
    │   ├── defaults/main.yml
    │   └── tasks/main.yml
    ├── gerenciar_servicos/
    │   └── tasks/main.yml
    ├── monitoring_stack/
    │   ├── defaults/main.yml
    │   ├── handlers/main.yml
    │   ├── tasks/main.yml
    │   └── templates/
    │       ├── grafana-dashboards-provider.yml.j2
    │       ├── prometheus-datasource.yml.j2
    │       ├── prometheus.service.j2
    │       └── prometheus.yml.j2
    └── node_exporter/
        ├── defaults/main.yml
        └── tasks/main.yml
```

A árvore é o estado conhecido durante a documentação. Antes do commit, execute `find . -not -path './.git/*' -type f` para confirmar se novos arquivos foram adicionados.

## 6.2. `ansible.cfg` atual

```ini
[defaults]
inventory = ./inventory/hosts.ini
roles_path = ./roles
host_key_checking = True
interpreter_python = auto_silent
forks = 5
timeout = 20

[privilege_escalation]
become = False
```

O inventário padrão é local e está ignorado pelo Git. O repositório inclui `inventory/hosts.ini.example` para servir de modelo.

## 6.3. Inventário local e exemplo público

A nomenclatura universal atual é:

- Grupo remoto: `linux_lab`.
- Host remoto: `lab-ubuntu-srv01`.
- Grupo local: `local`.
- Host local: `localhost`.

O inventário real `inventory/hosts.ini` contém endereço do gateway Windows, porta SSH encaminhada, usuário remoto e caminho da chave privada. Esse arquivo é local e não deve ser publicado.

O exemplo público `inventory/hosts.ini.example` foi criado com este conteúdo:

```ini
# Inventario de exemplo para ambientes Linux.
# Copie para hosts.ini e ajuste os parametros conforme seu ambiente.

[local]
localhost ansible_connection=local

[linux_lab]
linux-server-01 ansible_host=192.0.2.10 ansible_port=22 ansible_user=ubuntu ansible_ssh_private_key_file=~/.ssh/id_ed25519
```

`192.0.2.10` é um endereço reservado para documentação e não corresponde ao host real. Para reconstruir, copie o exemplo para `inventory/hosts.ini` e ajuste os campos localmente.

**Validações já executadas:**

```bash
ansible-inventory --graph
ansible linux_lab -m ping
```

A árvore do inventário mostrou `local/localhost` e `linux_lab/lab-ubuntu-srv01`. O ping SSH retornou `SUCCESS` e `pong` após a migração do grupo e do alias.

## 6.4. Variáveis de grupo e configuração específica da instalação

### `inventory/group_vars/linux_lab.yml`

Conteúdo observado:

```yaml
---
alerta_uso_disco_pct: 25
```

É uma variável não secreta e pode ser versionada se continuar sendo usada/documentada.

### `inventory/group_vars/local.yml`

Este arquivo contém a configuração específica do laboratório local e foi confirmado como ignorado por:

```bash
git check-ignore -v inventory/group_vars/local.yml
```

Ele contém:

- `grafana_prometheus_datasource_uid` com o UID observado nesta instalação.
- `prometheus_additional_scrape_configs` com os jobs `node`, `wsl` e `windows`.
- Targets locais e labels `monitor_host` para Ubuntu Server Hyper-V, Ubuntu WSL2 e Windows 11.

O conteúdo real inclui endereços privados e, por isso, não deve ser publicado. Criar um arquivo público `inventory/group_vars/local.yml.example` com endereços/documentação fictícios e explicações para cada target. A pessoa que instalar deverá copiar esse exemplo para `local.yml` e preencher valores reais.

## 6.5. `.gitignore` e Git local

- `.gitignore` foi criado e impede versionar `inventory/hosts.ini`, `inventory/host_vars/`, arquivos de credenciais/chaves e `inventory/group_vars/local.yml`.
- `inventory/hosts.ini.example` permanece versionável.
- Os arquivos auxiliares `AGENTS.md:Zone.Identifier` e `AGENTS.md:mshield` foram inspecionados, identificados como metadados do download/caminho local e removidos. O `AGENTS.md` principal foi preservado.
- O repositório local foi inicializado com `git init` e a branch foi renomeada para `main`.
- **Ainda não foi feito `git add`, commit ou push.**
- Antes do primeiro commit, auditar `git status --short --untracked-files=all`, revisar todos os arquivos sinalizados por busca de termos sensíveis e conferir `git check-ignore` para os inventários locais.

## 6.6. Papéis (roles) principais

### `roles/node_exporter`

Defaults observados:

```yaml
---
node_exporter_package: prometheus-node-exporter
node_exporter_service: prometheus-node-exporter
```

A Role instala o pacote pelo APT e garante que o serviço esteja iniciado e habilitado.

### `roles/monitoring_stack`

Instala/configura Prometheus e Grafana no WSL2. Inclui criação de usuário/grupo Prometheus, diretórios, download do arquivo de release com SHA256, binários, configuração, unidade systemd, repositório APT oficial do Grafana, datasource e provider de dashboards.

A Role usa `prometheus_additional_scrape_configs` para receber dinamicamente os jobs definidos na configuração local. Os endereços dos exporters não ficam mais nos defaults públicos.

## 6.7. Playbooks e validação

Playbooks de monitoramento principais:

- `playbooks/monitoramento.yml`: aplica a Role `node_exporter` ao grupo `linux_lab` (VM Ubuntu).
- `playbooks/monitoramento_wsl.yml`: aplica a Role `node_exporter` ao host local WSL2.
- `playbooks/monitoramento_local.yml`: aplica a Role `monitoring_stack` no WSL2.

Outros playbooks de diagnóstico e administração estão listados na árvore acima. Todos os 16 arquivos `playbooks/*.yml` passaram por `ansible-playbook <arquivo> --syntax-check` na validação mais recente. Essa verificação testa sintaxe/estrutura, não executa as tarefas nem comprova o comportamento de cada playbook.

A conexão remota `ansible linux_lab -m ping` foi testada com sucesso. O inventário apresentou a seguinte estrutura:

```text
all
├── local
│   └── localhost
└── linux_lab
    └── lab-ubuntu-srv01
```

# 7. Configuração Prometheus atual

## 7.1. Defaults da Role

Os defaults públicos da Role `monitoring_stack` incluem:

```yaml
prometheus_version: "3.16.0"
prometheus_listen_address: "127.0.0.1:9090"
prometheus_retention_time: "7d"
prometheus_scrape_interval: "30s"
prometheus_additional_scrape_configs: []
grafana_repository_key: "/etc/apt/keyrings/grafana.asc"
grafana_http_addr: "127.0.0.1"
grafana_prometheus_datasource_uid: "PBFA97CFB590B2093"
```

O UID acima é o valor observado e adotado na instalação atual. Apesar de não ser segredo, um projeto público deve permitir substituí-lo por instalação. A configuração local também o declara para manter o mesmo datasource nesta instância.

Os defaults não contêm mais IPs do laboratório nem variáveis separadas `prometheus_node_exporter_target`/`prometheus_windows_exporter_target`. Os jobs adicionais são fornecidos por `inventory/group_vars/local.yml`, ignorado pelo Git.

## 7.2. Template dinâmico aplicado

O arquivo atual `roles/monitoring_stack/templates/prometheus.yml.j2` contém:

```jinja2
global:
  scrape_interval: {{ prometheus_scrape_interval }}
  evaluation_interval: {{ prometheus_scrape_interval }}

scrape_configs:
  - job_name: prometheus
    static_configs:
      - targets:
          - "127.0.0.1:9090"

{% if prometheus_additional_scrape_configs | length > 0 %}
{{ prometheus_additional_scrape_configs | to_nice_yaml(indent=2) | indent(2, true) }}
{% endif %}
```

Ao reconstruir o template, conferir a primeira linha `global:` sem espaço inicial. O snippet acima demonstra o conteúdo Jinja2; usar o arquivo versionado como fonte de verdade.

A lista `prometheus_additional_scrape_configs` recebe os jobs necessários por instalação. No laboratório atual ela gera `node`, `wsl` e `windows`, cada qual com `monitor_host`:

- `Ubuntu Server - Hyper-V`
- `Ubuntu 24.04 - WSL2`
- `Windows 11 - Notebook`

O job `prometheus` monitora `127.0.0.1:9090` e não recebe `monitor_host`, para que não seja interpretado como um host monitorado no painel geral.

## 7.3. Renderização e validação comprovadas

A renderização ad-hoc inicial com `-e @roles/monitoring_stack/defaults/main.yml` produziu somente o job Prometheus, pois o valor vazio de `prometheus_additional_scrape_configs` passado como variável extra teve precedência sobre a variável do inventário. Não usar esse procedimento para testar os jobs locais.

O teste correto forneceu apenas `prometheus_scrape_interval=30s`, permitindo que Ansible carregasse `inventory/group_vars/local.yml` automaticamente:

```bash
ansible localhost -m ansible.builtin.template \
  -e "prometheus_scrape_interval=30s" \
  -a "src=roles/monitoring_stack/templates/prometheus.yml.j2 dest=/tmp/prometheus-validation.yml"

/usr/local/bin/promtool check config /tmp/prometheus-validation.yml
```

A renderização apresentou os quatro jobs esperados (`prometheus`, `node`, `wsl`, `windows`) e `promtool` retornou `SUCCESS`.

## 7.4. Targets ativos após refatoração e reinicialização

Depois de aplicar a Role refatorada e reiniciar os serviços, a verificação retornou:

| Job | Ambiente | Estado observado |
|---|---|---|
| `prometheus` | Prometheus | `up` |
| `node` | Ubuntu Server - Hyper-V | `up` |
| `wsl` | Ubuntu 24.04 - WSL2 | `up` |
| `windows` | Windows 11 - Notebook | `up` |

Todos os targets estavam `up`, sem `lastError`.

A consulta `up{monitor_host!=""}` retornou exatamente os três hosts monitorados, todos com valor `1`.

## 7.5. Métricas confirmadas

Linux:

- `node_cpu_seconds_total`
- `node_memory_MemAvailable_bytes`
- `node_memory_MemTotal_bytes`
- `node_filesystem_avail_bytes`
- `node_filesystem_size_bytes`

Windows:

- `windows_cpu_time_seconds_total`
- `windows_memory_physical_free_bytes`
- `windows_memory_physical_total_bytes`
- `windows_logical_disk_free_bytes`
- `windows_logical_disk_size_bytes`
- `windows_os_info`

O Windows Exporter apresentou oito processadores lógicos, com séries por `core` e `mode`. Volumes observados: `C:`, `HarddiskVolume1` e `HarddiskVolume4`. Para a primeira visão geral, `C:` foi escolhido como volume principal.

No Ubuntu Server foram observados os pontos de montagem `/`, `/boot`, `/boot/efi` e `/data`. No WSL2 há sistemas de arquivos virtuais e montagens especiais. O dashboard inicial deve filtrar explicitamente sistemas de arquivos relevantes, evitando contar `tmpfs`, `overlay`, `9p`, `rootfs` e montagens de kernel como discos físicos comuns.

## 7.6. Consultas PromQL testadas

### Disponibilidade

```promql
up{monitor_host!=""}
```

### CPU em percentual

```promql
100 * (1 - avg by (monitor_host, instance) (rate(node_cpu_seconds_total{monitor_host!="",mode="idle"}[5m])))
or
100 * (1 - avg by (monitor_host, instance) (rate(windows_cpu_time_seconds_total{monitor_host!="",mode="idle"}[5m])))
```

### Memória utilizada em percentual

```promql
100 * (1 - node_memory_MemAvailable_bytes{monitor_host!=""} / node_memory_MemTotal_bytes{monitor_host!=""})
or
100 * (1 - windows_memory_physical_free_bytes{monitor_host!=""} / windows_memory_physical_total_bytes{monitor_host!=""})
```

### Disco utilizado: raiz Linux e C: do Windows

```promql
100 * (1 - node_filesystem_avail_bytes{monitor_host!="",mountpoint="/",fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes{monitor_host!="",mountpoint="/",fstype!~"tmpfs|overlay"})
or
100 * (1 - windows_logical_disk_free_bytes{monitor_host!="",volume="C:"} / windows_logical_disk_size_bytes{monitor_host!="",volume="C:"})
```

As três consultas foram executadas e retornaram dados para os três ambientes.

## 7.7. Amostra de valores observados

Valores de uma consulta pontual, não metas nem baseline permanente:

| Ambiente | CPU | RAM utilizada | Disco selecionado |
|---|---:|---:|---:|
| Ubuntu Server - Hyper-V | 0,37% | 11,41% | 29,16% (`/`) |
| Ubuntu 24.04 - WSL2 | 3,42% | 22,10% | 5,65% (`/`) |
| Windows 11 - Notebook | 3,65% | 86,19% | 46,78% (`C:`) |

A memória do Windows apareceu em 86,19% nessa amostra. É uma observação pontual; avaliar tendência antes de definir alertas.

# 8. Grafana: configuração atual e trabalho em andamento

## 8.1. Datasource

Datasource provisionado:

- Nome: `Prometheus`.
- Tipo: `prometheus`.
- URL: `http://127.0.0.1:9090`.
- Marcado como padrão.
- UID da instalação atual: `PBFA97CFB590B2093`.

O template `roles/monitoring_stack/templates/prometheus-datasource.yml.j2` foi atualizado para:

```yaml
apiVersion: 1

datasources:
  - name: Prometheus
    uid: "{{ grafana_prometheus_datasource_uid }}"
    type: prometheus
    access: proxy
    url: http://127.0.0.1:9090
    isDefault: true
    editable: false
```

A renderização foi validada e apresentou o UID `PBFA97CFB590B2093`.

## 8.2. Dashboards conhecidos

- **Node Exporter Full, ID 1860:** importado manualmente e utilizado para os ambientes Ubuntu. Ainda não está provisionado pelo Ansible.
- Um dashboard Windows foi sugerido anteriormente, mas não há confirmação de que tenha sido importado ou validado. Não tratá-lo como instalado.
- **Dashboard central Infraestrutura:** ainda não existe o JSON. O provider e o diretório foram configurados, mas a pasta ainda precisa receber o dashboard.

## 8.3. Provider de dashboards aplicado

Arquivo de template:

`roles/monitoring_stack/templates/grafana-dashboards-provider.yml.j2`

Conteúdo:

```yaml
apiVersion: 1

providers:
  - name: infraestrutura
    orgId: 1
    folder: Infraestrutura
    type: file
    disableDeletion: true
    updateIntervalSeconds: 30
    allowUiUpdates: false
    options:
      path: /var/lib/grafana/dashboards/infraestrutura
```

As tasks foram adicionadas a `roles/monitoring_stack/tasks/main.yml` para:

- Criar `/var/lib/grafana/dashboards/infraestrutura`, proprietário/grupo `grafana`, modo `0750`.
- Instalar o template em `/etc/grafana/provisioning/dashboards/infraestrutura.yml`, proprietário `root`, grupo `grafana`, modo `0640`, notificando o handler `Reiniciar Grafana`.

**Estado:** [APLICADO]. O playbook foi executado após essas alterações, as tasks do diretório e provider retornaram `changed`, e o handler `Reiniciar Grafana` executou com sucesso. Os serviços permaneceram `active`. Ainda falta confirmar pela API/UI do Grafana que a pasta/provider está carregado e provisionar um JSON de dashboard.

O arquivo padrão `/etc/grafana/provisioning/dashboards/sample.yaml` foi consultado e está comentado, sem provider ativo.

## 8.4. Próxima sequência do Grafana

1. Confirmar que `/etc/grafana/provisioning/dashboards/infraestrutura.yml` existe e que o Grafana não apresenta erro de provisionamento nos logs.
2. Criar JSON do dashboard central em `/var/lib/grafana/dashboards/infraestrutura/`, com UID do datasource correto.
3. Versionar o JSON no repositório e provisioná-lo pelo Ansible.
4. Confirmar que Grafana importou o dashboard na pasta `Infraestrutura`.
5. Validar todos os painéis com métricas reais.
6. Provisionar regras de alerta separadamente, após validar consultas, condições, duração e labels.

Painéis recomendados:

- Estado geral dos três ambientes.
- CPU por host.
- Memória utilizada por host.
- Uso de disco por host e volume.
- Rede por host, depois de confirmar métricas e unidades.
- Lista de alertas ativos.
- Histórico de incidentes ou transições de estado.
- Links para dashboards detalhados por tecnologia.

# 9. Alertas: proposta inicial, ainda não implementada

Os limites abaixo são sugestões iniciais. Não são regras implantadas e devem ser validados com observações reais.

| Regra | Condição inicial sugerida | Duração | Severidade |
|---|---|---:|---|
| Host/exporter indisponível | `up == 0` | 2 min | Critical |
| CPU elevada | acima de 90% | 10 min | Warning |
| RAM elevada | acima de 90% | 10 min | Warning |
| Disco ocupado | acima de 85% | 5 min | Warning |
| Disco crítico | acima de 95% | 5 min | Critical |

Recomendações:

- Aplicar os mesmos limites com cautela, pois Windows, WSL2 e VM têm perfis diferentes.
- Criar alertas de disco por filesystem/volume, não apenas por computador.
- Tratar ausência de métricas como `Unknown` ou `No data` de forma explícita.
- Definir agrupamento, deduplicação, janelas de silêncio e política de recuperação.
- Evitar notificação para cada avaliação; notificar mudança de estado e recuperação.
- Diferenciar severidade `warning` de `critical`.
- Testar cada alerta provocando condição controlada ou usando regras temporárias de teste.

Grafana Alerting pode provisionar regras, contact points e políticas por arquivos. Ao implementar, validar o formato de provisionamento para a versão instalada do Grafana 13.3.2 e fazer teste de ponta a ponta.

Nenhum contact point ou canal de notificação foi configurado até o último registro.

---

# 10. Aplicativo Infrastructure Notifier: requisitos e desenho

## 10.1. Requisitos funcionais

- Executar no Windows 11, na bandeja do sistema.
- Inicialização automática configurável.
- Mostrar ícone de estado geral.
- Menu com cada host, banco, dispositivo e serviço monitorado.
- Mostrar estado, última coleta, severidade e descrição resumida do evento.
- Mostrar alertas ativos e recuperação.
- Notificações nativas do Windows, com deduplicação e controle de frequência.
- Abrir dashboard central no navegador.
- Permitir pausar notificações e acessar configurações.
- Não exigir que o usuário mantenha o Grafana aberto.
- Continuar leve em CPU e memória.
- Não armazenar senhas em texto simples.

## 10.2. Requisitos não funcionais

- Código independente, com testes e documentação.
- Tratamento de timeout, indisponibilidade de Prometheus/Grafana, dados antigos e respostas inválidas.
- Logs locais com rotação e sem segredos.
- Recuperação automática de conexão.
- Atualização de estado sem piscar o ícone ou gerar notificações repetidas.
- Configuração por arquivo seguro ou interface, com defaults seguros.

## 10.3. Estratégia de integração a decidir

Opções a avaliar antes de codificar:

1. **Polling de API:** o aplicativo consulta periodicamente Prometheus/Grafana. Simples para a primeira versão, mas requer autenticação apropriada para APIs protegidas e tratamento de indisponibilidade.
2. **Webhook:** Grafana envia eventos para um pequeno endpoint no Windows. Exige serviço receptor, porta/firewall e validação de assinatura/autenticação; não abrir essa porta indiscriminadamente.
3. **Modelo híbrido:** polling para estado/saúde e webhook para eventos. Pode ser mais completo, mas aumenta complexidade.

Não assumir que `127.0.0.1` do WSL2 é automaticamente acessível da aplicação Windows em todas as configurações. Testar explicitamente no PowerShell o acesso Windows → WSL2 às APIs do Prometheus e Grafana. Se o WSL2 estiver desligado ou o Prometheus não responder, o Notifier deve exibir estado `Unknown`/monitoramento indisponível, não marcar falsamente todos os hosts como `Down`.

## 10.4. Tecnologia de implementação

**Proposta:** C#/.NET com tecnologia Windows adequada a um aplicativo de bandeja (por exemplo, WinForms `NotifyIcon` ou outra interface desktop apropriada). A versão do .NET, modelo de distribuição, assinatura e instalador ainda precisam ser escolhidos e validados quando a implementação começar.

Não iniciar o aplicativo antes de concluir o dashboard e definir o contrato de dados/alertas. O aplicativo deve consumir um contrato estável e documentado.

---

# 11. Segurança e privacidade

## 11.1. Rede e exporters

- Prometheus e Grafana estão configurados para escutar em loopback no WSL2 (`127.0.0.1`).
- Windows Exporter escuta na porta 9182; a regra criada limita a origem ao IP atual do WSL2.
- Node Exporter da VM é alcançado por encaminhamento no Windows; manter firewall limitado à origem necessária.
- A regra de firewall dependente do IP do WSL2 precisa de atualização se o IP mudar.
- Não expor portas 9100, 9182, 9090 ou 3000 à internet.
- Para futuras redes, preferir VPN/rede administrativa e regras por origem; considerar TLS/autenticação conforme o cenário.

## 11.2. Credenciais

- A chave SSH privada `~/.ssh/id_ed25519` é local e nunca deve ser commitada.
- Nunca gravar senha de `become`, senha Grafana, credencial de banco, token API ou community string SNMPv3 em texto claro.
- Utilizar Ansible Vault para segredos de automação.
- Para o Notifier, usar Windows Credential Manager, DPAPI ou mecanismo equivalente, nunca incluir token no repositório.
- Criar arquivos `.example` sem valores reais.

## 11.3. Dados a excluir do Git

No mínimo, avaliar e ignorar:

```gitignore
# Ansible local / secrets
inventory/hosts.ini
inventory/hosts.local.ini
**/*vault*.yml
.vault-pass
*.pem
*.key
id_rsa
id_ed25519

# Local environment
.env
.env.*
!.env.example
*.local.yml
*.local.yaml

# Runtime data / databases / logs
*.db
*.sqlite
*.sqlite3
prometheus-data/
/var/lib/prometheus/
logs/
*.log

# Installers and build output
*.msi
*.exe
bin/
obj/
dist/
artifacts/

# IDE / OS
.vscode/
.idea/
.DS_Store
Thumbs.db
```

Revisar o `.gitignore` antes do primeiro commit. Não usar o exemplo acima sem adaptá-lo ao layout final do repositório. Verificar também histórico Git antes de tornar o repositório público.

---

# 12. Reconstrução do laboratório do zero

Esta seção registra a sequência conhecida. Ela é um runbook de reconstrução, mas a instalação inicial do Hyper-V/WSL, criação da VM, endereçamento de rede e bootstrap de SSH ainda precisam ser validados em uma reconstrução integral, passo a passo.

## Fase 0 — Preparação

1. Confirmar virtualização habilitada no firmware e no Windows.
2. Habilitar/validar Hyper-V e WSL2 no Windows 11.
3. Instalar Ubuntu 24.04 LTS no WSL2.
4. Configurar o WSL para iniciar `systemd` e confirmar `systemctl` funcional.
5. Criar a VM Ubuntu Server 24.04 no Hyper-V, com rede interna e IP reservado/documentado localmente.
6. Atualizar os dois Ubuntu e instalar SSH Server na VM.
7. Criar usuário administrativo específico para Ansible e configurar chave SSH.
8. Não reutilizar endereços deste documento; descobrir os atuais.

## Fase 1 — Rede Hyper-V / Windows

No PowerShell como Administrador, configurar o encaminhamento SSH e Node Exporter usando os valores reais da VM:

```powershell
Set-Service iphlpsvc -StartupType Automatic
Start-Service iphlpsvc

# Substituir <VM_IP> pelo endereço atual da VM.
netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=2222 connectaddress=<VM_IP> connectport=22
netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=9100 connectaddress=<VM_IP> connectport=9100

netsh interface portproxy show all
```

Criar regras de firewall adequadas, limitando TCP 2222 e 9100 à origem necessária. Confirmar conectividade com `Test-NetConnection` e HTTP `/metrics`. Não criar regras abertas a qualquer origem sem necessidade.

## Fase 2 — Preparar Ansible no WSL2

1. Instalar Ansible, Python e Git.
2. Clonar/copiar o repositório.
3. Criar chave SSH para o usuário Ansible e instalar chave pública na VM.
4. Criar `inventory/hosts.ini` local a partir do exemplo.
5. Confirmar conectividade:

```bash
ansible -i inventory/hosts.ini linux_lab -m ping
```

6. Conferir `ansible.cfg`, `roles_path`, usuário, porta e caminho da chave.

## Fase 3 — Instalar Node Exporter

Na VM Ubuntu, executar:

```bash
ansible-playbook playbooks/monitoramento.yml --ask-become-pass
```

No WSL2, executar:

```bash
ansible-playbook playbooks/monitoramento_wsl.yml --ask-become-pass
```

Validar serviço e endpoint em cada ambiente. Para a VM, o endpoint deve ser acessível pelo endereço encaminhado no Windows.

## Fase 4 — Instalar Windows Exporter

No PowerShell 7 como Administrador, o laboratório utilizou Windows Exporter 0.32.1 MSI oficial:

```powershell
$Url = "https://github.com/prometheus-community/windows_exporter/releases/download/v0.32.1/windows_exporter-0.32.1-amd64.msi"
$Installer = "$env:TEMP\windows_exporter-0.32.1-amd64.msi"

Invoke-WebRequest -Uri $Url -OutFile $Installer
Start-Process msiexec.exe -ArgumentList "/i `"$Installer`" /passive" -Wait
```

Validar:

```powershell
Get-Service windows_exporter
Get-NetTCPConnection -LocalPort 9182 -State Listen
Invoke-WebRequest http://127.0.0.1:9182/metrics -TimeoutSec 5 | Select-Object -ExpandProperty StatusCode
```

Descobrir o IP atual do WSL2 (`hostname -I`) e criar regra de firewall TCP 9182 com `-RemoteAddress` limitado ao IP real do WSL2. Depois testar `/metrics` a partir do WSL2 usando o gateway Windows atual.

## Fase 5 — Instalar Prometheus e Grafana

No WSL2:

```bash
ansible-playbook playbooks/monitoramento_local.yml --ask-become-pass
```

O playbook instala Prometheus, valida a configuração, instala Grafana OSS pelo repositório APT oficial, configura datasource e serviços.

Confirmar:

```bash
systemctl status prometheus --no-pager
systemctl status grafana-server --no-pager
curl -fsS http://127.0.0.1:9090/-/healthy
curl -fsS http://127.0.0.1:3000/api/health
```

## Fase 6 — Configurar jobs e labels

1. Criar `inventory/group_vars/local.yml` a partir do exemplo público que deverá ser fornecido no repositório.
2. Definir `grafana_prometheus_datasource_uid` e a lista `prometheus_additional_scrape_configs` com targets e labels locais.
3. Manter os jobs `prometheus`, `node`, `wsl` e `windows` apenas como configuração deste laboratório; a Role pública aceita lista dinâmica de jobs.
4. Não publicar `local.yml`, pois contém IPs privados e identificadores específicos da instalação.

Validar primeiro a renderização em arquivo temporário e depois aplicar:

```bash
ansible localhost -m ansible.builtin.template \
  -e "prometheus_scrape_interval=30s" \
  -a "src=roles/monitoring_stack/templates/prometheus.yml.j2 dest=/tmp/prometheus-validation.yml"
/usr/local/bin/promtool check config /tmp/prometheus-validation.yml
ansible-playbook playbooks/monitoramento_local.yml --ask-become-pass
```

Aguardar pelo menos um intervalo de coleta e consultar:

```bash
curl -sG 'http://127.0.0.1:9090/api/v1/query' \
  --data-urlencode 'query=up{monitor_host!=""}'
```

O resultado esperado neste laboratório são três ambientes com valor `1`.

## Fase 7 — Grafana e dashboards

1. Entrar em `http://localhost:3000`.
2. Trocar senha inicial se ainda estiver usando credencial padrão.
3. Confirmar datasource Prometheus.
4. Importar dashboard Node Exporter Full (ID 1860), ou utilizar JSON versionado validado.
5. Não considerar o dashboard central pronto até provisionar o JSON, validar painéis e confirmar valores nos três hosts.

## Fase 8 — Alertas e Notifier

1. Definir limites e severidades.
2. Criar regras de alerta no Grafana e provisioná-las com Ansible.
3. Testar estados `firing` e `resolved`.
4. Escolher contact point interno/externo.
5. Definir contrato/API que será consumido pelo aplicativo Windows.
6. Implementar e testar Notifier, inclusive quando o WSL2/Prometheus estiver indisponível.

---

# 13. Estado consolidado do projeto

## 13.1. Implementado e validado

- [x] Ubuntu Server 24.04 instalado em VM Hyper-V.
- [x] Ubuntu 24.04 WSL2 funcional.
- [x] Ansible operacional no WSL2.
- [x] Inventário universalizado para grupo `linux_lab` e host `lab-ubuntu-srv01`.
- [x] Conexão SSH Ansible validada após a migração de nomes.
- [x] Todos os 16 playbooks passaram em `--syntax-check`.
- [x] Inventário reconhecido por `ansible-inventory --graph`.
- [x] SSH/portproxy para administração da VM.
- [x] Node Exporter instalado na VM Ubuntu.
- [x] Node Exporter instalado no WSL2.
- [x] Windows Exporter 0.32.1 instalado no Windows 11.
- [x] Firewall Windows configurado para permitir Windows Exporter apenas a partir do IP WSL2 observado.
- [x] Prometheus 3.16.0 instalado no WSL2.
- [x] Grafana OSS 13.3.2 instalado no WSL2.
- [x] Datasource Prometheus provisionado com UID explícito.
- [x] Scrape jobs dinâmicos configurados a partir de variável local.
- [x] Renderização da configuração dinâmica testada e validada com `promtool`.
- [x] Scrape jobs dos três ambientes em estado `UP` após a refatoração.
- [x] Labels `monitor_host` aplicados aos três ambientes.
- [x] Queries de CPU, memória e disco testadas para os três ambientes.
- [x] Dashboard Node Exporter Full importado manualmente.
- [x] Reinicialização completa do Ubuntu Server e do Windows 11 executada; WSL2 reiniciado/validado depois.
- [x] Após a reinicialização completa, serviços Prometheus, Grafana e Node Exporter no WSL2 estavam `active`; os quatro targets (`prometheus`, `node`, `wsl`, `windows`) estavam `up`.

## 13.2. Aplicado, mas com validação funcional pendente

- [x] Provider de dashboards `Infraestrutura` instalado por Ansible em `/etc/grafana/provisioning/dashboards/infraestrutura.yml`.
- [x] Diretório `/var/lib/grafana/dashboards/infraestrutura` criado por Ansible.
- [ ] Confirmar pela API/UI do Grafana que o provider/pasta foi carregado sem erro.
- [ ] Adicionar o JSON do dashboard central e validar os painéis.

## 13.3. Criado e pendente de padronização/publicação

- [x] `.gitignore` criado para proteger inventário real, configuração local e credenciais/chaves.
- [x] `inventory/hosts.ini.example` criado com IP reservado de documentação.
- [x] `inventory/group_vars/local.yml` confirmado como ignorado pelo Git.
- [x] Grupo/host e quatro playbooks específicos foram renomeados/generalizados.
- [x] Referências antigas aos nomes específicos procurados foram removidas dos arquivos verificados.
- [ ] Criar `inventory/group_vars/local.yml.example` sem endereços reais.
- [ ] Revisar os arquivos que a busca de termos sensíveis sinalizou; busca textual não substitui revisão manual.
- [ ] Revisar `.gitignore` e inventário antes do primeiro `git add`.
- [ ] Atualizar este `AGENTS.md` no diretório de trabalho com esta versão 0.1.2.

## 13.4. Pendente de implementação

- [ ] Dashboard central `Infraestrutura` provisionado pelo Ansible.
- [ ] Dashboard individual Windows validado e versionado.
- [ ] Regras de alerta para disponibilidade, CPU, memória e disco.
- [ ] Contact point e política de notificações.
- [ ] Teste de alerta `firing` e `resolved`.
- [ ] Aplicativo Windows de bandeja `Infrastructure Notifier`.
- [ ] Detecção de indisponibilidade do próprio Prometheus/Grafana pelo Notifier.
- [ ] Integrações para bancos de dados.
- [ ] Integração SNMP para switches, roteadores e outros dispositivos IP.
- [ ] Integração Blackbox para ping, DNS, HTTP e portas TCP.
- [ ] Inventário dinâmico e cadastro de recursos.
- [ ] Coleta centralizada de logs (avaliar Grafana Alloy + Loki).
- [ ] Teste completo de reconstrução do zero.
- [ ] Primeiro commit local após auditoria.
- [ ] Organização final do repositório e publicação pública no GitHub.

# 14. Plano de desenvolvimento e publicação no GitHub

## 14.1. Estrutura pública proposta

A estrutura exata deverá ser definida antes da reorganização. Proposta:

```text
infrastructure-monitor/
├── AGENTS.md
├── README.md
├── LICENSE
├── .gitignore
├── ansible/
│   ├── ansible.cfg
│   ├── inventory/
│   │   ├── hosts.ini.example
│   │   └── group_vars/
│   │       ├── linux_lab.yml
│   │       └── local.yml.example
│   ├── playbooks/
│   └── roles/
├── windows-notifier/
│   ├── src/
│   ├── tests/
│   └── README.md
├── dashboards/
│   ├── infrastructure-overview.json
│   ├── linux-detail.json
│   └── windows-detail.json
├── provisioning/
│   ├── dashboards/
│   └── alerting/
├── docs/
│   ├── architecture.md
│   ├── setup-from-zero.md
│   ├── operations-runbook.md
│   ├── security.md
│   └── integrations.md
└── .github/
    └── workflows/
```

Não reorganizar o diretório atual antes de criar backup/commit local e validar os caminhos dos playbooks.

## 14.2. Etapas para publicação

1. Finalizar dashboard e provisionamento Ansible.
2. Finalizar regras de alerta e testes.
3. Desenvolver MVP do Notifier e documentar o contrato de integração.
4. Criar `README.md` com arquitetura, pré-requisitos, instalação, screenshots e limitações.
5. Criar `LICENSE` após decidir a licença e confirmar que todas as dependências permitem o uso pretendido.
6. Criar inventários `.example` e remover valores privados.
7. Criar `.gitignore` e varrer arquivos e histórico em busca de segredos.
8. Validar uma instalação limpa seguindo o guia `setup-from-zero.md`.
9. Adicionar verificações automatizadas: YAML lint, Ansible lint, validação de configuração Prometheus, testes C# e build.
10. Publicar repositório, tags e releases. Só publicar binários depois de definir processo de build, integridade e assinatura.

## 14.3. Nome e propriedade intelectual

`Infrastructure Notifier` é um nome de trabalho. Escolher nome definitivo antes de publicar.

O projeto pode se inspirar na experiência de usuário de um notifier de infraestrutura, mas precisa ter:

- Código escrito independentemente.
- Identidade visual, ícones e textos próprios.
- Documentação e screenshots próprios.
- Declaração clara de que não é produto oficial nem afiliado a MySQL/Oracle.
- Nenhuma cópia de binários, código, imagens, marca ou recursos proprietários de MySQL Notifier.

A licença de código aberto ainda não foi escolhida. Não inserir uma licença presumida sem decisão do mantenedor.

---

# 15. Próximas ações imediatas

Executar em ordem, sem pular validações:

1. [ ] Criar `inventory/group_vars/local.yml.example` usando nomes e endereços fictícios, documentando como copiar para `local.yml`.
2. [ ] Revisar individualmente os arquivos sinalizados pela auditoria de palavras como `password`, `token`, `secret`, endereços privados e chaves; não confiar apenas em grep.
3. [ ] Verificar `.gitignore` com `git check-ignore -v` para `inventory/hosts.ini` e `inventory/group_vars/local.yml`.
4. [ ] Confirmar via API/UI e logs que o provider `Infraestrutura` foi carregado pelo Grafana.
5. [ ] Criar JSON do dashboard central com o UID parametrizado e queries já testadas.
6. [ ] Validar painéis no Grafana com dados reais.
7. [ ] Provisionar regras de alerta e testar estados `firing` e `resolved`.
8. [ ] Definir o contrato de integração e iniciar o MVP do Notifier Windows.
9. [ ] Atualizar `README.md`, documentação de reconstrução e instruções de desenvolvimento.
10. [ ] Executar auditoria final de conteúdo e `git status`; realizar o primeiro commit local somente depois da revisão.
11. [ ] Validar uma reconstrução limpa antes de criar o repositório público e fazer push.

---

# 16. Referências técnicas oficiais

Consultar a documentação atual antes de implementar ou atualizar componentes:

- Prometheus — Exporters e integrações: https://prometheus.io/docs/instrumenting/exporters/
- Prometheus — Configuração: https://prometheus.io/docs/prometheus/latest/configuration/configuration/
- Prometheus — Consultas e PromQL: https://prometheus.io/docs/prometheus/latest/querying/basics/
- Prometheus Node Exporter: https://github.com/prometheus/node_exporter
- Windows Exporter: https://github.com/prometheus-community/windows_exporter
- Grafana — Provisionamento: https://grafana.com/docs/grafana/latest/administration/provisioning/
- Grafana — Provisionamento de alertas por arquivos: https://grafana.com/docs/grafana/latest/alerting/set-up/provision-alerting-resources/file-provisioning/
- Grafana Alloy: https://grafana.com/docs/alloy/latest/
- Grafana Loki: https://grafana.com/docs/loki/latest/
- Ansible Documentation: https://docs.ansible.com/

As versões documentadas neste arquivo são as observadas no laboratório em 28/11/2026. Links e versões devem ser revalidados quando o projeto for reconstruído ou preparado para release.

---

# 17. Histórico de revisão deste documento

| Versão | Data | Alterações |
|---|---|---|
| 0.1.0 | 28/11/2026 | Registro inicial do laboratório validado, arquitetura atual/alvo, configuração Ansible/Prometheus/Grafana, estado do provider, métricas testadas, plano do Notifier e roteiro de publicação. |
| 0.1.1 | 28/11/2026 | Padronização da nomenclatura documental para uso universal; remoção de referências a produtos específicos nos exemplos de aplicações; nomes genéricos para grupo, host e variáveis de inventário. |
| 0.1.2 | 28/11/2026 | Registro da refatoração efetiva do inventário para `linux_lab`/`lab-ubuntu-srv01`, generalização de playbooks, criação de `hosts.ini.example`, isolamento dos targets e do UID em `inventory/group_vars/local.yml` ignorado pelo Git, template Prometheus dinâmico, UID parametrizado do datasource, provider de dashboards aplicado e validação pós-reinicialização dos serviços/targets. |
