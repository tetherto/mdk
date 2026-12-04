// What the CLI prints from model output and tool calls. Tool names, arguments and results come
// from the model (and through it, from anything in its context), so before they reach a
// terminal every control character is removed: an ANSI escape could recolour, overwrite or hide
// part of an approval prompt, and a carriage return could rewrite the line the operator reads.

// C0 and C1 control characters (ESC, CR, BEL, ...) apart from tab and newline, plus DEL.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g // eslint-disable-line no-control-regex

export function terminalSafe (value) {
  return String(value).replace(CONTROL, '')
}

/**
 * The arguments of a call awaiting approval, one `key: value` line each, nothing cut short:
 * the operator approves what this shows. Nested values are JSON. Keys and values are made
 * terminal-safe, and newlines inside a value are shown as `\n` so one argument stays one line.
 */
export function approvalLines (args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return [terminalSafe(JSON.stringify(args))]
  const keys = Object.keys(args)
  if (!keys.length) return ['(no arguments)']
  return keys.map((key) => {
    const value = args[key]
    const shown = typeof value === 'string' ? value : JSON.stringify(value)
    return `${terminalSafe(key)}: ${terminalSafe(String(shown).replace(/\r?\n/g, '\\n'))}`
  })
}
