# CLI docs map

Every docs link the `mdk-deployment` Skill uses lives here, so a page that moves is a one-line change. Each link points at
the same release as the installed CLI. Flags are never listed here: read them from `mdk <command> --help`.

| Topic                                                  | Page                                                                                                       |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Install, update, or uninstall the CLI                  | [Install the CLI](../../../../../../docs/guides/cli/install.md)                                             |
| Node, npm, Git, and network requirements               | [Environment requirements](../../../../../../docs/reference/setup/environment.md#requirements)              |
| Why npm stays below 12                                 | [npm range](../../../../../../docs/reference/setup/environment.md#why-npm-stays-below-12)                   |
| Every `mdk` command and what it changes                | [CLI reference](../../../../../../docs/reference/command-line/cli.md)                                       |
| `mdk onboard`                                          | [Set up a project](../../../../../../docs/reference/command-line/cli.md#mdk-onboard)                        |
| `mdk add app`, `mdk add worker`                        | [Add a package](../../../../../../docs/reference/command-line/cli.md#mdk-add-app-source-and-mdk-add-worker-source) |
| `mdk remove app`                                       | [Remove an App](../../../../../../docs/reference/command-line/cli.md#mdk-remove-app-name)                    |
| `mdk run`, `--detach`, and the PM2 process it creates  | [Run the stack](../../../../../../docs/reference/command-line/cli.md#mdk-run-target-name)                    |
| `mdk stop`                                             | [Stop the stack](../../../../../../docs/reference/command-line/cli.md#mdk-stop)                             |
| `mdk restart`                                          | [Restart the stack](../../../../../../docs/reference/command-line/cli.md#mdk-restart)                       |
| `mdk status`, its JSON, and its exit codes             | [Check the stack](../../../../../../docs/reference/command-line/cli.md#mdk-status)                          |
| `mdk doctor`: environment and MDK package versions     | [Check the project](../../../../../../docs/reference/command-line/cli.md#mdk-doctor)                        |
| `mdk rbac`                                             | [Access policy commands](../../../../../../docs/reference/command-line/cli.md#mdk-rbac)                     |
| `mdk skill add`                                        | [Install the Skills](../../../../../../docs/reference/command-line/cli.md#mdk-skill-add)                    |
| Every block of `mdk.yaml`                              | [Stack file reference](../../../../../../docs/reference/setup/mdk-yaml.md)                                  |
| The minimal `mdk.yaml` and a first stack, step by step | [See an App serve your data](../../../../../../docs/tutorials/see-an-app-serve-data.md)                     |
| A site with several Workers                            | [Run a site](../../../../../../docs/tutorials/run-a-site.md)                                                |
| Published Workers, with repo and pinned commit         | [Supported Workers](../../../../../../backend/workers/docs/supported-workers.md)                            |
| The first user who can sign in                         | [Create the first operator](../../../../../../docs/guides/security/create-the-first-operator.md)            |
| No outbound UDP, or a stack that stays on one machine  | [Private DHT](../../../../../../docs/guides/deployment/private-dht.md)                                      |
| Several hosts                                          | [Deployment guides](../../../../../../docs/guides/deployment/index.md)                                      |
| Errors an App route answers (`401`, `403`, `503`)      | [Gateway errors](../../../../../../backend/core/gateway/docs/http-api.md#errors-on-every-app-route)         |
| What changed in a release                              | [Changelog](../../../../../../CHANGELOG.md)                                                                 |
