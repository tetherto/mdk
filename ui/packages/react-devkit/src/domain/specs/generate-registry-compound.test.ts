/**
 * A compound component (`Object.assign(Root, { Slot }) as Compound`, as `Card`
 * is built) is resolved through to its root, so it reaches the registry with
 * the root's JSDoc and props instead of being dropped.
 */
import { Project } from 'ts-morph'
import { describe, expect, it } from 'vitest'

import { buildComponentMeta, resolveComponent } from '../../../scripts/generate-registry.mts'

const SOURCE = `
declare function forwardRef<R, P>(render: (props: P, ref: R) => unknown): (props: P) => unknown
export type CardProps = { className?: string; onClick?: () => void }
const CardHeader = (props: { className?: string }) => null

/**
 * Card component with optional header, body, and footer.
 *
 * @category layout
 * @domain generic
 * @tier agent-ready
 */
const CardRoot = forwardRef<HTMLDivElement, CardProps>(({ className, onClick }: CardProps, ref) => null)

export type CardComponent = typeof CardRoot & { Header: typeof CardHeader }

export const Card = Object.assign(CardRoot, {
  Header: CardHeader,
}) as CardComponent
`

describe('generate-registry compound components', () => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } })
  const file = project.createSourceFile('/virtual/card.tsx', SOURCE)
  const declaration = file.getVariableDeclarationOrThrow('Card')

  it('resolves `Object.assign(Root, …) as Compound` through to the root', () => {
    const resolved = resolveComponent('Card', declaration, file)
    expect(resolved).not.toBeNull()
  })

  it("takes the root's JSDoc tags and props", () => {
    const resolved = resolveComponent('Card', declaration, file)
    if (!resolved) throw new Error('Card did not resolve')
    const meta = buildComponentMeta(resolved)
    expect(meta.name).toBe('Card')
    expect(meta.category).toBe('layout')
    expect(meta.tier).toBe('agent-ready')
    expect(meta.description).toMatch(/^Card component with optional header/)
    expect(meta.props.map((p) => p.name)).toEqual(expect.arrayContaining(['className', 'onClick']))
  })
})
