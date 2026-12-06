output "hyperv_host_name" {
  description = "Computer name reported by the Hyper-V host."
  value       = data.hyperv_host.lab.computer_name
}

output "hyperv_host_logical_processors" {
  description = "Number of logical processors visible to Hyper-V."
  value       = data.hyperv_host.lab.logical_processor_count
}

output "hyperv_host_memory_capacity_bytes" {
  description = "Physical memory capacity reported by the Hyper-V host, in bytes."
  value       = data.hyperv_host.lab.memory_capacity_bytes
}

output "linux_server_power_state" {
  description = "Current power state of the existing Linux lab virtual machine."
  value       = data.hyperv_vm_state.linux_server.current
}

output "linux_server_ip_addresses" {
  description = "IP addresses reported by Hyper-V integration services for the Linux lab virtual machine."
  value       = data.hyperv_vm_state.linux_server.ip_addresses
}
