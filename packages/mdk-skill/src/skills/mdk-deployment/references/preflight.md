# Preflight checks

[`scripts/preflight.mjs`](../scripts/preflight.mjs) checks the machine before the CLI is installed or a stack starts. It is
read-only, prints JSON, and exits `1` when a required check fails. Once the CLI is installed, `mdk status` runs the
authoritative environment checks: it exits `4` when Node, npm, `mdk.yaml`, or the installed packages fail, and reports Git
and PM2 without failing on them.

```bash
node <this-skill>/scripts/preflight.mjs --dir <project>
```

`node <this-skill>/scripts/preflight.mjs --dir <project> --offline` skips the network checks and the registry lookup.
Commands run from `--dir` (or its nearest existing parent if not created yet) so project `.npmrc` settings apply.

| Check     | Required | How it is detected                                                                  | Fix                                                                       |
| --------- | -------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `node`    | Yes      | `process.version` against the CLI's `engines.node`, read from the installed CLI or the registry | Install a Node.js release in range. A machine with no Node cannot run the script: report that, with the [requirements](../../../../../../docs/reference/setup/environment.md#requirements) |
| `npm`     | Yes      | `npm --version` against the CLI's `engines.npm` (if neither an installed CLI nor the registry entry declares `engines.npm`, `wanted` is `null` and only npm presence is checked; still keep npm `< 12`) | Install npm in range. The [npm range](../../../../../../docs/reference/setup/environment.md#why-npm-stays-below-12) explains why |
| `git`     | Yes      | `git --version`                                                                     | Install Git: `mdk onboard` and `mdk add` fetch GitHub sources with it     |
| `pm2`     | No       | `pm2` on the `PATH`, version from its `package.json`. Never runs `pm2`, which starts its daemon | Needed only by `mdk run --detach` and `mdk restart`. Ask, then `npm install -g pm2` |
| `mdk`     | No       | `mdk --version`                                                                     | `npm install -g @tetherto/mdk-cli`, after asking                          |
| `network` | Yes      | `npm ping`, and `git ls-remote` to GitHub, so a proxy set for npm or Git counts      | Allow outbound HTTPS, or set the proxy for npm and Git. Report what was left half installed, if anything |
| `port`    | No       | A TCP connection to the Gateway port in `mdk.yaml`, when the file exists            | Run `mdk status` first: if this stack holds the port, it is running. Otherwise free the port or change `spec.gateway.port`, after asking |

The script does not check outbound UDP to the HyperDHT bootstrap nodes. A machine that blocks it starts the Kernel and Gateway,
but no Worker registers: the [troubleshooting reference](troubleshooting.md) covers the symptoms and the fix.
