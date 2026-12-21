import type { JSX } from 'react'

export type SuggestionsProps = {
  /** The questions to offer. Nothing renders when this is empty. */
  prompts?: readonly string[]
  /** Sends one as the operator's own message. Without it, nothing renders. */
  onPick?: (prompt: string) => void
  /** True while a turn is running, matching the composer. */
  disabled?: boolean
}

/**
 * The questions offered in the empty transcript, each sent as if the operator
 * had typed it.
 *
 * An agent's tools come from whichever MCP server it is pointed at, so what it
 * can answer is not knowable from here and the panel cannot guess. The host
 * knows, and on a site where the operator did not configure the agent — a
 * public demo, a shared NOC screen, anyone's first week — the gap between
 * "Ask about your fleet" and knowing which six things it can actually answer
 * is the whole difference between the panel being used and being closed again.
 *
 * Shown only in the empty state, so they never compete with a transcript, and
 * never without `onPick`: a prompt that cannot be sent is worse than no prompt.
 *
 * A list rather than a row of bare buttons, so a screen reader announces how
 * many there are before reading them.
 */
export const Suggestions = ({ prompts, onPick, disabled = false }: SuggestionsProps): JSX.Element | null => {
  if (!onPick || !prompts?.length) return null

  return (
    <ul className="mdk-agent-suggestions" aria-label="Suggested questions">
      {prompts.map((prompt) => (
        <li key={prompt} className="mdk-agent-suggestions__item">
          <button
            type="button"
            className="mdk-agent-suggestions__button"
            disabled={disabled}
            onClick={() => onPick(prompt)}
          >
            {prompt}
          </button>
        </li>
      ))}
    </ul>
  )
}
