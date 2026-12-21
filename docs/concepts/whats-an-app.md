---
title: What's an app?
description: "What an MDK app actually is, concretely: its anatomy and what's yours versus what's reused"
docs@tether_slug: concepts/whats-an-app
lastReviewedAt: "1.0.0"
---

## Overview

This page explains what an MDK app is, its anatomy, and what's yours versus what's reused.

An MDK app is a publishable package: a route table (`mdk-plugin.json`) with the controllers behind it, plus a UI module,
all described by an `mdk-app.yaml` manifest. You scaffold it with `mdk create app`, [publish it][publish-app] to npm or
GitHub, and anyone installs it into their own stack with `mdk add app`.

An app is the unit of work you author and ship. A stack is what an operator runs, and it lists the apps it serves under
`spec.apps` in its `mdk.yaml`.

## Anatomy

```mermaid
flowchart TB
    subgraph reused ["MDK: reused unchanged"]
        Spec["mdk.yaml: the operator's stack"]
        Kernel["Kernel"]
        Gateway["Gateway"]
        Runtime["App runtime"]
        Workers["Workers"]
    end

    Shell["Dashboard shell: MDK's, or your own copy"]

    subgraph yours ["Yours: one app package"]
        Manifest["mdk-app.yaml"]
        Plugin["plugin/: route table + controllers"]
        AppUi["ui/: the UI module"]
    end

    Spec --> Runtime
    Manifest --> Runtime
    Plugin --> Runtime
    Gateway --> Runtime
    Runtime --> Kernel
    Kernel --> Workers
    AppUi --> Shell
    Shell --> Gateway

    style reused fill:#F7931A,stroke:#1A1A1A,color:#1A1A1A
```

What the package holds, as [`mdk create app`][app-guide] scaffolds it:

```text
apps/fleet/
├── mdk-app.yaml               # app manifest
├── package.json               # `files` ships the manifest, plugin/, ui/ and README.md
├── README.md
├── plugin/
│   ├── mdk-plugin.json        # route table
│   ├── lib/client.js          # re-exports the app runtime's Kernel client
│   ├── types.d.ts             # response types, shared with the UI
│   └── controllers/summary.js # one module per route
├── test/summary.js            # controller test, run by `npm test`, not published
├── ui-src/                    # UI source with its own package.json and Vite build, not published
└── ui/index.js                # the built UI module, committed; a placeholder until `npm run build:ui`
```

| Part            | What it is                                          | Who reads it              |
| --------------- | --------------------------------------------------- | ------------------------- |
| `mdk-app.yaml`  | The manifest: `id`, `version`, `displayName`, `permissions` (`[]` for none), and optional `description`, `config`, and `main` | The app runtime and the operator, at boot and at `mdk validate app` |
| `plugin/`       | `mdk-plugin.json` declaring the routes, one controller module per route, and the app's own [`@tetherto/mdk-client`][mdk-client] | The app runtime, which serves the routes |
| `ui/`           | An ES module default-exporting `defineMdkApp({ id, displayName, routes, panels })`, built from `ui-src/` and committed | The dashboard shell, which mounts its pages and panels |
| `package.json`  | The npm identity, and the `files` list that decides what ships in the tarball | npm, and `mdk add app` |

An app's settings are layered: the author's defaults under `config` in `mdk-app.yaml`, and each site's overrides under
`spec.apps[].config` in `mdk.yaml`, which the runtime [merges over the defaults][yaml-app-config] at boot.

[`mdk-app-demo`][demo-app] is a small example app you can read end to end: its manifest, its route table, and
one controller per route. It is not one of the [supported apps][supported-apps] `mdk onboard` offers, but
`mdk add app github:tetherto/mdk-app-demo` still installs it. It serves routes only, so the `ui/` half is the one part it does not show; `mdk create app`
scaffolds that.

## What's yours versus what's reused

Yours is the app package and nothing else. Kernel, the Gateway, the app runtime, and the Workers your routes read from are all
[reused unchanged][architecture]. The dashboard shell your UI mounts into is MDK's, or your own copy from `mdk create dashboard`.

A Worker Plugin is a separate thing you may also own: it integrates one device family, and
[the integration model][integration-model] covers how the two differ.

## What an app is not

- Not a stack: `mdk.yaml` is the operator's deployment unit, and it lists apps under `spec.apps` rather than being one
- Not a fork of Kernel or the Gateway: you never edit their source to build an app
- Not a Worker: a Worker speaks a device protocol downward to hardware; an app serves HTTP routes upward to people and agents
- Not loaded by default: a Gateway serves only the apps its stack declares, so installing a package is not the same as serving it

## Next steps

- Understand [the integration model][integration-model]: what a Worker Plugin and an app each get to do
- Understand [architecture][architecture]: how the pieces of a stack talk to each other
- Understand the [MDK App Toolkit][app-toolkit]: the layers a UI or headless consumer builds on
- [Build, publish, and install an app][build-an-app] from an empty repository
- Look up [the terms in this page][glossary]

## Links

[architecture]: architecture.md
<!-- docs@tether.io: architecture → concepts/architecture -->

[integration-model]: the-integration-model.md
<!-- docs@tether.io: integration-model → concepts/the-integration-model -->

[app-guide]: ../guides/gateway/apps.md
<!-- docs@tether.io: app-guide → guides/gateway/apps -->

[build-an-app]: ../guides/apps/build-an-app.md
<!-- docs@tether.io: build-an-app → guides/apps/build-an-app -->

[publish-app]: ../guides/apps/build-an-app.md#publish-the-package
<!-- docs@tether.io: publish-app → guides/apps/build-an-app#publish-the-package -->

[yaml-app-config]: ../reference/setup/mdk-yaml.md#how-specappsconfig-reaches-the-app
<!-- docs@tether.io: yaml-app-config → reference/setup/mdk-yaml#how-specappsconfig-reaches-the-app -->

[glossary]: ../reference/glossary.md
<!-- docs@tether.io: glossary → reference/glossary -->

[supported-apps]: ../reference/apps/supported-apps.md#availability
<!-- docs@tether.io: supported-apps → reference/apps/supported-apps#availability -->

[demo-app]: https://github.com/tetherto/mdk-app-demo
<!-- docs@tether.io: demo-app → https://github.com/tetherto/mdk-app-demo -->

[mdk-client]: ../../backend/core/client/README.md
<!-- docs@tether.io: mdk-client → https://github.com/tetherto/mdk/blob/v1.0.0/backend/core/client/README.md -->

[app-toolkit]: app-toolkit.md
<!-- docs@tether.io: app-toolkit → https://github.com/tetherto/mdk/blob/v1.0.0/docs/concepts/app-toolkit.md -->
