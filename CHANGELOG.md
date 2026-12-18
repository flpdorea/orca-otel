# Changelog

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
