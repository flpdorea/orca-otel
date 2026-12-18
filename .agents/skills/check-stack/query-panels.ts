// Runs every Prometheus query of the example dashboard against a Prometheus and prints how many
// series each returns, so empty panels stand out. The dashboard variables match everything.
//   node .agents/skills/check-stack/query-panels.ts [prometheus url] [range, default 1h]
import { readFileSync } from 'node:fs'

type Panel = { title?: string; type?: string; panels?: Panel[]; targets?: { expr?: string; refId?: string; datasource?: { type?: string } }[] }
const prometheus = process.argv[2] ?? 'http://127.0.0.1:19090'
const range = process.argv[3] ?? '1h'
const dashboard = JSON.parse(readFileSync(new URL('../../../examples/grafana-dashboard.json', import.meta.url), 'utf8')) as { panels: Panel[] }

const substitute = (expr: string) =>
  expr
    .replaceAll('${agent:regex}', '.*')
    .replaceAll(/\$(context|project|agent)\b/g, '.*')
    .replaceAll('$__range', range)
    .replaceAll('$__rate_interval', '5m')
    .replaceAll('$__interval', '1m')

const panels: Panel[] = []
const walk = (list: Panel[]) => list.forEach((panel) => (panels.push(panel), walk(panel.panels ?? [])))
walk(dashboard.panels)

let empty = 0
for (const panel of panels) {
  for (const target of panel.targets ?? []) {
    if (!target.expr || (target.datasource?.type && target.datasource.type !== 'prometheus')) continue
    const response = await fetch(`${prometheus}/api/v1/query?query=${encodeURIComponent(substitute(target.expr))}`)
    const body = (await response.json()) as { status: string; error?: string; data?: { result: unknown[] } }
    const count = body.data?.result.length ?? 0
    if (body.status !== 'success' || count === 0) empty += 1
    console.log(`${body.status === 'success' ? String(count).padStart(4) : 'FAIL'}  ${panel.title} [${target.refId}]${body.error ? `: ${body.error}` : ''}`)
  }
}
console.log(`\n${empty} queries returned nothing or failed (range ${range})`)
