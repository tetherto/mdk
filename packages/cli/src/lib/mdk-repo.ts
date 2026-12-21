import { pkg as cliPkg } from './pkg.js';

/** The public MDK repository: the UI shell template and the catalog workers come from it. */
export const MDK_REPO_URL = 'https://github.com/tetherto/mdk';

/**
 * This CLI's own release tag on the MDK repo, so a given CLI version fetches
 * the source it shipped with rather than whatever is on a mutable branch.
 */
export function mdkReleaseRef(): string {
  return `v${cliPkg.version}`;
}

/**
 * What a fetch of `mdkReleaseRef()` falls back to: between a release cut and
 * the mirror push, the tag is not published yet.
 */
export const MDK_FALLBACK_REF = 'main';
