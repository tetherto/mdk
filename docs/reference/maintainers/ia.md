# Information architecture

**One fact, one folder; tags are the IA, paths are not.**

The monorepo builds on contracts that already ship:

- **Workers** ship [`mdk-contract.json`](../../../backend/workers/miners/avalon/mdk-contract.json) per package,
validated against [`mdk-contract.schema.json`](../../../backend/core/mdk-worker/mdk-contract.schema.json), vendored in this repo.
The contract carries metadata, telemetry, commands, health, and errors — programmatic contract + AI reasoning context in one file.
- **UI** components carry JSDoc tags (`@tier`, `@category`, `@domain`, `@kernelCapability`); the registry generator (`ui/packages/react-devkit/scripts/generate-registry.mts`)
and sibling generators emit `dist/registry.json`,
`dist/hooks.json`, `dist/stores.json`. See [`ui/AGENTS.md`](../../../ui/AGENTS.md).
<!-- mdk-monorepo: repoint to package-level AGENTS.md until ui/docs/AGENT_READY.md is populated -->

Every public artifact carries `USAGE.md` and runnable examples beside its contract.
[`agent-ready-sdk.md`](agent-ready-sdk.md#what-this-monorepo-adds-on-top) defines the Worker layout, what goes in each file, and the
rule against restating contract or JSDoc fields. [`AGENT_READY.md`](../../../ui/packages/react-devkit/AGENT_READY.md) defines the UI
component layout.

## Where docs live

| Location | Owns |
|----------|------|
| [`docs/`](../../README.md) | Goal-based router ([`README.md`](../../README.md)) and end-user-facing SoT content ([`concepts/`](../../concepts/)) |
| [`docs/reference/maintainers/`](README.md) | Docs maintainer plumbing: [what each file owns](README.md) |
| [`backend/core/docs/`](../../../backend/core/docs/README.md) | Core workspace conventions (`mdk`, `client`, `kernel`, `gateway`, …) |
| [`ui/`](../../../ui/README.md) | UI workspace conventions for react-devkit, adapter, ui-foundation, CLI |
| [`backend/workers/docs/`](../../../backend/workers/docs/architecture.md) | Workers workspace conventions (Worker lifecycle, install pattern, taxonomy) |
| `*/packages/**/<artifact>/` | Per-artifact contract + docs: `mdk-contract.json` (Workers, existing) or JSDoc on `src/` (UI), plus `USAGE.md` and `examples/` |

## Integration ontology

The "kinds" used by the docs catalog for browsing. Each kind is a **docs-side roll-up** over one or more `metadata.deviceFamily` values:

| Kind | `device-families` it covers | Examples |
|------|-----------------------------|----------|
| **Hardware** | `miner`, `container`, `power-meter`, `sensor` | physical field devices reporting state through Workers |
| **Pool integrations** | `minerpool` | protocol adapters for mining-pool APIs (not hardware) |
| **External services** | (none yet) | future Workers for mempool, weather, market data feeds |

> The `kind` label lives **only** in [`tag-vocab.yaml`](tag-vocab.yaml) under `integration-kinds`. `mdk-contract.json` has no `kind` field —
Workers declare `metadata.deviceFamily`, and the docs build groups them under the matching kind.

## Tag vocabulary

[`tag-vocab.yaml`](tag-vocab.yaml) is a **presentation overlay**, not a constraint surface. It does not declare which tags are valid — that authority
lives with the engineers who own the schema and JSDoc:

- `metadata.deviceFamily`, `metadata.provider`, `metadata.modelsSupported[]` are constrained (or open-set) by [`mdk-contract.schema.json`](../../../backend/core/mdk-worker/mdk-contract.schema.json).
- `@tier`, `@category`, `@domain`, `@kernelCapability` are constrained by the registry generator that consumes UI JSDoc.

The overlay does two things:

1. **Slug → display-label mappings** for `device-families`, `providers`, `tiers`, `categories`, `domains`, `kernel-capabilities`. Missing entries
fall back to the slug. Adding a new vendor or UI category never requires a docs PR — the new slug ships through the schema or the registry, and
the overlay catches up only when someone wants prettier display.
2. **`integration-kinds`** — the one genuinely docs-authored section. A roll-up over `metadata.deviceFamily` for browsing the
[Supported Workers catalog](../workers/supported-workers.md).

This file is a transitional shape; see [Derived vocabulary](#derived-vocabulary) for the target end state where the labels are extracted by a
build step from shipping contracts and JSDoc.

## QA gates

CI checks that make the IA self-enforcing. **`check:contract`, `check:agent-ready`, and `check:plugin-manifest` are wired today; the rest are proposals, and none are prerequisites for the BE or FE port.** Engineering decides whether to adopt each proposed gate per-team; for any gate not adopted, docs maintainers absorb the upkeep manually (each gate's section names the fallback). The constraint surface stays in [`mdk-contract.schema.json`](../../../backend/core/mdk-worker/mdk-contract.schema.json) for Workers and the UI registry generator for components, whether or not these gates land.

### `check:contract`

Validates every `backend/workers/**/mdk-contract.json`, and the Worker template in `packages/cli/templates/worker/`, against
[`mdk-contract.schema.json`](../../../backend/core/mdk-worker/mdk-contract.schema.json), schema-only, with the `mdk-worker` skill's `validate-contract.mjs`. It fails
on a malformed contract: missing required fields, wrong types, or enum values the schema does not define. Wired as the
**📐 Contract schema bundle + shipped contracts** job in `ci.yml` in `.github/workflows/`, which also checks that each copy of the
schema bundled into the skill suite is byte-identical to the source. [`generate-catalog.js`](../../../backend/workers/scripts/generate-catalog.js) applies the same
schema warn-only; this job is the blocking check.

**Why it matters:** a typo in `metadata.deviceFamily` (e.g. `power-meterr`) would otherwise ship, and the docs catalog would drop that
Worker from browse without telling anyone.

### `check:facets-fresh`

Drift detector for the presentation overlay in [`tag-vocab.yaml`](tag-vocab.yaml). After the aggregator runs
(see [Derived vocabulary](#derived-vocabulary)) it compares overlay entries against the slugs actually shipping in contracts and JSDoc
and reports these kinds of drift:

1. **Missing labels** — a slug appears in a `mdk-contract.json` or in JSDoc but has no entry in the overlay. The catalog falls back to the
raw slug, so this is a soft warning, not a build break.
2. **Orphan labels** — an entry in the overlay no longer matches any shipping slug. Soft warning, used to keep the overlay tidy.

**Why it matters:** the overlay is opt-in display labels, not a gatekeeper. A new vendor's slug ships unchanged and the catalog keeps
working, so engineers never update the overlay; this gate keeps the display layer accurate without blocking their changes.

**Note:** `integration-kinds` is the one section that is authored in [`tag-vocab.yaml`](tag-vocab.yaml) rather than derived. `check:facets-fresh`
would warn when a `device-families` slug appears that no `integration-kinds.*.includes` covers — the catalog would surface the Worker, but with no
kind grouping. Adding a new family is the one case where the overlay needs a docs-side decision.

**If not adopted:** docs maintainers reconcile the overlay against shipping slugs on each integration audit. The fallback to raw slug means the
catalog keeps working in the meantime — no production blocker.

### `check:agent-ready` (UI side)

The UI workspace's lint gate fails when a public export is missing required JSDoc tags (`@tier`, `@category`,
`@domain`, `@kernelCapability`) or its co-located `USAGE.md` / `*.example.tsx`. It runs as an advisory root-CI job; [`single-source-of-truth.md`](single-source-of-truth.md#pr-workflow) owns the job detail and its paired USAGE-baseline check.

**Why it matters:** the contract this IA describes only holds if every UI export actually carries the JSDoc that drives `dist/registry.json`. The
gate is what keeps that promise honest.

**If not adopted:** UI exports without JSDoc surface as raw slugs in the catalog (same fallback as `check:facets-fresh`). Docs maintainers flag
missing tags during integration audits and request the JSDoc be added.

### `check:port-signals`

Lints `docs/**/*.md` and warns when a non-anchor reference-style link definition has no adjacent `<!-- docs@tether.io: … -->` (or `<!-- mdk-monorepo: … -->`)
HTML comment per the vocabulary in [`single-source-of-truth.md`](single-source-of-truth.md). Catches missing routing hints in this repo's pre-commit / CI before they reach the
downstream port-sync transforms. Soft warning, not a hard gate — adding a new slug should never block on the docs pipeline being ready.

**Why it matters:** every cross-reference in the user-facing pages needs a port-time disposition (rewrite to upstream, preserve URL, drop on port,
internal-only). Without this gate, a new slug added without a comment is silently invisible to the pipeline until the build breaks downstream.

**Ownership:** this gate is docs-side, with no engineering dependency, so docs maintainers can wire it at any time.

What a routing comment *points at* is already checked: `npm run link-check` resolves every `docs@tether.io: … → https://github.com/tetherto/mdk/blob/main/<path>` against the local tree and [fails on a path or fragment that does not exist](linters.md#routing-comments). This gate is about the comment being *present*, which that check does not cover.

### `check:plugin-manifest`

Validates every tracked `mdk-plugin.json` against [`mdk-plugin.schema.json`](../../../backend/core/app-runtime/mdk-plugin.schema.json),
the route-table schema the app runtime owns and publishes. Wired as the **🛣️ Route-table schema** job in
`ci.yml` in `.github/workflows/`, which also checks that the copy bundled into the `mdk-app-routes`
skill is byte-identical to the source. Run it locally with `npm run check:plugin-manifest`.

The schema has the Worker contract's tiers: its base rules reject only what `_validateManifest` in
[`backend/core/app-runtime/lib/plugin-loader.js`](../../../backend/core/app-runtime/lib/plugin-loader.js) rejects, so it never narrows
what the loader accepts, and its rules for the OpenAPI-shaped form are errors only in a table that declares `routeTableVersion`.
The loader stays the authoritative validator at startup, and keeps the rules the schema cannot express.

The schema drives:

1. **Generated field-table docs**: the [route-table field reference](../../../backend/core/app-runtime/docs/route-table-fields.md),
   which the [Gateway apps guide](../../guides/gateway/apps.md) links to instead of describing the fields by example
2. **Generated HTTP references**: `npm run generate:api-reference`, registered in
   [`regenerate-docs.mjs`](../../scripts/regenerate-docs.mjs), writes `http-api.md` and `openapi.json` for:
   - the Gateway, from the route objects it registers;
   - each app listed in [`docs/scripts/api-reference.config.json`](../../scripts/api-reference.config.json). Today that is only the mvp-site
     example's `site` app.

   Apps are built outside this repository, and this repository does not document them. A builder may generate a reference for
   their app in its own repository: every app declares its routes in a route table, the declaration the Gateway registers them
   from, so app-runtime's `routeTableToOpenApi` and `renderReference` can convert it. The page is only as complete as the table:
   a route without the OpenAPI-shaped `http` form, or without a description, shows "Not declared". An undescribed operation is
   listed in its page's declaration gaps, and `mdk validate app` warns about it per route

### `check:tutorial-commands-fresh`

Drift detector for a command list hardcoded in tutorial prose: diff a CI-run `--help` output against the hardcoded block. It has
nothing to check today, since no tutorial, [`docs/tutorials/run-a-site.md`](../../tutorials/run-a-site.md) included, embeds a command
list. Revive it if one does.

### Combined effect

Wired, each gate closes one drift path: contracts parse against the schema (`check:contract`), UI exports carry their JSDoc and prose (`check:agent-ready`), the overlay tracks what ships (`check:facets-fresh`), cross-references carry port hints (`check:port-signals`), every `mdk-plugin.json` conforms to the route-table schema (`check:plugin-manifest`), and tutorial command lists track the source (`check:tutorial-commands-fresh`).

Unwired, maintainers chase that drift by hand: the IA still describes the shape, and only enforcement is missing.

## Derived vocabulary

Suggested target shape for [`tag-vocab.yaml`](tag-vocab.yaml). Not wired today; this section names the direction so the overlay does not
quietly grow back into a parallel taxonomy.

### The problem with hand-curated vocab

A docs-authored allow-list — "these are the valid `metadata.provider` values" — inverts authority. Engineers ship `mdk-contract.json` and
JSDoc; those are the facts. A YAML in [`docs/`](../../README.md) declaring what's "allowed" makes docs the gatekeeper: a new vendor lands cleanly in the schema,
the contract validates, but the docs CI fails until someone updates a parallel file in another folder, the parallel process this IA
exists to avoid.

### Buckets and their sources of truth

| Vocabulary axis | Real source of truth | What docs should do |
|-----------------|----------------------|---------------------|
| `device-families` | [`mdk-contract.schema.json`](../../../backend/core/mdk-worker/mdk-contract.schema.json) enum (engineer-owned, breaking change to extend) | Read the schema. |
| `providers`, `modelsSupported[]` | Open-set fields observed in shipping `mdk-contract.json` files | Scan and aggregate. |
| `tiers`, `categories`, `domains`, `kernel-capabilities` | UI registry generator (already validates JSDoc) | Read `dist/registry.json`. |
| `integration-kinds` | Pure docs concept (no contract or JSDoc field) | Author here. |

### Target build step

A small aggregator (sibling of the `dist/contracts.json` + `dist/index.json` build named in
[`agent-ready-sdk.md`](agent-ready-sdk.md#catalog-aggregation)) walks `backend/workers/**/mdk-contract.json` and the
UI `dist/registry.json` and emits `dist/facets.json`:

```json
{
  "device-families": ["miner", "minerpool", "container", "power-meter", "sensor"],
  "providers": ["bitmain", "microbt", "canaan", "abb", "schneider", "satec", "seneca", "bitdeer", "ocean", "f2pool"],
  "models": ["microbt/miner/M53S", "bitmain/miner/S19", "..."],
  "tiers": ["agent-ready", "advanced", "internal"],
  "categories": ["charts", "tables", "..."]
}
```

The docs site reads `dist/facets.json` for membership, [`tag-vocab.yaml`](tag-vocab.yaml) for display labels (overlay), and
`integration-kinds` from the same overlay for browse grouping. New vendor → new contract ships → new facet appears, no docs PR required.
