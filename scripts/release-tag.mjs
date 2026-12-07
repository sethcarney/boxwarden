#!/usr/bin/env node
/**
 * Decides whether a push to main should become a release, and which tag it
 * would be. The shell of .github/workflows/tag-release.yml.
 *
 * The rule is one sentence: **a version in package.json that has no tag yet is
 * a release waiting to happen.** That is why the workflow can trigger on any
 * change to package.json rather than on a diff of the version field: a
 * dependency bump touches the file and leaves the version alone, the tag for
 * that version already exists, and the answer is "nothing to do". No comparing
 * against the previous commit, which a squash, a revert or a force-push would
 * each get wrong in a different way.
 *
 * The version is judged by the same checks the release itself runs
 * (check-release-version.mjs), BEFORE a tag exists. A tag is the one thing in
 * this pipeline that cannot be taken back, so an invalid version or the 0.0.0
 * placeholder fails here, in seconds, with nothing created.
 *
 * Usage, in the workflow:
 *   node scripts/release-tag.mjs      # reads the tag listing at RELEASE_TAGS_FILE
 *
 * It only DECIDES. Creating the tag and starting the release are steps in the
 * workflow, so the two writes are visible in the YAML beside the permissions
 * that allow them.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { checkReleaseVersion } from './check-release-version.mjs';

/**
 * The pure core.
 *
 * `tagExists` is a fact the shell looked up; this never guesses it. The three
 * answers are kept apart because they mean three different things to the run:
 * `release` creates a tag, `skip` is a green no-op, `refuse` is a red one.
 *
 * @param {{ version: unknown, tagExists: boolean }} input
 * @returns {{ action: 'release', tag: string }
 *   | { action: 'skip', tag: string, reason: string }
 *   | { action: 'refuse', reason: string }}
 */
export function planReleaseTag({ version, tagExists }) {
  const { ok, checks } = checkReleaseVersion({ version });
  if (!ok) {
    const failed = checks.filter((c) => !c.ok).map((c) => c.label);
    return { action: 'refuse', reason: `package.json cannot be released: ${failed.join('; ')}` };
  }

  const tag = `v${String(version)}`;
  if (tagExists) {
    return {
      action: 'skip',
      tag,
      reason: `${tag} already exists, so package.json changed without the version changing`,
    };
  }
  return { action: 'release', tag };
}

/**
 * Whether a tag is in a listing of refs, one `refs/tags/<name>` per line.
 *
 * The listing is made by the workflow, with `gh api`, before this runs. This
 * script therefore makes no network request of its own: what it reads from
 * package.json is compared against a list and never sent anywhere.
 *
 * An exact line match, so `v1.2.0` is not found in `refs/tags/v1.2.0-rc.1`.
 *
 * @param {string} listing
 * @param {string} tag
 */
export function tagExistsIn(listing, tag) {
  return listing
    .split('\n')
    .map((line) => line.trim())
    .includes(`refs/tags/${tag}`);
}

// The shell. Skipped when this file is imported by its test.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  const { version } = JSON.parse(readFileSync(manifest, 'utf8'));

  // No listing is "could not tell", and it stops here rather than reading as
  // "no such tag": the next step would then create a tag on a guess. A step
  // that failed to list never gets this far, because it fails the job itself.
  const listingPath = process.env['RELEASE_TAGS_FILE'];
  if (!listingPath) {
    console.error('RELEASE_TAGS_FILE is required: the list of tags that already exist.');
    process.exit(1);
  }
  const tagExists = tagExistsIn(readFileSync(listingPath, 'utf8'), `v${String(version)}`);

  const plan = planReleaseTag({ version, tagExists });
  if (plan.action === 'refuse') {
    console.error(plan.reason);
    process.exit(1);
  }

  console.log(
    plan.action === 'release' ? `Releasing ${plan.tag}.` : `Nothing to release: ${plan.reason}.`,
  );
  const output = process.env['GITHUB_OUTPUT'];
  if (output) {
    appendFileSync(output, `release=${String(plan.action === 'release')}\ntag=${plan.tag}\n`);
  }
}
