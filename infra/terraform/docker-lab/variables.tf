variable "mongo_image" {
  description = "Pinned MongoDB image tag for the lab."
  type        = string
  default     = "mongo:8.0.38-noble"

  validation {
    condition     = can(regex("^mongo:[0-9]+\\.[0-9]+\\.[0-9]+-noble$", var.mongo_image))
    error_message = "Use an explicit MongoDB patch version with the noble suffix. Do not use latest or a floating tag."
  }
}

variable "mongo_container_name" {
  description = "Docker container name for the MongoDB lab service."
  type        = string
  default     = "it-notifier-mongodb-lab"
}

variable "mongo_network_name" {
  description = "Dedicated internal Docker network for MongoDB lab clients."
  type        = string
  default     = "it-notifier-mongodb-lab"
}

variable "mongo_volume_name" {
  description = "Named Docker volume used for MongoDB database files."
  type        = string
  default     = "it-notifier-mongodb-data"
}

variable "mongo_root_username_file" {
  description = "Local file containing the MongoDB bootstrap administrator username."
  type        = string
  sensitive   = true
}

variable "mongo_root_password_file" {
  description = "Local file containing the MongoDB bootstrap administrator password."
  type        = string
  sensitive   = true
}

variable "mongo_memory_mb" {
  description = "Maximum MongoDB container memory in megabytes."
  type        = number
  default     = 1024

  validation {
    condition     = var.mongo_memory_mb >= 512 && var.mongo_memory_mb <= 2048
    error_message = "MongoDB memory must be between 512 MB and 2048 MB for this lab."
  }
}

variable "mongo_cpus" {
  description = "Maximum number of CPU cores available to MongoDB."
  type        = string
  default     = "1.0"
}
