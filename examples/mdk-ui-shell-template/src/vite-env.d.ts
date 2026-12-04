/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** See `src/constants/env.ts`. `VITE_API_BASE_URL` is the deprecated alias. */
  readonly VITE_MDK_API_URL: string
  readonly VITE_API_BASE_URL: string
  readonly VITE_OAUTH_BASE_URL: string
  readonly VITE_AUTH_BYPASS?: string
  /** `password` or `oauth`; see `src/constants/env.ts`. */
  readonly VITE_AUTH_MODE?: string
  /** `true` mounts the co-pilot without the agent app listed; see `src/constants/env.ts`. */
  readonly VITE_AGENT_COPILOT?: string
  /** Build identity for the user menu, set by vite.config.ts; see `vite/build-info.ts`. */
  readonly VITE_APP_VERSION?: string
  readonly VITE_GIT_BRANCH?: string
  readonly VITE_GIT_COMMIT?: string
  readonly VITE_BUILD_TIME?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
