import type { ComponentPropsWithoutRef, JSX } from 'react'
import type { ExtraProps } from 'react-markdown'
import { use } from 'react'

import { AGENT_LABELS } from '../branding'
import { ImageOffIcon } from './icons'
import { InsideMarkdownLink } from './markdown-link-context'

export type MarkdownImageProps = ComponentPropsWithoutRef<'img'> & ExtraProps

/** Protocols worth offering as a link. Anything else is named but not linked. */
const LINKABLE = new Set(['http:', 'https:'])

/** Long enough for a path worth reading, short enough not to be a billboard. */
const MAX_SOURCE_CHARS = 64

type Destination = {
  /** What the operator is shown: a host, or the literal source when it is not a URL. */
  label: string
  /** Set only for a protocol the panel is willing to open in a new tab. */
  href: string | null
}

function clip(text: string): string {
  return text.length <= MAX_SOURCE_CHARS ? text : `${text.slice(0, MAX_SOURCE_CHARS - 1)}…`
}

/**
 * Where the image pointed, as briefly as it can be said.
 *
 * The host, not the whole URL: the payload of an exfiltration attempt lives in
 * the query string, and printing it inline would hand the transcript a line of
 * attacker-chosen text to impersonate the panel with. The full value stays in
 * `title`, where it is available on demand and cannot be mistaken for prose.
 *
 * Reads no browser globals, so a host rendering a saved transcript on the
 * server produces the markup the browser then hydrates. Resolving a relative
 * source against `location` would have differed between the two — a path on
 * the server, a host inside an `<a>` in the browser — and React would rebuild
 * the subtree. A relative source is shown as the path it was written as, which
 * is also the more useful reading: it is same-origin, so there is no third
 * party to name.
 */
function destination(src: string): Destination {
  const trimmed = src.trim()
  // `react-markdown`'s `urlTransform` blanks a protocol it will not allow, so an
  // empty source here is usually a `javascript:` or `data:` URL it already took
  // away — there is nothing left to name.
  if (trimmed.length === 0) return { label: AGENT_LABELS.imageNoSource, href: null }

  let url: URL
  try {
    // No base, deliberately: anything relative throws and is named as written.
    // That includes a protocol-relative `//host/x`, which is cross-origin in a
    // browser — shown as text, so still nothing to click and nothing fetched.
    url = new URL(trimmed)
  } catch {
    return { label: clip(trimmed), href: null }
  }

  if (!LINKABLE.has(url.protocol)) return { label: clip(trimmed), href: null }
  return { label: clip(url.host), href: url.href }
}

/**
 * An image in an answer, rendered as a placeholder that never loads.
 *
 * `![](https://somewhere/x)` in markdown is an `<img src>`, and an `<img src>`
 * is a GET the browser issues on its own, before the operator has read a word.
 * Everything in the model's context is attacker-reachable — device, container
 * and pool names, log lines, tool results — so text injected into any of them
 * can end an answer with an image whose URL carries whatever the model was just
 * looking at. The request leaves the operator's authenticated session and the
 * query string arrives at a server of the attacker's choosing. No approval, no
 * click, no trace in the transcript.
 *
 * Nothing in the agent contract emits images, so a blocked one is not a lost
 * feature — it is a signal, which is why this says what it suppressed and where
 * it pointed instead of dropping the node. Following it is then a deliberate
 * act, in a new tab, with no referrer.
 *
 * Only `src`, `alt` and `title` are read. Everything else `react-markdown`
 * attaches is dropped rather than spread, so no future hast property can
 * reintroduce a fetch through `srcSet`, `poster` or a `style` url().
 */
export const MarkdownImage = ({ src, alt, title }: MarkdownImageProps): JSX.Element => {
  const destinationIsLinked = use(InsideMarkdownLink)
  const { label, href } = destination(typeof src === 'string' ? src : '')
  const caption = alt?.trim() ?? ''
  // `[![alt](image)](page)` already put the whole placeholder inside an anchor,
  // and anchors do not nest. The image's own destination is then named as text,
  // which is also the more honest reading: the thing the operator would click is
  // the link the answer wrapped it in, not this.
  const linkTo = destinationIsLinked ? null : href

  return (
    <span className="mdk-agent-image">
      <span className="mdk-agent-image__head">
        <ImageOffIcon size={14} className="mdk-agent-image__icon" />
        {AGENT_LABELS.imageNotLoaded}
      </span>
      {caption ? <span className="mdk-agent-image__caption">{caption}</span> : null}
      <span className="mdk-agent-image__source" title={title ?? href ?? undefined}>
        {linkTo
          ? (
              <a href={linkTo} target="_blank" rel="noopener noreferrer nofollow">
                {label}
                <span aria-hidden="true"> ↗</span>
              </a>
            )
          : label}
      </span>
    </span>
  )
}
