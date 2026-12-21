# Stack lifecycle

`mdk run` runs the whole stack in one process: the Kernel, the Workers, and the Gateway, plus one supervised runtime per
App. `mdk run --detach` hands that process to PM2, so it keeps running after the terminal or the agent session ends, and PM2
restarts it after a crash. The [run reference](../../../../../../docs/reference/command-line/cli.md#mdk-run-target-name) names
the PM2 process, its config file, and its log.

## Find out what is running

`mdk status -o json` reads `stack.run`, whoever started the stack:

| `stack.run.mode` | Meaning                                         | Stop with  | Restart with                          |
| ---------------- | ----------------------------------------------- | ---------- | ------------------------------------- |
| `pm2`            | Started with `mdk run --detach`                 | `mdk stop` | `mdk restart`                         |
| `foreground`     | `mdk run` holds a terminal somewhere            | `mdk stop` | `mdk stop`, then `mdk run --detach`   |
| `stopped`        | Nothing runs                                    | Nothing    | `mdk run --detach`                    |

`stack.run.processes` lists each process with its PID and the components it holds. A stack started component by component
(`mdk run kernel`, `mdk run gateway`, `mdk run worker <name>`) shows one process per component, and `mdk stop` stops them all.

## Start

`mdk run --detach` exits `0` once the stack logs `Stack running.`, and `1` with the end of its log when the boot fails, so
there is nothing to poll. It refuses a stack that is already running under PM2: use `mdk restart`, or `mdk stop` first.
Without PM2 on the `PATH` it fails with the install command.

## Stop

`mdk stop` removes a detached stack from PM2, or signals a foreground `mdk run` through its run lock, then waits until the
Gateway port is free. Components stop in reverse boot order. Confirm with `mdk status`, which exits `5` once nothing runs.
`mdk run dashboard` holds no run lock, so `mdk stop` leaves it running: stop it in its own terminal.

A process PM2 owns but does not list (PM2 not on this `PATH`, or the PM2 daemon not answering) is left running, and
`mdk stop` prints the `pm2` command that stops it. Show that command to the operator; do not run it yourself.

## Restart

`mdk restart` restarts a detached stack with the same Workers and Apps. Run it after `mdk add` or a code change, so the stack
picks the change up. A foreground stack has no restart: `mdk stop`, then `mdk run --detach`.

## Windows

`mdk run --detach`, `mdk stop`, and `mdk restart` work on Windows, and PM2 stops the stack gracefully there. A foreground
`mdk run` on Windows does not stop gracefully from another terminal, so start it with `--detach`.

## Logs

The detached stack logs to `.mdk/logs/<process>.log`, appended, with a timestamp on each line. Read it to quote an error; never
edit or delete it.

## Reboots

PM2 does not bring the stack back after a reboot unless the machine's PM2 is set up to, which is out of scope for this Skill.
After a reboot, `mdk status` reports `stopped`: start it again with `mdk run --detach`.
