/**
 * Preloaded (`NODE_OPTIONS=--import`) into every Node process of the dashboard's
 * `npm run dev` chain on Windows, where nothing else can stop it once the CLI is
 * gone: `kill`, `taskkill /F` and `Stop-Process` all end the CLI with
 * TerminateProcess, so its shutdown never runs, and Windows does not end a
 * process's children with it. Each process here exits once the CLI that started
 * it no longer exists, so Vite never outlives it holding its port.
 *
 * Kept free of imports and of syntax type stripping cannot erase, so it also
 * loads as-is from `src/` when the CLI runs from source.
 */

// Set by runDashboard (GUARD_PARENT_PID_ENV in dashboard.ts) to the CLI's pid.
const parent = Number(process.env.MDK_DASHBOARD_PARENT_PID);
if (Number.isInteger(parent) && parent > 0) {
  setInterval(() => {
    try {
      // Signal 0 only probes; it throws once the process is gone.
      process.kill(parent, 0);
    } catch {
      process.exit(0);
    }
  }, 1000).unref();
}

export {};
