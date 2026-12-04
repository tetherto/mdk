import type { JSX } from 'react'
import type { Components } from 'react-markdown'
import { memo } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { unwrapWholeAnswerFence } from '../core/markdown'
import { CodeBlock } from './code-block'
import { MarkdownImage } from './markdown-image'
import { MarkdownLink } from './markdown-link'
import { rehypeHighlightSubset } from './rehype-highlight-subset'

// Module scope, not inline: a fresh array each render makes react-markdown
// rebuild its processor for every streamed token.
const REMARK_PLUGINS = [remarkGfm]
const REHYPE_PLUGINS = [rehypeHighlightSubset]
/**
 * `img` is here for the same reason `rehype-raw` is not: it is the one element
 * GFM can emit that fetches a URL by itself. See `markdown-image.tsx`.
 */
const COMPONENTS: Components = { a: MarkdownLink, img: MarkdownImage, pre: CodeBlock }

export type MarkdownTextProps = {
  text: string
  /**
   * A turn still streaming renders as plain text. A half-written fence parses as
   * an unterminated code block, so markdown mid-stream flickers between layouts,
   * and re-parsing the whole answer on every token is wasted work either way.
   * Switch on when the turn finishes.
   */
  streaming?: boolean
}

/**
 * Renders an assistant answer.
 *
 * Raw HTML is deliberately not enabled — `react-markdown` ignores it unless
 * `rehype-raw` is added, which is what keeps untrusted model output from
 * injecting markup. Do not add `rehype-raw` here.
 *
 * That covers markup, not network access: markdown of its own emits one element
 * that fetches a URL unprompted, and `img` in {@link COMPONENTS} is what stops
 * it. Any component override added here must not restore a load — the answer is
 * attacker-reachable text, and a request it causes leaves the operator's
 * authenticated session carrying whatever the model put in the URL.
 *
 * Memoized: a live turn re-renders the transcript, and reparsing every settled
 * answer for each token of the current one is the panel's most expensive
 * avoidable work.
 */
const MarkdownTextView = ({ text, streaming = false }: MarkdownTextProps): JSX.Element => {
  if (streaming) {
    return <div className="mdk-agent-markdown mdk-agent-markdown--streaming">{text}</div>
  }

  return (
    <div className="mdk-agent-markdown">
      <Markdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={COMPONENTS}
      >
        {unwrapWholeAnswerFence(text)}
      </Markdown>
    </div>
  )
}

export const MarkdownText = memo(MarkdownTextView)
