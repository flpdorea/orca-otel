# Changelog

## [0.3.0](https://github.com/flpdorea/orca-otel-exporter/compare/v0.2.0...v0.3.0) (2026-12-18)


### ⚠ BREAKING CHANGES

* orca.agent.task.duration ends when the lead agent's turn ends, no longer when background work it left running stops. The orca.agent.task span still covers the whole task and carries the rest as orca.agent.background.duration.
* renamed signals. Metrics: orca.agents is now orca.agent.count (Prometheus orca_agent_count), orca.workspaces is now orca.workspace.count (orca_workspace_count), orca.workspace.focus is now orca.workspace.focus.time (orca_workspace_focus_time_seconds_total), and orca.agent.session is now orca.agent.session.info (orca_agent_session_info). Span: "agent task" is now orca.agent.task, and its attribute orca.agent.needs_input_ms is now orca.agent.needs_input.duration, in whole seconds. Update dashboards, alerts and queries that use the old names.

### Features

* count how long agents wait for input ([#57](https://github.com/flpdorea/orca-otel-exporter/issues/57)) ([aff9e22](https://github.com/flpdorea/orca-otel-exporter/commit/aff9e22976a532751b82fee533cac5da2db30ed7))
* mark bots and measure tasks by the lead agent's turn ([c865b63](https://github.com/flpdorea/orca-otel-exporter/commit/c865b63a2f8f9e81700053ef0a7c14e7257d4507))
* rename signals to follow OpenTelemetry naming before the contract freezes ([08487be](https://github.com/flpdorea/orca-otel-exporter/commit/08487be62cb98f09278517d7363962dbbb93cf50))
* **signals:** put attribute types in the contract ([#64](https://github.com/flpdorea/orca-otel-exporter/issues/64)) ([c03394d](https://github.com/flpdorea/orca-otel-exporter/commit/c03394d810592a7c5cc89ec6c5cc1814c5dfb702))


### Documentation

* add a compose stack, alert rules and a Grafana Cloud guide ([#45](https://github.com/flpdorea/orca-otel-exporter/issues/45)) ([0d01827](https://github.com/flpdorea/orca-otel-exporter/commit/0d018279d8972055def81380d267d69c4e1083e5))
* explain how to run the stack on another machine over tailscale ([#61](https://github.com/flpdorea/orca-otel-exporter/issues/61)) ([ea2544d](https://github.com/flpdorea/orca-otel-exporter/commit/ea2544dcd707a24a93c4b4dc7e0148bcda69d1f6))
* list the readme's documentation links instead of a table ([#62](https://github.com/flpdorea/orca-otel-exporter/issues/62)) ([22354e0](https://github.com/flpdorea/orca-otel-exporter/commit/22354e0e8ad5c0990269501a5b2897556c797e96))
* mark 0.2.0 as released in the roadmap ([#41](https://github.com/flpdorea/orca-otel-exporter/issues/41)) ([312a4d4](https://github.com/flpdorea/orca-otel-exporter/commit/312a4d49d1d19b2bc0515747cf23912690f7a5c2))
* restructure the README and move topics into docs/ ([#49](https://github.com/flpdorea/orca-otel-exporter/issues/49)) ([f68b8d0](https://github.com/flpdorea/orca-otel-exporter/commit/f68b8d0df903a91340d4c88721a56dc1397ee437))
* say what the plugin covers and what agents report themselves ([#43](https://github.com/flpdorea/orca-otel-exporter/issues/43)) ([121ea91](https://github.com/flpdorea/orca-otel-exporter/commit/121ea91273f82d26c58eab143c5e25809d2edab6))
* show the real dashboard with fake data in the listings ([#59](https://github.com/flpdorea/orca-otel-exporter/issues/59)) ([f294c41](https://github.com/flpdorea/orca-otel-exporter/commit/f294c41d20ad6cda6963d0f9787e9f464e5b00e2))
* split the README's queries and fix the branch cost one ([#58](https://github.com/flpdorea/orca-otel-exporter/issues/58)) ([fd54cfd](https://github.com/flpdorea/orca-otel-exporter/commit/fd54cfd89831a847d89525a785fefbbde8f2ea30))
* write the signal contract and its stability rules ([#52](https://github.com/flpdorea/orca-otel-exporter/issues/52)) ([27d2f81](https://github.com/flpdorea/orca-otel-exporter/commit/27d2f81957614b88c5aa30710c68308c43857a85))

## [0.2.0](https://github.com/flpdorea/orca-otel-exporter/compare/v0.1.0...v0.2.0) (2026-12-18)


### Features

* count focus time per workspace ([#40](https://github.com/flpdorea/orca-otel-exporter/issues/40)) ([b2b3d26](https://github.com/flpdorea/orca-otel-exporter/commit/b2b3d26fffe8ac07bd500cfdbdf86d48508545d5))
* filter projects and hash or leave out names before export ([#39](https://github.com/flpdorea/orca-otel-exporter/issues/39)) ([abea567](https://github.com/flpdorea/orca-otel-exporter/commit/abea567637c6e8483963c06abe1f786ac48239c5))
* show the exporter's health in Orca's status bar ([#36](https://github.com/flpdorea/orca-otel-exporter/issues/36)) ([a9ced1f](https://github.com/flpdorea/orca-otel-exporter/commit/a9ced1fe8622289814e27def05a759665277830b))


### Documentation

* renumber the roadmap after the 0.1.0 release ([#37](https://github.com/flpdorea/orca-otel-exporter/issues/37)) ([2f8dc4a](https://github.com/flpdorea/orca-otel-exporter/commit/2f8dc4aabcd3fa6321060f2c9d8c48944bcd82b5))

## 0.1.0 (2026-12-18)


### Features

* add the icon, cover and screenshot for Orca's plugin directory ([#25](https://github.com/flpdorea/orca-otel-exporter/issues/25)) ([e3a43b3](https://github.com/flpdorea/orca-otel-exporter/commit/e3a43b3c63863c9620267055fa0ac61c8a810a7d))
* add the OTLP exporter and plugin scaffold ([#1](https://github.com/flpdorea/orca-otel-exporter/issues/1)) ([0ac6e2f](https://github.com/flpdorea/orca-otel-exporter/commit/0ac6e2fe54b70360e7d86bef2bed0b55454bc189))
* export agent and workspace lifecycle as logs, metrics and task spans ([#2](https://github.com/flpdorea/orca-otel-exporter/issues/2)) ([792d049](https://github.com/flpdorea/orca-otel-exporter/commit/792d0498e860c0e9821cbf4786b884bed3b50505))
* label agent signals with the agent's name ([#31](https://github.com/flpdorea/orca-otel-exporter/issues/31)) ([eeaffcf](https://github.com/flpdorea/orca-otel-exporter/commit/eeaffcfba02bb4e4a0343ee5a47f9213a4695844))
* send each signal to its own endpoint when one is set ([#28](https://github.com/flpdorea/orca-otel-exporter/issues/28)) ([6d6b999](https://github.com/flpdorea/orca-otel-exporter/commit/6d6b9993cfd6ab6bc60966785f2e79c2175f4905))
* send OTLP headers kept in Orca's encrypted secrets ([#30](https://github.com/flpdorea/orca-otel-exporter/issues/30)) ([50f0db4](https://github.com/flpdorea/orca-otel-exporter/commit/50f0db4c34126762038dadc35ba888e5c544a1b5))
* turn each signal on or off, and gzip request bodies ([#29](https://github.com/flpdorea/orca-otel-exporter/issues/29)) ([7b2697a](https://github.com/flpdorea/orca-otel-exporter/commit/7b2697ab118c0425e8dd3ed6962bdf597dd3a6eb))


### Fixes

* **deps:** override linkinator's glob to clear its advisories ([#34](https://github.com/flpdorea/orca-otel-exporter/issues/34)) ([65a0cea](https://github.com/flpdorea/orca-otel-exporter/commit/65a0ceab4fbb2e48df6a92d97317b90a5cd26b1f))
* leave out metrics that have no data point ([#27](https://github.com/flpdorea/orca-otel-exporter/issues/27)) ([8e89281](https://github.com/flpdorea/orca-otel-exporter/commit/8e89281456306ffc485e89cfe5bbb24c2571f4f7))
* rename the plugin id to otel-exporter, which Orca can install ([#7](https://github.com/flpdorea/orca-otel-exporter/issues/7)) ([34b8db4](https://github.com/flpdorea/orca-otel-exporter/commit/34b8db4253380c5833473c98634a1c45ca8be32c))


### Documentation

* add a project website on GitHub Pages ([#26](https://github.com/flpdorea/orca-otel-exporter/issues/26)) ([e1728e4](https://github.com/flpdorea/orca-otel-exporter/commit/e1728e4a2e08182cbf61f0ca76158bb2664c008c))
* add a quickstart with a collector config and a grafana dashboard ([#10](https://github.com/flpdorea/orca-otel-exporter/issues/10)) ([806b96c](https://github.com/flpdorea/orca-otel-exporter/commit/806b96c887fb1131c272a448e47821afd305bd8d))
* add a roadmap ([#24](https://github.com/flpdorea/orca-otel-exporter/issues/24)) ([8ff0046](https://github.com/flpdorea/orca-otel-exporter/commit/8ff0046135248f47639747bd03dc8640d13b63df))
