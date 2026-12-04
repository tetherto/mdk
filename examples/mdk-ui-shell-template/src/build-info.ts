/*
 * The running build's identity, from the `VITE_*` variables vite.config.ts
 * sets (see vite/build-info.ts). Each one may be missing, under Vitest or in a
 * build with no git, so every read falls back to `unknown`.
 */

const UNKNOWN = "unknown";
const SHORT_COMMIT_LENGTH = 7;

export interface BuildInfo {
  /** package.json version, e.g. `0.14`. */
  version: string;
  /** Full commit SHA the bundle was built from. */
  commit: string;
  /** First 7 characters of `commit`, or `unknown`. */
  shortCommit: string;
  branch: string;
  /** Build time as `YYYY-MM-DD HH:mm UTC`. */
  builtAt: string;
}

type BuildEnv = Partial<
  Record<
    | "VITE_APP_VERSION"
    | "VITE_GIT_BRANCH"
    | "VITE_GIT_COMMIT"
    | "VITE_BUILD_TIME",
    string
  >
>;

const orUnknown = (value: string | undefined): string =>
  value === undefined || value === "" ? UNKNOWN : value;

/** `2026-11-13T12:38:07.913Z` → `2026-11-13 12:38 UTC`. */
const formatBuildTime = (iso: string | undefined): string => {
  if (iso === undefined || iso === "") return UNKNOWN;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return UNKNOWN;
  return `${parsed.toISOString().slice(0, 16).replace("T", " ")} UTC`;
};

export const getBuildInfo = (env: BuildEnv = import.meta.env): BuildInfo => {
  const commit = orUnknown(env.VITE_GIT_COMMIT);
  return {
    version: orUnknown(env.VITE_APP_VERSION),
    commit,
    shortCommit:
      commit === UNKNOWN ? UNKNOWN : commit.slice(0, SHORT_COMMIT_LENGTH),
    branch: orUnknown(env.VITE_GIT_BRANCH),
    builtAt: formatBuildTime(env.VITE_BUILD_TIME),
  };
};

/** The one-line label in the user menu, e.g. `v0.13.1 · 05dea99`. */
export const formatVersionLabel = ({
  version,
  shortCommit,
}: BuildInfo): string =>
  shortCommit === UNKNOWN ? `v${version}` : `v${version} · ${shortCommit}`;
