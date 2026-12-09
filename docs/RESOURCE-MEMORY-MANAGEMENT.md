# Host and virtualised environment memory management

**Status:** [VALIDATED] guidance; example values reflect one lab configuration.  
**Language:** British English.  
**Scope:** Reusable guidance for Windows hosts, WSL 2, Docker Desktop and Hyper-V.

This standard is workload-agnostic. It does not prescribe fixed allocations for every machine or project. Select values from physical capacity, concurrent workloads, measured demand and the recovery margin required by the host.

## 1. Principles

1. Treat physical RAM, configured limits, guest-visible RAM, hypervisor-assigned RAM, process usage, cache and swap/pagefile usage as different measurements.
2. Size the host first. Reserve enough memory for Windows, background services, management tools and short-lived peaks.
3. A configured maximum is not the same as current physical memory consumption.
4. WSL 2 distributions and Docker Desktop using the WSL 2 backend share a utility VM. Do not count their memory as independent pools.
5. Container limits apply inside the Docker backend's available capacity. They do not create additional host memory.
6. Use conservative minimums for stateful or memory-sensitive workloads. Validate cache, concurrency and peak demand before reducing guest memory.
7. Keep swap and the Windows pagefile as safety mechanisms. They do not replace sufficient RAM.
8. Measure before and after each change. Record workload, idle period, timestamp and host/guest metrics.
9. Make changes reversible. Back up configuration files and record previous VM settings.
10. Do not apply example values blindly to production or machines with different physical capacity.

## 2. Memory concepts

| Measurement | Meaning | Limitation |
|---|---|---|
| Physical RAM | Usable memory available to the host | Some memory is reserved by hardware/firmware. |
| Configured limit | Policy or ceiling for an environment | Does not show current consumption. |
| Startup RAM | Memory assigned when a VM starts | Hyper-V can adjust assignment when Dynamic Memory is enabled. |
| Memory assigned | RAM currently assigned by the hypervisor | Not equivalent to guest process usage or Windows free RAM. |
| Guest-visible RAM | RAM currently visible to the guest OS | Ballooning can change this value. |
| Working Set | Process pages resident in physical memory | Not equivalent to private bytes or total committed memory. |
| Linux available | Linux estimate of memory available to new workloads | Interpret with cache, swap and pressure; do not rely on free alone. |
| Container memory | Memory charged to a container/cgroup | A subset of the Docker backend's memory. |
| Swap/pagefile | Backing store for pages under memory pressure | Heavy use can cause latency; allocated size is not RAM usage. |

Never add Docker container usage to WSL 2 VM usage when Docker Desktop uses the WSL 2 backend. Container figures are included in that backend's memory use.

## 3. Windows host

Keep the Windows pagefile system-managed unless measured evidence justifies another policy. Monitor available physical memory, committed bytes, commit limit and pagefile use. Include Hyper-V worker processes and the WSL utility VM in host-level observation. Do not treat one process Working Set as the complete guest allocation. Keep a practical host reserve for applications used while VMs and containers are running.

Read-only PowerShell checks:

~~~powershell
Get-CimInstance Win32_OperatingSystem |
    Select-Object @{Name="TotalRAM_GB";Expression={[math]::Round($_.TotalVisibleMemorySize / 1MB, 2)}}, @{Name="FreeRAM_GB";Expression={[math]::Round($_.FreePhysicalMemory / 1MB, 2)}}

Get-CimInstance Win32_PageFileUsage |
    Select-Object Name, AllocatedBaseSize, CurrentUsage, PeakUsage

Get-Counter '\Memory\Committed Bytes', '\Memory\Commit Limit', '\Memory\Available MBytes'
~~~

Pagefile usage values are in MB. Committed memory and commit limit counters are in bytes. Available memory is in MB. Do not disable or reduce the pagefile based only on a quiet-period snapshot.

## 4. WSL 2

WSL 2 runs distributions inside a shared utility virtual machine. Global settings are stored in the Windows user's .wslconfig file under the profile directory.

- **memory:** maximum memory for the WSL 2 utility VM.
- **processors:** maximum logical processors exposed to the utility VM.
- **swap:** WSL swap-file size.
- **autoMemoryReclaim:** controls reclaiming cached memory. It does not replace the memory ceiling.
- **localhostForwarding:** networking behaviour, unrelated to memory sizing.

Example only:

~~~ini
[wsl2]
memory=3GB
processors=4
swap=4GB
localhostForwarding=true

[experimental]
autoMemoryReclaim=gradual
~~~

The autoMemoryReclaim setting is experimental. Availability and behaviour depend on the installed WSL version. Check current Microsoft documentation and the output of wsl --version before relying on it.

After changing .wslconfig, apply the configuration:

~~~powershell
wsl --shutdown
wsl --list --verbose
~~~

Docker Desktop may restart its WSL distributions. Quit Docker Desktop before testing a complete WSL shutdown if the goal is to confirm that the utility VM has stopped.

Read-only validation inside a WSL distribution:

~~~bash
free -h
grep -E 'MemTotal|MemFree|MemAvailable|Cached|SwapTotal|SwapFree' /proc/meminfo
cat /proc/pressure/memory
~~~

Compare guest values with Windows available memory under similar workload and idle conditions.

## 5. Docker Desktop and containers

Docker Desktop using the WSL 2 backend shares the WSL 2 utility VM. The global WSL memory ceiling therefore constrains the pool available to Docker and WSL distributions.

- Do not configure a second, conflicting global memory ceiling for the same WSL 2 backend.
- Set per-container memory limits according to each container's role and measured peak demand.
- Use CPU and memory limits in deployment definitions where supported by the selected Compose/runtime version.
- A container limit is an upper bound, not a reservation and not extra host RAM.
- Leave backend capacity for the Docker daemon, image/build operations, filesystem cache and all running containers.
- Validate OOM kills, restart loops and application health after applying limits.
- Docker Desktop resource controls differ by backend and release. Verify the installed version instead of assuming controls for the Hyper-V backend also apply to WSL 2.

Illustrative Compose limit only:

~~~yaml
services:
  example:
    image: example/image:stable
    mem_limit: 512m
~~~

Do not copy this limit without checking the application's working set, startup peak, cache needs and concurrency.

Read-only validation:

~~~bash
docker info
docker stats --no-stream
docker ps --format 'table {{.Names}}\t{{.Status}}'
~~~

Container statistics help attribute memory use. Do not add them to the WSL 2 total when they run inside the same WSL 2 backend.

## 6. Hyper-V

With fixed memory, the VM receives its configured startup memory. The host should not expect unused guest memory to be returned automatically merely because Linux reports free memory.

Dynamic Memory allows Hyper-V to adjust RAM assigned to a supported running VM within configured boundaries:

| Setting | Meaning |
|---|---|
| Startup RAM | RAM assigned when the VM starts |
| Minimum RAM | Lowest RAM assignment allowed after startup |
| Maximum RAM | Highest RAM assignment allowed |
| Memory buffer | Additional memory target above measured demand, subject to host capacity |
| Dynamic Memory | Enables dynamic assignment |

Linux guests require the relevant Hyper-V integration support. Check that the hv_balloon driver is available and loaded. A loaded driver is a prerequisite indicator, not proof that the host has reclaimed physical memory.

Do not select an arbitrarily low minimum. Consider the guest OS, kernel, applications, database cache, concurrent sessions and peak workload. Some workloads can perform poorly or fail when memory is reclaimed too aggressively.

### Example profile from the IT-Notifier lab

These values were applied and observed on one Windows 11 host with 16 GB RAM. They are a validated example, not a universal baseline.

| Setting | Observed value |
|---|---:|
| Dynamic Memory | Enabled |
| Startup RAM | 3 GB |
| Minimum RAM | 2 GB |
| Maximum RAM | 3 GB |
| Buffer | 20% |

In the recorded test, VM memory assignment decreased from 3 GB to 2 GB. Ubuntu continued running, hv_balloon remained loaded and MySQL remained active. The guest reported approximately 1.8 GiB visible RAM. This demonstrates successful adjustment in that lab, not a guarantee for other guests or workloads.

### PowerShell configuration example

Run from an elevated PowerShell session. Replace the VM name and values for the target host. The VM must be shut down for this initial configuration change.

~~~powershell
$vmName = "LAB-UBUNTU-SRV01"

Get-VM -Name $vmName |
    Select-Object Name, State

# Continue only after confirming that State is Off.
$memorySettings = @{
    VMName = $vmName
    DynamicMemoryEnabled = $true
    StartupBytes = 3GB
    MinimumBytes = 2GB
    MaximumBytes = 3GB
    Buffer = 20
}
Set-VMMemory @memorySettings

Get-VMMemory -VMName $vmName |
    Format-List DynamicMemoryEnabled, Startup, Minimum, Maximum, Buffer
~~~

Do not run this example unchanged against a different VM. Confirm guest support, integration drivers and a suitable minimum before applying it.

Guest validation:

~~~bash
uname -r
lsmod | grep -E 'hv_balloon|hv_utils' || true
free -h
systemctl is-active <service-name>
~~~

Host validation:

~~~powershell
Get-VMMemory -VMName "LAB-UBUNTU-SRV01" |
    Format-List DynamicMemoryEnabled, Startup, Minimum, Maximum, Buffer

Get-VM -Name "LAB-UBUNTU-SRV01" |
    Select-Object Name, State, MemoryAssigned, MemoryDemand
~~~

Compare MemoryAssigned, MemoryDemand, guest-visible memory, guest MemAvailable, application health and Windows available physical memory. MemoryDemand is a hypervisor estimate, not Linux process usage.

## 7. Sizing workflow

1. **Inventory the host:** record usable physical RAM, CPU, storage, Windows version, WSL version, Hyper-V availability and Docker backend.
2. **List concurrent workloads:** include the host, WSL distributions, Docker containers, Hyper-V guests, IDEs, browsers and temporary build/test workloads.
3. **Measure a baseline:** capture host available RAM, commit usage, WSL guest memory, container usage and Hyper-V assignment/demand under representative idle and active conditions.
4. **Reserve host capacity:** choose a reserve that keeps Windows responsive during expected peaks. Do not allocate all physical RAM to guests.
5. **Set environment ceilings:** configure WSL 2 and Hyper-V independently, while accounting for Docker's shared WSL 2 pool.
6. **Set container limits:** allocate within the Docker backend ceiling and avoid overcommitting all available capacity.
7. **Preserve recovery capacity:** retain appropriate swap/pagefile settings and avoid sustained memory pressure.
8. **Apply one change at a time:** back up configuration, record previous values and identify any required restart.
9. **Validate under load:** check service health, OOM events, swap activity, memory pressure, latency and host responsiveness.
10. **Record and review:** document chosen values, rationale, measured results, limitations and rollback procedure.

### Minimum acceptance criteria

- The host remains responsive during representative workloads.
- No unexpected guest or container OOM events occur.
- Stateful services remain healthy during memory adjustment.
- Memory pressure is not sustained.
- Swap/pagefile activity does not indicate persistent RAM exhaustion.
- The host retains a practical available-memory margin.
- Assignment and usage values are interpreted using the correct layer.
- Configuration can be restored to the recorded previous state.

## 8. Troubleshooting

| Symptom | Checks before changing limits |
|---|---|
| Windows has little available RAM | Identify host processes, WSL VM, Hyper-V assignments and other applications. Compare Working Set and committed memory. |
| WSL reports low free memory | Inspect MemAvailable, cache, swap and /proc/pressure/memory. Linux uses otherwise idle RAM for cache. |
| Docker container is OOM-killed | Inspect container limits, events/logs, workload peak and total WSL backend capacity. |
| Hyper-V guest does not release memory | Verify Dynamic Memory, guest integration/balloon driver, VM assignment, guest demand and host pressure. |
| Guest application becomes unstable | Check guest-visible RAM, application cache settings, concurrency, logs and OOM records. Raise the minimum or fixed allocation if evidence supports it. |
| WSL does not stop | Check whether Docker Desktop or another process restarted a WSL distribution. Quit Docker Desktop before testing shutdown. |

Do not use cache dropping as a routine memory optimisation. It is a diagnostic action and can temporarily reduce performance by forcing cached data to be read again.

## 9. References

Use current vendor documentation because supported options and defaults can change:

- [WSL advanced settings configuration](https://learn.microsoft.com/windows/wsl/wsl-config)
- [Basic commands for WSL](https://learn.microsoft.com/windows/wsl/basic-commands)
- [Docker Desktop WSL 2 backend](https://docs.docker.com/desktop/features/wsl/)
- [Docker resource constraints](https://docs.docker.com/engine/containers/resource_constraints/)
- [Docker Compose service reference](https://docs.docker.com/reference/compose-file/services/)
- [Hyper-V Dynamic Memory overview](https://learn.microsoft.com/windows-server/virtualization/hyper-v/dynamic-memory)
- [Set-VMMemory PowerShell reference](https://learn.microsoft.com/powershell/module/hyper-v/set-vmmemory)
- [Supported Ubuntu virtual machines on Hyper-V](https://learn.microsoft.com/windows-server/virtualization/hyper-v/supported-ubuntu-virtual-machines-on-hyper-v)
- [Windows memory performance information](https://learn.microsoft.com/windows-server/administration/performance-tuning/)

---

**Change control:** Review this standard when host physical RAM, virtualisation backend, WSL/Docker/Hyper-V version or workload profile changes. Revalidate example values before reuse.
