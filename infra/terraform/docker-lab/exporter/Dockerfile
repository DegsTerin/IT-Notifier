FROM percona/mongodb_exporter:0.55.0 AS exporter

FROM alpine:3.22

RUN addgroup -S -g 2000 exporter \
    && adduser -S -D -H -u 65535 -G exporter exporter

COPY --from=exporter /mongodb_exporter /usr/local/bin/mongodb_exporter
COPY entrypoint.sh /usr/local/bin/entrypoint.sh

RUN chmod 0555 /usr/local/bin/mongodb_exporter /usr/local/bin/entrypoint.sh

USER 65535:2000

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
