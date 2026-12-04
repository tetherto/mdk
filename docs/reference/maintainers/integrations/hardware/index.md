# Supported Workers

The Supported Workers catalog is generated from two sources: every `backend/workers/**/mdk-contract.json` (MDK-maintained Workers), plus every entry in [`backend/workers/external-workers.json`](../../../../../backend/workers/external-workers.json), fetched live from each partner's own repository (partner-maintained Workers). Both are validated against the vendored schema, which implements the `check:integrations-fresh` direction in [`../../ia.md`](../../ia.md#qa-gates).

- User-facing entrypoint: [`reference/supported-workers.md`](../../../workers/supported-workers.md)
- Generated full catalog (co-located with the workers): [`backend/workers/docs/supported-workers.md`](../../../../../backend/workers/docs/supported-workers.md)
- Generator: [`backend/workers/scripts/generate-catalog.js`](../../../../../backend/workers/scripts/generate-catalog.js)

Detailed facts for a MDK-maintained integration live next to its Worker package, at `backend/workers/<family>/<vendor>/`: `mdk-contract.json` for the runtime contract, and `USAGE.md` + `examples/` for prose and runnables. A partner-maintained Worker keeps that detail in its own repository instead, linked directly from its row in the generated catalog; the [Whatsminer run guide](../../../../guides/miners/run-whatsminer-worker.md) documents the general pattern for hosting a partner-maintained Worker, independent of which families currently have one.

Which families currently have a partner-maintained entry is generated data, not maintained here: see the catalog linked above rather than this page for current coverage.
Pool integrations live at [`../pools.md`](../pools.md); external services (none shipped yet) are covered in [`../index.md`](../index.md).

## How the Workers catalog stays correct

The catalog is regenerated from the contracts, not hand-maintained. Run from the repo root:

```bash
npm run generate:catalog
```

That rewrites the catalog and touches nothing else. Maintainers rebuilding every generated page at once, before a release, use `npm run regenerate-docs`
from the repo root.

The generator ([`backend/workers/scripts/generate-catalog.js`](../../../../../backend/workers/scripts/generate-catalog.js)) validates every contract against the vendored [`mdk-contract.schema.json`](../../../../../backend/core/mdk-worker/mdk-contract.schema.json) and reports any non-conformance for maintainers to resolve. Mock types, ports, and manager-class names are not part of the contract — those live in each Worker's `USAGE.md` and the [workers manifest](../../../../../backend/workers/docs/workers-manifest.yaml).
