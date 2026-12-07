#!/bin/sh
set -eu

export MONGODB_USER="it_notifier_exporter"
export MONGODB_PASSWORD="$(cat /run/secrets/exporter_password)"

exec /usr/local/bin/mongodb_exporter \
    --mongodb.uri=mongodb://it-notifier-mongodb-lab:27017/admin \
    --web.listen-address=:9216 \
    --collector.diagnosticdata \
    --collector.fcv
