# Security policy

The plugin runs as code inside Orca, with the access its user approves: it reads workspace and agent metadata and sends it over the network. A flaw in it could leak that metadata or more. Please report vulnerabilities privately.

## Reporting a vulnerability

Use [Report a vulnerability](https://github.com/flpdorea/orca-otel-exporter/security/advisories/new) on this repository. Don't open a public issue or pull request for it.

Include what is affected, how to reproduce it, and what an attacker gains. You'll get an answer within a week. Once a fix is released, the advisory is published with credit to you, unless you'd rather stay anonymous.

## Supported versions

Only the latest release gets fixes. Update with `orca plugin update flpdorea.otel-exporter`.

## Scope

In scope: everything in this repository, including its workflows and release artifacts, and anything the plugin sends that its documentation ([docs/privacy.md](docs/privacy.md)) says it does not (prompt text, terminal titles or output, tool input or output, credentials).

Out of scope: vulnerabilities in Orca or its plugin API, the OpenTelemetry Collector, or the backends you send data to; report those to their projects. How you secure your own receiver (it should listen on localhost or behind authentication) is up to you.
