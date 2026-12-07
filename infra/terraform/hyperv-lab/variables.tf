variable "hyperv_vm_name" {
  description = "Name of the existing Hyper-V virtual machine to inspect."
  type        = string
  default     = "lab-ubuntu-srv01"

  validation {
    condition     = length(trimspace(var.hyperv_vm_name)) > 0
    error_message = "The Hyper-V virtual machine name must not be empty."
  }
}
