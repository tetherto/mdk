import { createContext } from 'react'

/**
 * True while rendering inside a markdown link.
 *
 * `[![chart](a)](b)` is valid markdown, and it reaches the renderer as an image
 * nested in a link. Both overrides would then emit an `<a>`, which is markup no
 * parser accepts: a server-rendered host repairs it by lifting the inner anchor
 * out, so the DOM React hydrates against is not the one it rendered, and the two
 * anchors are competing click targets in the meantime.
 *
 * The image placeholder reads this and names its destination as plain text when
 * the answer already wrapped it in a link.
 */
export const InsideMarkdownLink = createContext(false)
