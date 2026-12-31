output "mongodb_container_name" {
  description = "Name of the MongoDB lab container."
  value       = docker_container.mongodb.name
}

output "mongodb_image" {
  description = "Pinned MongoDB image used by the lab container."
  value       = var.mongo_image
}

output "mongodb_network_name" {
  description = "Internal Docker network for MongoDB clients."
  value       = docker_network.mongodb.name
}

output "mongodb_volume_name" {
  description = "Named Docker volume containing MongoDB database files."
  value       = docker_volume.mongodb_data.name
}

output "mongodb_config_volume_name" {
  description = "Named Docker volume containing MongoDB configuration files."
  value       = docker_volume.mongodb_config.name
}

output "mongodb_connection_endpoint" {
  description = "Internal endpoint for clients attached to the MongoDB Docker network."
  value       = "${docker_container.mongodb.name}:27017"
}
