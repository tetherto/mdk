# Repro: declining a permission prompt uninstalled a package another add had claimed

Two terminals, because the race needs one `mdk add app` holding its permission
decision while a second one finishes. There is no script for it: the automated
version has to stub `npm`, and at that point it is the unit test in
`tests/lib/add-package.test.ts` ("keeps the package when another add listed an
app for it while the prompt was open").

**`mdk add app` installs from npm or GitHub only.** `parseSource` refuses a
local path, a `file:` spec and a tarball before anything is installed, and apps
have no `--path` flag the way workers do. So the package has to come from a
registry, and the shortest way to get one is a local
[verdaccio](https://verdaccio.org).

## 1. A registry

```bash
mkdir -p /tmp/vd/storage && cd /tmp/vd
npm install verdaccio --no-save
cat > /tmp/vd/config.yaml <<'YAML'
storage: /tmp/vd/storage
auth:
  htpasswd: { file: /tmp/vd/htpasswd, max_users: 1000 }
uplinks: {}
packages:
  '**': { access: $all, publish: $all, unpublish: $all }
log: { type: stdout, format: pretty, level: warn }
YAML
./node_modules/.bin/verdaccio --config /tmp/vd/config.yaml --listen 127.0.0.1:4873 &
```

Two settings matter. `max_users: 1000`, because verdaccio reads the default `-1`
as "registration disabled" and `npm publish` then fails with `ENEEDAUTH` however
the package is configured. And an explicit `127.0.0.1`, because this registry
grants `publish` and `unpublish` to `$all`: left on every interface, anyone who
can reach the port can publish or delete in it. Naming the address also avoids
verdaccio's default `localhost`, which can resolve to `::1` alone while npm
dials `127.0.0.1` and gets `ECONNREFUSED`.

```bash
TOKEN=$(curl -s -XPUT -H 'Content-Type: application/json' \
  -d '{"name":"qa","password":"qaqaqa12","type":"user"}' \
  http://127.0.0.1:4873/-/user/org.couchdb.user:qa | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
```

## 2. An app that asks for high-risk access

```bash
mkdir -p /tmp/repro-pkg
mdk create app tuner --org your-org --flat --dir /tmp/repro-pkg --no-install
```

`--flat` scaffolds the package as its own repo root rather than into a project.
Then make it ask for something high-risk, which is what makes `mdk add app`
stop and ask — edit `permissions` in `/tmp/repro-pkg/mdk-app.yaml`:

```yaml
permissions: [{ resources: [policy], verbs: [write] }]
```

The scaffold is marked `private`, so drop that field before publishing:

```bash
cd /tmp/repro-pkg
node -e 'const f="package.json",p=require("./"+f);delete p.private;require("fs").writeFileSync(f,JSON.stringify(p,null,2)+"\n")'
printf '//127.0.0.1:4873/:_authToken=%s\n' "$TOKEN" > .npmrc
npm publish --registry http://127.0.0.1:4873
```

## 3. A project pointed at it

```bash
mkdir -p /tmp/repro && cd /tmp/repro
printf 'apiVersion: mdk/v1\nkind: Stack\nmetadata:\n  name: my-stack\nspec:\n  apps: []\n  workers: []\n' > mdk.yaml
printf '@your-org:registry=http://127.0.0.1:4873\n//127.0.0.1:4873/:_authToken=%s\n' "$TOKEN" > .npmrc
```

## 4. The race

**Terminal A** — installs, then stops on the high-risk prompt. Leave it:

```bash
mdk add app @your-org/tuner --dir /tmp/repro
```

**Terminal B** — while A waits, the same package, accepted, runs to the end:

```bash
mdk add app @your-org/tuner --accept-permissions --dir /tmp/repro
```

**Terminal A** — answer `n`.

**Terminal A has to be a terminal, or a pty.** `mdk add app` only passes a
confirm callback when `process.stdin.isTTY` (`commands/add.ts`), so with piped
input A never asks: it refuses on the spot, without ever letting go of the edit
lock, and B has no window to finish in. Driving it from a script therefore needs
a pty, which is what `script` gives:

```bash
mkfifo /tmp/in.fifo
script -q -c "mdk add app @your-org/tuner --dir /tmp/repro" /dev/null < /tmp/in.fifo &
exec 3> /tmp/in.fifo          # hold it open so A keeps waiting
#   ... run terminal B now ...
printf 'n\n' >&3; exec 3>&-   # then decline
```

## What to look for

```bash
cd /tmp/repro
node -p "require('./package.json').dependencies"
grep -A2 'apps:' mdk.yaml
ls -d node_modules/@your-org/tuner
```

| | Before the fix | After |
| --- | --- | --- |
| `dependencies` | `{}` | `{ '@your-org/tuner': '0.1.0' }` |
| `mdk.yaml` | still lists B's `tuner` app | still lists B's `tuner` app |
| `node_modules/@your-org/tuner` | gone | present |

Before the fix, B's app is left in `mdk.yaml` pointing at a package that is no
longer installed. The rollback is deliberately narrow — `undoOwnInstall` already
existed so that restoring a snapshot would not wipe a concurrent add's *other*
dependencies. What it did not do was check whether anything had come to depend
on the package it was about to drop.

## Tearing it down

```bash
kill %1                 # the verdaccio started above
rm -rf /tmp/vd /tmp/repro /tmp/repro-pkg
```
