# Agent-ready contract for core and Workers

Applies to [`backend/core/`](../../../backend/core/README.md) and [`backend/workers/`](../../../backend/workers/README.md) exports. The UI protocol lives at [`ui/AGENTS.md`](../../../ui/AGENTS.md); this file does not bind UI.
<!-- mdk-monorepo: repoint to package-level AGENTS.md until ui/docs/AGENT_READY.md is populated -->

## What already ships

### Workers

Every Worker package on disk carries an **`mdk-contract.json`** that is the canonical contract for both programmatic capabilities and AI context.

Schema: [`mdk-contract.schema.json`](../../../backend/core/mdk-worker/mdk-contract.schema.json), a JSON Schema vendored in this repo, which [`check:contract`](ia.md#checkcontract) validates every contract against.

Required top-level shape:

```json
{
  "metadata": {
    "provider": "microbt",
    "deviceFamily": "miner",
    "brand": "Whatsminer",
    "modelsSupported": ["M30SP", "M30SPP", "M53S", "M56S", "M63"],
    "overview": "Controls MicroBT Whatsminer Bitcoin miners. Operations affect physical hardware — prioritize thermal safety."
  },
  "capabilities": {
    "telemetry": [ /* per-metric: name, unit, type, description (semantic boundaries) */ ],
    "commands":  [ /* per-command: name, description, constraints, riskLevel (normal | high), params, examples (intent + steps) */ ],
    "config":    { "schema": "<config-schema-id>" },
    "health":    { "supportedStates": [...], "alerts": [...], "troubleshooting": [...] },
    "errors":    { "E_CODE": "human-readable description" }
  }
}
```

The `description`, `constraints`, `troubleshooting`, and `errors` fields are the AI-reasoning surface, not only documentation, so treat them as load-bearing:

- `description`: per telemetry metric (`capabilities.telemetry[i].description`), the semantic boundary for that signal, such as *"Real-time hashrate"* vs *"Average hashrate"*; and per command (`capabilities.commands[i].description`), the intent of the operation, such as *"Restarts the miner controller. Takes 2-3 minutes to resume."*
- `constraints` is per-command and optional (`capabilities.commands[i].constraints`), capturing operational guardrails the agent has to respect (e.g. *"Do not call more than once per 5 minutes."* on `reboot`).
- `troubleshooting` is an array of conditional remediation strings at the health level (`capabilities.health.troubleshooting`), each entry a vendor-validated *if X then Y* runbook step.
- `errors` is its own top-level map under `capabilities` (`capabilities.errors.<E_CODE>`); each value is the sentence the agent surfaces to the user when that code is reported.

[`backend/workers/miners/avalon/mdk-contract.json`](../../../backend/workers/miners/avalon/mdk-contract.json) is a complete worked example with all four populated.

### Core

No contract yet. Whether core adopts UI's JSDoc shape is an open [deferred decision](#decisions-deferred).

## What this monorepo adds on top

`mdk-contract.json` covers the **runtime** contract. For the **docs / discovery** layer the monorepo adds co-located files per artifact:

```text
backend/workers/miners/avalon/
  package.json
  mdk-contract.json  # ← governs runtime
  USAGE.md           # ← prose for humans + LLMs (overview, install, gotchas)
  examples/          # ← one runnable Node file per scenario (qvac model); avalon has none yet
    run-<scenario>.js
```

`avalon` is the in-repo miner example of this shape. Whatsminer and Antminer are vendor-built
[external Workers](../../../backend/workers/external-workers.json).

`USAGE.md` and `examples/` sit beside the contract and never change it.

### USAGE.md scope

- One-paragraph overview that complements `metadata.overview` (the contract field is short; `USAGE.md` can go deeper).
- Install / run instructions per-`--wtype`, with a link to the matching example.
- Operational notes that don't fit in the schema (firmware caveats, mock setup, links to vendor docs).
- **Do not** restate `capabilities.telemetry` / `commands` / `health` — those are already in `mdk-contract.json` and the docs catalog reads them from there.

Cross-references in `USAGE.md` carry the comment vocabulary defined in [`single-source-of-truth.md`](single-source-of-truth.md): reference-style link definitions get a `<!-- docs@tether.io: … -->` or `<!-- mdk-monorepo: … -->` adjacent comment so the port-sync to tether.io knows how to handle each target.

### Examples convention

Flat `examples/` directory, one runnable `.js` file per scenario, named `run-<scenario>.js`, with subdirectories only when a feature has
many variants, so an agent can `cat` exactly the file it needs. The [examples convention](../../../backend/core/docs/examples-convention.md)
defines the layout.

## Tag rules

Tags are read from the contract, never declared separately, under the [schema-vs-overlay split](ia.md#tag-vocabulary). For Workers, each
contract field maps to one overlay bucket:

| Source field | Where it is constrained | Where it is displayed |
|--------------|------------------------|------------------------|
| `metadata.deviceFamily` | enum in [`mdk-contract.schema.json`](../../../backend/core/mdk-worker/mdk-contract.schema.json) | [`tag-vocab.yaml`](./tag-vocab.yaml) → `device-families` (label only, falls back to slug) |
| `metadata.provider` | open string in current schema | [`tag-vocab.yaml`](./tag-vocab.yaml) → `providers` (label only, falls back to slug) |
| `metadata.modelsSupported[]` | per-contract | aggregated by the docs build into namespaced ids |

## Catalog aggregation

Planned: a build step that walks `backend/workers/**/mdk-contract.json` and emits:

- `dist/contracts.json`: flat array of every contract for cross-cutting queries
- `dist/index.json`: combined with UI's `dist/registry.json` for a single browsable surface in published docs
- `dist/facets.json`: the derived facet membership that [Derived vocabulary](ia.md#derived-vocabulary) defines

This mirrors how the UI workspace already handles components: read source-of-truth annotations (JSDoc → `dist/registry.json`), aggregate, ship to consumers.

## App route table reference

The apps MDK ships live in their own repositories, each listed in [`supported-apps.md`](../apps/supported-apps.md). Each carries an
`mdk-plugin.json` route table, the source of truth for its HTTP routes, and documents those routes in its own README, as any
third-party app a stack declares in `spec.apps` does.

## Decisions deferred

- **JSDoc parity for core exports.** Whether [`backend/core/`](../../../backend/core/README.md) adopts UI's JSDoc shape (`@tier`, `@category`, `@domain`, `@kernelCapability`) for non-UI exports, or stays contract-free. Do not introduce another format alongside `mdk-contract.json` and JSDoc — no `manifest.yaml` for core.
- **Where the JSON Schema lives long-term.** Once the monorepo owns [`mdk-contract.schema.json`](../../../backend/core/mdk-worker/mdk-contract.schema.json), one proposed home is `docs/schemas/`, which does not exist yet.
- **Whether `wtype`, `cooling`, `powerModes` deserve schema fields.** The current contract has them implicitly via `commands.setPowerMode.params`, but UI catalog browse may want first-class fields.
- **Per-model folders** (`*/packages/hardware/<vendor>/<model>/`) appear only when there is genuinely model-specific prose the contract can't hold (firmware caveats, photos, vendor links). Default: no folder, just an entry in `modelsSupported[]`.
