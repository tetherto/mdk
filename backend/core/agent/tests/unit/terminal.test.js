import test from 'brittle'
import { terminalSafe, approvalLines } from '../../src/terminal.js'

test('terminalSafe strips ANSI escapes and control characters, keeps text', (t) => {
  t.is(terminalSafe('reboot \x1b[2K\x1b[1Gall miners\r\x07'), 'reboot [2K[1Gall miners')
  t.is(terminalSafe('a\tb\nc'), 'a\tb\nc', 'tab and newline are kept')
  t.is(terminalSafe('\u009b31m'), '31m', 'the C1 CSI is stripped too')
})

test('approvalLines shows every argument in full, one per line', (t) => {
  const pad = 'x'.repeat(200)
  const lines = approvalLines({ note: pad, ref: 'ALL', mode: { level: 'max' }, msg: 'one\ntwo' })
  t.alike(lines, [`note: ${pad}`, 'ref: ALL', 'mode: {"level":"max"}', 'msg: one\\ntwo'], 'nothing is cut short, and the target is visible')
  t.alike(approvalLines({}), ['(no arguments)'])
  t.alike(approvalLines({ '\x1b[8mhidden': 'v' }), ['[8mhidden: v'], 'keys are sanitised too')
})
