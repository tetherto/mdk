/**
 * Prop-type text the registry generator writes for the docs props tables.
 * A top-level `| undefined` on an optional prop is dropped (the Status column
 * already says "Optional"); everywhere else `undefined` is part of the type
 * and must survive, e.g. a function's return type or a required prop that
 * accepts `undefined` as a value.
 */
import { Project } from 'ts-morph'
import { describe, expect, it } from 'vitest'

import { propsFromType } from '../../../scripts/generate-registry.mts'

const SOURCE = `
type Face = { label: string }
export type Props = {
  faceOf: (socket: number) => Face | undefined
  choice: 'on' | 'off' | undefined
  commandsEnabled: boolean | undefined
  optionalText?: string
  optionalMode?: 'a' | 'b'
  optionalFaceOf?: (socket: number) => Face | undefined
  optionalBoth?: ((a: number) => void) & ((b: string) => void)
  optionalEither?: ((a: number) => void) | ((b: string) => void)
}
`

const typesByName = (): Record<string, { type: string; required: boolean }> => {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { strict: true },
  })
  const file = project.createSourceFile('/virtual/props.ts', SOURCE)
  const props = propsFromType(file.getTypeAliasOrThrow('Props').getType())
  return Object.fromEntries(props.map((p) => [p.name, { type: p.type, required: p.required }]))
}

describe('generate-registry prop types', () => {
  const props = typesByName()

  it('keeps `| undefined` in a function return type', () => {
    expect(props.faceOf).toEqual({ type: '(socket: number) => Face | undefined', required: true })
  })

  it('keeps `| undefined` on a required prop that accepts it', () => {
    expect(props.choice).toEqual({ type: '"on" | "off" | undefined', required: true })
    expect(props.commandsEnabled).toEqual({ type: 'boolean | undefined', required: true })
  })

  it('drops the top-level `| undefined` of an optional prop', () => {
    expect(props.optionalText).toEqual({ type: 'string', required: false })
    expect(props.optionalMode).toEqual({ type: '"a" | "b"', required: false })
  })

  it('keeps a nested `| undefined` on an optional function prop', () => {
    expect(props.optionalFaceOf?.type).toBe('(socket: number) => Face | undefined')
  })

  it('drops only a bracket pair that wraps the whole type', () => {
    expect(props.optionalBoth?.type).toBe('((a: number) => void) & ((b: string) => void)')
    expect(props.optionalEither?.type).toBe('((a: number) => void) | ((b: string) => void)')
  })
})
