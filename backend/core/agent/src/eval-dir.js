import os from 'node:os'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_EVAL_DIR = fileURLToPath(new URL('../eval/', import.meta.url))

/**
 * Where `--eval` writes its ledger and run files, and where eval/analyse.mjs reads them.
 *
 * MDK_EVAL_DIR wins. Otherwise the package's own eval/ directory, as long as the package is a
 * source checkout; an installed package (under node_modules) is not written into, since it may
 * be read-only, is replaced on upgrade and is shared by every user of that install, so its runs
 * go to the user's data directory instead ($XDG_DATA_HOME/mdk-agent/eval, by default
 * ~/.local/share/mdk-agent/eval).
 */
export function evalDir (env = process.env, packageEvalDir = PACKAGE_EVAL_DIR) {
  if (env.MDK_EVAL_DIR) return resolve(env.MDK_EVAL_DIR)
  if (!packageEvalDir.split(sep).includes('node_modules')) return packageEvalDir
  const dataHome = env.XDG_DATA_HOME ? resolve(env.XDG_DATA_HOME) : join(os.homedir(), '.local', 'share')
  return join(dataHome, 'mdk-agent', 'eval')
}
