locals {
  mongo_root_username_file     = pathexpand(var.mongo_root_username_file)
  mongo_root_password_file     = pathexpand(var.mongo_root_password_file)
  mongo_exporter_password_file = "/var/lib/it-notifier/mongodb-secrets/exporter_password"
}

resource "docker_network" "mongodb" {
  name     = var.mongo_network_name
  driver   = "bridge"
  internal = true
}

resource "docker_network" "mongodb_exporter" {
  name   = "${var.mongo_network_name}-exporter"
  driver = "bridge"
}

resource "docker_volume" "mongodb_data" {
  name = var.mongo_volume_name

  lifecycle {
    prevent_destroy = true
  }
}

resource "docker_volume" "mongodb_config" {
  name = "${var.mongo_volume_name}-config"

  lifecycle {
    prevent_destroy = true
  }
}

resource "docker_image" "mongodb" {
  name         = var.mongo_image
  keep_locally = true
}

resource "docker_image" "mongodb_exporter" {
  name         = "it-notifier/mongodb-exporter:0.55.0"
  keep_locally = true

  triggers = {
    exporter_context_sha256 = sha256(join("", [
      for file in sort(fileset(path.module, "exporter/**")) :
      filesha256("${path.module}/${file}")
    ]))
  }

  build {
    context    = "${path.module}/exporter"
    dockerfile = "Dockerfile"
    tag        = ["it-notifier/mongodb-exporter:0.55.0"]
  }
}

resource "docker_container" "mongodb" {
  name    = var.mongo_container_name
  image   = docker_image.mongodb.image_id
  restart = "unless-stopped"
  user    = "999:2000"

  must_run    = true
  memory      = var.mongo_memory_mb
  memory_swap = var.mongo_memory_mb
  cpus        = var.mongo_cpus

  env = [
    "MONGO_INITDB_ROOT_USERNAME_FILE=/run/secrets/mongo_root_username",
    "MONGO_INITDB_ROOT_PASSWORD_FILE=/run/secrets/mongo_root_password"
  ]

  networks_advanced {
    name = docker_network.mongodb.name
  }

  volumes {
    volume_name    = docker_volume.mongodb_data.name
    container_path = "/data/db"
  }

  volumes {
    volume_name    = docker_volume.mongodb_config.name
    container_path = "/data/configdb"
  }

  volumes {
    host_path      = local.mongo_root_username_file
    container_path = "/run/secrets/mongo_root_username"
    read_only      = true
  }

  volumes {
    host_path      = local.mongo_root_password_file
    container_path = "/run/secrets/mongo_root_password"
    read_only      = true
  }

  healthcheck {
    test         = ["CMD", "mongosh", "--quiet", "--eval", "db.adminCommand('ping').ok"]
    interval     = "10s"
    timeout      = "5s"
    retries      = 12
    start_period = "30s"
  }

  wait         = true
  wait_timeout = 180

  remove_volumes = false

  lifecycle {
    precondition {
      condition     = fileexists(local.mongo_root_username_file)
      error_message = "The MongoDB administrator username file does not exist. Create it locally before applying."
    }

    precondition {
      condition     = fileexists(local.mongo_root_password_file)
      error_message = "The MongoDB administrator password file does not exist. Create it locally before applying."
    }
  }
}

resource "docker_container" "mongodb_exporter" {
  name    = "it-notifier-mongodb-exporter"
  image   = docker_image.mongodb_exporter.image_id
  restart = "unless-stopped"
  user    = "65535:2000"

  must_run = true

  ports {
    internal = 9216
    external = 9216
    ip       = "127.0.0.1"
    protocol = "tcp"
  }

  # Attach to the publishable bridge first. Docker Desktop does not publish
  # ports for containers attached only to an internal network.
  networks_advanced {
    name = docker_network.mongodb_exporter.name
  }

  # Keep MongoDB reachable only through the dedicated internal network.
  networks_advanced {
    name = docker_network.mongodb.name
  }

  volumes {
    host_path      = local.mongo_exporter_password_file
    container_path = "/run/secrets/exporter_password"
    read_only      = true
  }

  lifecycle {
    precondition {
      condition     = fileexists(local.mongo_exporter_password_file)
      error_message = "The MongoDB exporter password file does not exist."
    }
  }

  depends_on = [
    docker_container.mongodb
  ]
}
