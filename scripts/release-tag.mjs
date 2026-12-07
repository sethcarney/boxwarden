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
 *   node scripts/release-tag.mjs      # reads GITHUB_REPOSITORY and GH_TOKEN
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
 * What a GitHub "get a reference" response means for "does this tag exist".
 *
 * Only 200 and 404 are answers. Anything else (a 403 from a token without
 * access, a 5xx) is "could not tell", and it throws rather than reading as
 * "no such tag": the next step would then try to create a tag on a guess.
 *
 * @param {number} status
 */
export function tagExistsFromStatus(status) {
  if (status === 200) return true;
  if (status === 404) return false;
  throw new Error(`Could not tell whether the tag exists: GitHub answered ${String(status)}.`);
}

// The shell. Skipped when this file is imported by its test.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  const { version } = JSON.parse(readFileSync(manifest, 'utf8'));

  const repository = process.env['GITHUB_REPOSITORY'];
  const token = process.env['GH_TOKEN'];
  if (!repository || !token) {
    console.error('GITHUB_REPOSITORY and GH_TOKEN are required: this asks GitHub about a tag.');
    process.exit(1);
  }

  // Asked only for a version that could be released at all, so a malformed
  // version never ends up inside a URL.
  let tagExists = false;
  if (checkReleaseVersion({ version }).ok) {
    const api = process.env['GITHUB_API_URL'] ?? 'https://api.github.com';
    const response = await fetch(
      `${api}/repos/${repository}/git/ref/tags/${encodeURIComponent(`v${String(version)}`)}`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
    );
    tagExists = tagExistsFromStatus(response.status);
  }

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
