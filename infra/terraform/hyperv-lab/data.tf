data "hyperv_host" "lab" {}

data "hyperv_vm_state" "linux_server" {
  name = var.hyperv_vm_name
}
