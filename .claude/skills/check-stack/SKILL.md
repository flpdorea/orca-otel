---
name: check-stack
description: Run the example Compose stack (Collector, Prometheus, Loki, Tempo, Grafana) as a throwaway project and check that every dashboard query returns data. Use after changing anything in examples/ (the dashboard, alert rules, Collector or Prometheus config, compose.yaml), or when asked to try the stack or check the dashboard.
---

# Check the example stack

Run it as its own Compose project on spare ports, so a stack the user already runs keeps its containers and data.

1. Start it:

   ```sh
   OTLP_PORT=14318 PROMETHEUS_PORT=19090 GRAFANA_PORT=13000 docker compose -p orca-otel-dev -f examples/compose/compose.yaml up -d
   ```

2. Give it data. Either:
   - point a development copy of the plugin at it: `orca plugin dev watch .` (the user approves it in Orca), with the **OTLP endpoint** setting at `http://127.0.0.1:14318`, and let a few agents work; or
   - for metrics only without Orca, backfill the fake data as `scripts/render-dashboard.sh` does (`promtool tsdb create-blocks-from openmetrics` on the stopped Prometheus's volume).

3. Run every Prometheus query of the dashboard:

   ```sh
   node .claude/skills/check-stack/query-panels.ts http://127.0.0.1:19090 1h
   ```

   It prints the series count per panel query. An empty one is a bug unless nothing it counts happened in the range: Claude Code cost and tokens need Claude Code's own telemetry, and charts on short windows (`$__interval`) stay empty when the data stopped a while ago.

4. Check the alert rules loaded: `curl -s http://127.0.0.1:19090/api/v1/rules` has every group with `"health":"ok"`. Their unit tests run in `npm run e2e`.

5. Look at the dashboard at http://127.0.0.1:13000 (user `admin`, password `admin` unless `GRAFANA_ADMIN_PASSWORD` was set) when the change is visual; Grafana reloads the provisioned dashboard file with `curl -X POST -u admin:admin http://127.0.0.1:13000/api/admin/provisioning/dashboards/reload`.

6. Remove it, with its volumes:

   ```sh
   docker compose -p orca-otel-dev -f examples/compose/compose.yaml down -v
   ```
