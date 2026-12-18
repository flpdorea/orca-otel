#!/usr/bin/env bash
# Runs the end-to-end test: starts Prometheus and an OpenTelemetry Collector in Docker on the
# host network, runs the tests (e2e/signals.test.ts included) against them, and stops them. The ports can be moved
# with COLLECTOR_PORT and PROMETHEUS_PORT when 4318 or 9090 are taken.
set -euo pipefail
cd "$(dirname "$0")/.."

# Pinned by digest; bump together with the versions in the comments.
PROMETHEUS_IMAGE=prom/prometheus@sha256:69f5241418838263316593f7274a304b095c40bcf22e57272865da91bd60a8ac # v3.12.0
COLLECTOR_IMAGE=otel/opentelemetry-collector-contrib@sha256:d57bfe8eee2378f31cb1193239fbcac521d54a5a071fca2bfc106916a32b892d # 0.151.0

export COLLECTOR_PORT="${COLLECTOR_PORT:-4318}"
export PROMETHEUS_PORT="${PROMETHEUS_PORT:-9090}"
out="$(mktemp -d)"
chmod 0777 "$out"
cleanup() {
  docker rm -f orca-e2e-prometheus orca-e2e-collector >/dev/null 2>&1 || true
  rm -rf "$out"
}
trap cleanup EXIT

docker run -d --name orca-e2e-prometheus --network host "$PROMETHEUS_IMAGE" \
  --config.file=/etc/prometheus/prometheus.yml \
  --web.listen-address="127.0.0.1:$PROMETHEUS_PORT" \
  --web.enable-otlp-receiver \
  --enable-feature=created-timestamp-zero-ingestion >/dev/null
docker run -d --name orca-e2e-collector --network host \
  -e COLLECTOR_PORT -e PROMETHEUS_PORT \
  -v "$PWD/e2e/collector.yaml:/etc/otelcol/config.yaml:ro" -v "$out:/out" \
  "$COLLECTOR_IMAGE" --config=/etc/otelcol/config.yaml >/dev/null

for _ in $(seq 60); do
  if curl -fs "http://127.0.0.1:$PROMETHEUS_PORT/-/ready" >/dev/null &&
    curl -s -o /dev/null -X POST -H 'content-type: application/json' -d '{}' "http://127.0.0.1:$COLLECTOR_PORT/v1/metrics"; then
    break
  fi
  sleep 1
done

status=0
OTEL_E2E_ENDPOINT="http://127.0.0.1:$COLLECTOR_PORT" \
  OTEL_E2E_PROMETHEUS="http://127.0.0.1:$PROMETHEUS_PORT" \
  OTEL_E2E_FILES="$out" \
  orca-ide plugin test . || status=$?
if [ "$status" -ne 0 ]; then
  docker logs --tail 50 orca-e2e-collector >&2 || true
  docker logs --tail 20 orca-e2e-prometheus >&2 || true
fi
exit "$status"
