import type { HostPath } from './paths.js';

/**
 * Git checkouts that have no dev container at all.
 *
 * OFF BY DEFAULT, and that is the design rather than a caution. boxwarden is a
 * list of dev containers; a home directory holds far more plain checkouts than
 * containerised ones, and listing them unasked would bury the thing the app is
 * for. So the walk only collects these when the user has turned it on, and they
 * get a screen of their own rather than a place in the container list.
 *
 * A repository here is a folder holding a `.git` entry and no dev container
 * config. That is the whole definition: a folder that has BOTH is a dev
 * container project and is listed as one, never twice.
 *
 * What can be done with one is deliberately the host-side subset of a card:
 * open the folder in the editor, open a terminal in it, run a global command
 * in that terminal, and read its branch. Everything else on a card is about a
 * container, and there is none.
 *
 * Pure. The walk that finds them is src/main/projects/scan.ts.
 */

/**
 * A repository's identity is its folder, verbatim.
 *
 * It cannot collide with a `ProjectId`, which is a path to a FILE, and that
 * matters: `openProject` resolves either kind of id against the main process's
 * own last scan.
 */
export type RepositoryId = string & { readonly __brand: 'RepositoryId' };

export function asRepositoryId(folderPath: string): RepositoryId {
  return folderPath as RepositoryId;
}

export interface GitRepository {
  readonly id: RepositoryId;
  /** The folder's basename. A plain checkout has no config to take a name from. */
  readonly name: string;
  readonly folder: HostPath;
  /** Which scan root this was found under. */
  readonly root: string;
}

/** What marks a folder as a checkout. A directory, or a FILE for a worktree or submodule. */
export const GIT_ENTRY = '.git';

/**
 * Read the persisted opt-in. Anything but a literal `true` is off, so a
 * hand-edited or damaged file can only ever turn the feature OFF.
 */
export function parsePlainRepositories(value: unknown): boolean {
  return value === true;
}

/** Alphabetical by name, then by folder, so two checkouts called `api` keep their order. */
export function sortRepositories(repositories: readonly GitRepository[]): readonly GitRepository[] {
  return [...repositories].sort(
    (a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id),
  );
}
