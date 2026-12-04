// The coding agents the eval can run: the clients `mdk skill add` installs Skills for. Each adapter exports
// version(), start(opts) and summarize(transcriptText).
import * as claude from './claude.mjs'

export const AGENTS = { claude }
