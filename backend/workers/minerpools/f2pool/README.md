# @tetherto/mdk-worker-f2pool

MDK Worker for the F2Pool Bitcoin mining pool. Fetches hashrate, worker stats, and earnings via the F2Pool REST API.

## Install

> [!NOTE]
> `@tetherto/mdk-worker-f2pool` is not on npm. In an MDK project, `mdk onboard` installs it. To run it on its own, clone the MDK
> repository and install from its root:

```bash
git clone https://github.com/tetherto/mdk.git
cd mdk && npm install
```

npm workspaces link `@tetherto/mdk-worker-f2pool` into `node_modules`, so the `require` in the usage example
below resolves with no further step. The [Worker install pattern](../../docs/install-pattern.md) describes
what every Worker package ships and how to run one.

## Usage

The package is a directory-loaded Worker Plugin: [`mdk-contract.json`](mdk-contract.json) at its root plus the
handler files under `src/`, hosted by `WorkerRuntimeV2`. The pool is one logical device whose options name the
accounts to poll. Declare it under `spec.workers` in `mdk.yaml` and `mdk run` boots it, against the mock pool API
when `mock: true` is set:

```yaml
spec:
  workers:
    - name: f2pool
      package: '@tetherto/mdk-worker-f2pool'
      env:
        F2POOL_API_SECRET: ${F2POOL_API_SECRET}
      config:
        mock: true                       # start mock/server.js on the device's port (dev only)
        devices:
          - id: f2pool
            opts: { accounts: [my-f2pool-account], port: 18000 }
```

Add `F2POOL_API_SECRET` to the project's `.env`, quoted as
[writing a value in `.env`](../../../../docs/reference/setup/environment.md#write-a-value-in-env) describes. Against the
mock, its value is `secret-key`:

```text
F2POOL_API_SECRET='secret-key'
```

In your own Node.js process, point `WorkerRuntimeV2` at the package directory with the same device:

```js
const path = require('path')
const { getKernel, dhtFromProject } = require('@tetherto/mdk-core')
const { WorkerRuntimeV2 } = require('@tetherto/mdk-worker')

const kernel = await getKernel()

const runtime = new WorkerRuntimeV2(path.dirname(require.resolve('@tetherto/mdk-worker-f2pool/package.json')), {
  workerId: 'f2pool-site-1',
  storeDir: './store/f2pool-site-1',
  allowedKeys: [kernel.getClientPublicKey()],
  env: { F2POOL_API_SECRET: process.env.F2POOL_API_SECRET },
  devices: [{ deviceId: 'f2pool-site-1', config: { accounts: ['my-f2pool-account'] } }],
  ...dhtFromProject(projectDir)
})
await runtime.start()
await kernel.registerWorker(runtime.getPublicKey())
```

`dhtFromProject` joins the DHT the rest of the stack is on, reading what `mdk run` resolved from `spec.network.dht`. It returns
`{}` on the public HyperDHT, so it is safe to spread either way. A host that leaves it out always joins the public network, and
on a stack running a private bootstrap the Kernel then never reaches this Worker — its pool data stays missing while every
other component looks healthy. See the [private DHT guide](../../../../docs/guides/deployment/private-dht.md).

`allowedKeys` lists the RPC callers the Worker accepts. The Worker refuses to start without it
(`ERR_WORKER_ALLOWED_KEYS_REQUIRED`), so pass the Kernel's client key.

### Pool manager without the runtime

The package root exports no boot function and no plugin module, only `F2_POOL`: the scheduler-driven pool manager, for
a host that drives the pool without the runtime. It extends the device kit's
[`PoolService`](../../../core/mdk-worker/README.md#device-kit-tethertomdk-workerkit):

```js
const { F2_POOL } = require('@tetherto/mdk-worker-f2pool')
```

Run by its scheduler, the manager logs a failed F2Pool API call to stderr, with a timestamp and the error, instead of
throwing it:

| Logged code                        | Fires when                       | Effect on the data        |
| ---------------------------------- | -------------------------------- | ------------------------- |
| `ERR_DATA_FETCH`                   | Logged by `PoolService`, not this manager, for a failure no other code catches: a balance or hashrate call, or a store write | A failed call leaves every account on the previous run's stats. A failed write loses its record, see [Failed store writes](#failed-store-writes) |
| `ERR_WORKERS_FETCH <account>`      | The account's worker list call fails  | That account's workers are missing from this run's worker list and worker count   |
| `ERR_TRANSACTIONS_FETCH <account>` | The account's daily revenue call fails | That account's revenue rows are missing from that day's stored transactions. The daily run does not retry |
| `ERR_BALANCES_FETCH`               | A month's revenue call fails for an account. The log line does not name the account | The month's balance reads `0`, the same as a real zero, until the next fetch |

#### Failed store writes

A failed write leaves the stats alone. It loses the record it was writing: the worker count or stats snapshot in the
5-minute run, or the day's transactions or workers snapshot in the daily run. The rest of that run's writes are skipped.

### Device options

`devices[].opts` in `mdk.yaml`, or the device's `config` in the host:

| Field       | Required | Description                                                                               |
| ----------- | -------- | ----------------------------------------------------------------------------------------- |
| `accounts`  | Yes      | F2Pool mining user names to poll                                                          |
| `apiUrl`    | No       | F2Pool API base URL. Defaults to `https://api.f2pool.com`, or `http://<host>:<port>` when `port` is set on a loopback `host`. A `port` on any other `host` needs an explicit `apiUrl` |
| `port`      | No       | With `mock: true`, the port the mock pool API listens on; also the default `apiUrl` host port |
| `host`      | No       | Host of the `http://<host>:<port>` default `apiUrl`; it must be loopback. Defaults to `127.0.0.1`. `address` is accepted as an alias |
| `apiSecret` | No       | Sent as the `F2P-API-SECRET` header when `F2POOL_API_SECRET` is not in the worker `env`  |

`accounts`, `apiUrl` and `apiSecret` can also sit in the worker-level `config` block.

## Telemetry

The stats and worker list are read from the pool once per poll sweep and shared by every channel of it; a pool
that cannot be reached fails the channel with `ERR_POOL_API` instead of answering from a cache. The client waits a
second between API calls to respect F2Pool's rate limit.

| Field                | Unit  | Description                                                                 |
| -------------------- | ----- | --------------------------------------------------------------------------- |
| `hashrate`           | H/s   | Latest pool-side hashrate across configured accounts                        |
| `workers_online`     | count | Miners currently known to the pool                                          |
| `balance`            | BTC   | Total income balance across accounts                                        |
| `estimated_earnings` | BTC   | Estimated income for the current day across accounts                        |
| `transactions`       |       | Earnings rows for a range, fetched from the pool in one call per account    |

`transactions` takes these query parameters on a `telemetry.pull`:

| Parameter    | Required | Description                                                             |
| ------------ | -------- | ----------------------------------------------------------------------- |
| `start`      | No       | Range start in ms. Without `start` and `end`, the rows that arrived since the last pull without a range (from UTC midnight, on the first such pull after the Worker starts) |
| `end`        | No       | Range end in ms  |
| `aggrHourly` | No       | `true` returns one `{ ts, revenue }` row per hour, the range total spread evenly |

Each row is an F2Pool revenue transaction with `username`, `ts` (ms), `changed_balance` (BTC) and `mining_extra`,
whose `pps` and `tx_fee` fields give the block subsidy versus transaction fee split of the payout.

A pull without a range moves its start point forward only when the runtime keeps the result. A read cut off by
`telemetryTimeoutMs` or by the Worker stopping leaves it where it was, so the next pull reads those rows again.

The Worker Runtime polls every field above every 300 s (`telemetryPollIntervalMs` in `mdk-contract.json`) and stores the series,
so a fleet read through `mdkClient.pullSnapshot()` or `mdkClient.pullAggregate()` costs no device call. An operator overrides the
interval per instance in `mdk.yaml` under `spec.workers[].config` (`null` turns polling off).

The contract also sets `telemetryTimeoutMs` to 120000, the Worker runtime's [limit on one read of the pool](../../../core/mdk-worker/README.md#device-read-time-limit):
the client spaces its API calls 1 s apart and makes four per account, so a healthy sweep takes longer than the runtime's 8 s
default. A live read through the Kernel still has to answer within 10 s.

## Protocol

Uses the F2Pool REST API over HTTPS. Authenticated with an API secret in the request headers.

## Health

**States:** `OK`, `DEGRADED`, `OFFLINE`

## Mock server

Run the mock standalone (f2pool has no model `type`):

```bash
npm run mock
```

Programmatic:

```js
const f2poolMock = require('@tetherto/mdk-worker-f2pool/mock/server')
f2poolMock.createServer({ port: 18000, host: '127.0.0.1', accounts: ['my-f2pool-account'] })
```

The mock accepts the API secret `secret-key`.

## Errors

| Code                      | Fires when                              | Fix                         |
| ------------------------- | --------------------------------------- | --------------------------- |
| `ERR_ACCOUNTS_REQUIRED`   | The device is declared without a non-empty `accounts` list | List the F2Pool mining user names |
| `ERR_API_SECRET_REQUIRED` | Neither `F2POOL_API_SECRET` in the Worker's environment nor `apiSecret` is set | Set `F2POOL_API_SECRET` |
| `ERR_API_URL_INSECURE`    | The device names a `port` but no `apiUrl`, on a `host` that is not loopback, so the plain HTTP URL built from them would send the API secret unencrypted | Set `apiUrl`, or point `host` at `127.0.0.1` for the local mock |
| `ERR_POOL_API`            | The F2Pool API call fails, times out or returns a non-2xx status | Check the secret, `apiUrl` and outbound HTTPS connectivity |
| `ERR_START_INVALID`       | `transactions` is pulled with `end` but no `start`  | Pass both bounds, or neither for the rows since the last pull without a range (from UTC midnight, on the first such pull after the Worker starts) |
| `ERR_END_INVALID`         | `transactions` is pulled with `start` but no `end`  | Pass both bounds, or neither for the rows since the last pull without a range (from UTC midnight, on the first such pull after the Worker starts) |
| `ERR_RANGE_INVALID`       | `start` or `end` is not a finite number of ms, or `start` is after `end` | Pass a valid range |

## Testing

```bash
cd backend/workers/minerpools/f2pool
npm test
```
