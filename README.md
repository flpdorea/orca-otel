# orca-otel

An [Orca](https://github.com/stablyai/orca) plugin that exports Orca's workspace and agent lifecycle as OpenTelemetry logs, metrics and traces, over OTLP/HTTP with JSON bodies, to any OTLP receiver such as an OpenTelemetry Collector.

It has no dependencies: the OTLP encoding is written by hand in `src/otlp.ts`.

## Install

```sh
orca plugin install flpdorea/orca-otel@v0.1.0
```

The plugin runs code in Orca (the `trusted-worker` profile), so Orca refuses to enable it until you approve it. The command prints the access it asks for and a fingerprint; run it again with `--approve <fingerprint>` once you have read them. Each new version needs a new approval.

## Settings

Under the plugin in Orca's Settings:

| Setting | Default | What it does |
|---|---|---|
| OTLP endpoint | `http://127.0.0.1:4318` | Base URL of an OTLP/HTTP receiver; `/v1/logs`, `/v1/metrics` and `/v1/traces` are appended. |
| Resource attributes | empty | Extra attributes on everything sent, as `key=value` pairs separated by commas (the `OTEL_RESOURCE_ATTRIBUTES` format). |
| Export interval | 15 seconds | How often queued logs, spans and a metrics snapshot are sent (5 to 300). |

Every signal carries the resource attributes `service.name=orca`, `service.version`, `host.name`, `service.instance.id` (the host name too, so Prometheus tells two Orca hosts apart) and `user.name` (the operating system user Orca runs as), plus the ones you set, which win.

The receiver must accept unauthenticated requests: there is no setting for headers, and credentials in the URL do not work. Run a Collector on the same machine and let it handle authentication to anything remote.

When the receiver is unreachable or answers 408, 429 or 5xx, logs and spans wait in a queue of at most 1000 each, oldest dropped first, and go out on the next flush that works. Another 4xx means the receiver will never take that batch, so it is dropped. Metrics are cumulative, so the next snapshot covers a missed one. When Orca stops the plugin, it sends what is left within Orca's two-second limit.

## What it exports

| Metric | Type | What it is |
|---|---|---|
| `orca.exporter.up` | gauge | Always 1 while the plugin runs: its absence means the exporter is down. |
| `orca.exporter.dropped` | counter | Logs and spans dropped because the queue was full or the receiver refused them. |

## Develop

```sh
npm ci
orca plugin types .          # writes Orca's typings into .orca/types
npx tsc -p .                 # Orca transpiles without type-checking
orca plugin test .           # runs src/*.test.ts with orca/testing
orca plugin dev watch .      # loads the folder into Orca, streams its logs; needs approval
```

## License

MIT
