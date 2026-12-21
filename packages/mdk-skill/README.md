# @tetherto/mdk-skill

The **MDK Developer Skill suite**: version-controlled procedural context, in
the universal Agent Skills format (`SKILL.md`), that makes any
skills-compatible coding agent (Cursor, Claude Code, …) fluent in MDK
conventions the moment the repo is cloned.

The suite's skills are flat: the `mdk` router plus full workflows for
device Workers, app routes served through the Gateway, MDK Apps, app RBAC, UI pages, stack deployment, site sizing
from a measured envelope, the pre-publish security audit, and security reviews of vendor Workers and vendor Apps. Composite prompts (e.g. "create a UI to show
\<metric\> for \<device family\>") are routed as an ordered chain in
[`mdk/SKILL.md`](./src/skills/mdk/SKILL.md).

Consumers install the suite with `mdk skill add`; see the
[agent skills guide](../../docs/guides/ui/agent-skills.md). The rest of this
README is for working on the suite itself.

## Layout

```text
src/
├── skills/                 # Suite content (flat: one dir per skill), hand-authored except where noted
│   ├── mdk/                # Router + suite-wide references/
│   ├── mdk-worker/         # Worker plugin workflow + scripts/assets
│   ├── mdk-app-routes/     # App route table + controllers workflow (scaffold via `mdk create app`)
│   ├── mdk-create-app/     # MDK App workflow (package layout, manifest, plugin, UI; `mdk create app`)
│   ├── mdk-app-rbac/       # Derive an app's permissions / spec.rbac role from its code + scripts/derive-permissions.mjs
│   ├── mdk-ui-component/   # UI pages and panels for MDK Apps and dashboards + ui-registry (generated)
│   ├── mdk-deployment/     # mdk.yaml / mdk run workflow
│   ├── mdk-site-sizing/    # Size a site from a description + measured envelope
│   ├── mdk-publish-security/ # Pre-publish security audit: tarball scan + 18-class review
│   ├── mdk-worker-security/  # Vendor Worker review: scan-worker.mjs + W1–W14 checklist
│   ├── mdk-app-security/     # Vendor App review: scan-app.mjs + A1–A14 checklist
│   └── mdk-validation-suite/ # Local verification: run-checks.mjs + render-report.mjs -> one report
├── sources.map.json        # Source-of-truth -> bundle mapping (contract schema comes from backend/core/mdk-worker)
├── index.mjs               # Programmatic entry point (assemble / installSkills)
├── index.d.ts              # TypeScript types for the entry point
├── assemble.mjs            # CLI wrapper -> dist/skills/
└── install.mjs             # CLI wrapper: dist/skills/* -> .cursor|.claude/skills/
dist/skills/                # Assembled suite — build output, gitignored, never hand-edited
```

[`skills/mdk-ui-component/references/ui-registry/`](./src/skills/mdk-ui-component/references/ui-registry/index.json) is generated, not
hand-authored. It is the devkit's `dist/registry.json` split into an `index.json` of names plus one file per component, hook and type,
each holding its registry entry verbatim, so an agent reads only the entries it uses. [`docs/scripts/sync-ui-registry.mjs`](../../docs/scripts/sync-ui-registry.mjs)
writes it. Regenerate it with `npm run generate:ui-registry` from the repo root, which rebuilds the devkit registry and rewrites the folder.
Hand-edits do not survive the next run, and a stale copy tells coding agents to use component props that no longer exist. The
[`docs-freshness`](../../.github/workflows/docs-freshness.yml) workflow watches this folder and its devkit source on PRs and
fails the check when it drifts. The job summary shows what differs; fix it by running `npm run generate:ui-registry` (or
`npm run regenerate-docs`) and committing the result.

Skills are assembled and installed **flat** — clients discover
`<skills-dir>/<name>/SKILL.md` one level deep, and each skill's `description`
frontmatter is its routing trigger. Copied artifacts (the Worker template, the
contract schema) are taken from their owning packages by [`assemble.mjs`](./src/assemble.mjs), never
hand-maintained, so the bundle cannot drift from the source of truth.

## Build and install

```bash
node src/assemble.mjs        # build dist/skills/ (also runs on npm prepack)
npm run install:skills       # assemble + copy into the enclosing repo's
                             # .cursor/skills/ and .claude/skills/ (gitignored)
node src/install.mjs --client cursor   # one client only
```

## Programmatic API

Consume the package (e.g. from the MDK CLI) instead of shelling out to the
scripts. Resolution goes through node/npm, so it works both as a published
dependency and as a local workspace package.

```js
import { installSkills } from '@tetherto/mdk-skill'

// Copies the assembled skills into <target>/.cursor/skills and/or
// <target>/.claude/skills. Assembles on demand inside the monorepo.
// Stale MDK-shipped skills (renamed or dropped since the last install) are
// removed; each `installed` entry lists them in `removed`. Skills without the
// `suite: mdk-developer-skill` frontmatter stamp are never touched, and a
// same-named one is reported in `skipped`.
const { skills, installed, skipped } = installSkills({ client: 'all', target: process.cwd() })
```

Install safety: it follows `.cursor`, `.claude` or their `skills` dir under
the target when one is a symlink to a directory inside the project (the MDK
monorepo links both to its one real `skills/`), and throws when the link leaves
the project, dangles or points at a file. It only replaces an existing `<skills-dir>/<name>`
whose `SKILL.md` carries `metadata.suite: mdk-developer-skill`. Symlinked or
foreign skill dirs with a suite skill's name are left alone, listed in
`skipped`, and reported through `onWarn` (default `console.warn`).

Also exported: `assemble()`, `isAssembled()`, `canAssemble()`, and `CLIENT_DIRS`.

## Try it — routing prompts

Open the repo in a skills-aware agent after installing, then check that each
prompt activates the matching skills:

| Example prompt                                              | Skills it should invoke           |
| ----------------------------------------------------------- | ----------------------------------- |
| "Add a new power meter Worker for our site"                 | `mdk-worker`                        |
| "I need to integrate a new miner device into MDK"           | `mdk-worker`                        |
| "Author an mdk-contract.json for a temperature sensor"      | `mdk-worker`                        |
| "Build an app that aggregates hashrate across all miners"   | `mdk-app-routes`                    |
| "Add a cross-Worker endpoint that rolls up a site summary"  | `mdk-app-routes`                    |
| "Create a dashboard widget that shows live telemetry from a Worker" | `mdk-ui-component` (and `mdk-app-routes` if no `/api` route yet) |
| "Create a UI to show \<metric\> for \<device family\>"      | discover → `mdk-app-routes` → `mdk-deployment` → `mdk-ui-component` |
| "How do I deploy the MDK stack?"                            | `mdk-deployment`                    |
| "Size this site: 80 Whatsminer M56S on a 16-core NVMe box"  | `mdk-site-sizing`                   |
| "Security check the packages before we publish to npm"      | `mdk-publish-security`              |
| "Is whatsminer-mdk-worker safe to install at this commit?"  | `mdk-worker-security`               |
| "Audit mdk-app-demo before we add it to the site"           | `mdk-app-security`                  |
| "Run the checks locally, benchmark 1280 devices, write it up" | `mdk-validation-suite`            |
| "Create an MDK app called sentinel"                         | `mdk-create-app`                    |
| "What permissions does the ops app need?"                   | `mdk-app-rbac`                      |
| "What is MDK and how is it structured?"                     | `mdk` (router)                      |

## Verify the device-Worker skill

```bash
# contract validation (exit 0/1); add --schema-only to skip the semantic checks
node dist/skills/mdk-worker/scripts/validate-contract.mjs \
  packages/cli/templates/worker/mdk-contract.json

# in-process smoke: telemetry sweep + command bounds, no Kernel, no DHT
node dist/skills/mdk-worker/scripts/worker-smoke.mjs <worker-dir>
```

The end-to-end proof of the skill is scaffolding a new Worker from
[`dist/skills/mdk-worker/SKILL.md`](./src/skills/mdk-worker/SKILL.md) alone — contract validation, smoke
pass, and brittle unit tests all green before the Worker ever meets a Kernel.

## Verify the site-sizing skill

```bash
# compile the published benchmark runs into references/envelope.json, then the held-out bar
npm test --workspace=@tetherto/mdk-skill
```

The bar: the Skill's recommendations match the measured envelope on a held-out
set of site descriptions. `eval-held-out.mjs` parses each case in
[`src/skills/mdk-site-sizing/eval/held-out.json`](./src/skills/mdk-site-sizing/eval/held-out.json)
and exits 0 only when every recommendation matches.

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details. Attribution notices are in the [NOTICE](NOTICE) file.
