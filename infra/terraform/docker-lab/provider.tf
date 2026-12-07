variable "docker_host" {
  description = "Docker Engine endpoint used by the Terraform provider."
  type        = string
  default     = "unix:///var/run/docker.sock"
}

provider "docker" {
  host = var.docker_host
}
