import test from 'brittle'
import os from 'node:os'
import { join, resolve, sep } from 'node:path'
import { evalDir } from '../../src/eval-dir.js'

test('evalDir: MDK_EVAL_DIR wins, a checkout keeps its eval/, an install never writes into node_modules', (t) => {
  const checkout = join(sep, 'src', 'mdk', 'backend', 'core', 'agent', 'eval') + sep
  const installed = join(sep, 'app', 'node_modules', '@tetherto', 'mdk-agent', 'eval') + sep

  t.is(evalDir({ MDK_EVAL_DIR: 'runs' }, installed), resolve('runs'))
  t.is(evalDir({}, checkout), checkout)
  t.is(evalDir({ XDG_DATA_HOME: '/data' }, installed), join(resolve('/data'), 'mdk-agent', 'eval'))
  t.is(evalDir({}, installed), join(os.homedir(), '.local', 'share', 'mdk-agent', 'eval'))
})
