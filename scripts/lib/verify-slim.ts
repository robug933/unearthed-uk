/**
 * `/verify` slimming a hand-made pull request before it merges (phase 3 of docs/submission-store.md,
 * PR 6): its full photos go to R2 and the pull request becomes one GitHub-signed commit on top of
 * `main` with previews in their place, so full photos never reach `main`'s history.
 *
 * This file works out the new commit's files (it needs sharp). The plan's shape and the commit job's
 * checks are in verify-plan.ts, which has no dependencies. Three jobs in .github/workflows/slim.yml:
 *   prepare (no secrets): reads everything at one commit SHA, checks the images, makes previews
 *                         and hashes, and writes a plan with the bytes (scripts/verify-slim.ts);
 *   upload  (R2 only):    stores the full photos, checking each against its hash (same script);
 *   commit  (App only):   checks the plan against the pull request again, makes the commit and
 *                         moves the branch to it (scripts/verify-commit.ts, no npm packages).
 * Nothing from the pull request is ever run.
 */
import { setPhotoHash } from './photo-store.ts';
import { isFullSize, photosToSlim, slimPhoto } from './slim-photos.ts';
import { setVerification, type VerifyCommand } from './verify-command.ts';
import type { PrFile } from './verify-plan.ts';

const REPORT = /^data\/reports\/\d{4}\/[^/]+\/report\.md$/;

export interface Planned {
  /** report.md and photo paths to their new bytes. */
  contents: Map<string, Uint8Array>;
  deletions: string[];
  /** Full photos by hash, with the photo path each replaces. */
  photos: Map<string, { path: string; full: Uint8Array }>;
}

/**
 * Work out the new commit's files: every file the pull request adds or changes, as it is at the
 * commit read, except that each full photo a report lists without a `sha256` becomes its preview,
 * report.md records the hashes and, if given, the verification level. Null if no photo needs
 * slimming (then `/verify` only sets the level, as before), unless `always` (a fork's pull
 * request, which is replaced whether or not it has photos to slim, since the App can't push to it).
 */
export async function planSlim(files: PrFile[], read: (path: string) => Promise<Uint8Array>, cmd?: VerifyCommand, opts: { always?: boolean } = {}): Promise<Planned | null> {
  const live = files.filter((f) => f.status !== 'removed');
  const inPr = new Set(live.map((f) => f.filename));
  const contents = new Map<string, Uint8Array>();
  const photos = new Map<string, { path: string; full: Uint8Array }>();
  for (const f of live) contents.set(f.filename, await read(f.filename));

  for (const reportPath of [...inPr].filter((p) => REPORT.test(p))) {
    let text = new TextDecoder().decode(contents.get(reportPath)!);
    const dir = reportPath.slice(0, -'report.md'.length);
    for (const file of photosToSlim(text)) {
      const path = `${dir}photos/${file}`;
      // Only photos this pull request adds or changes; anything else is already on main.
      const full = contents.get(path);
      if (!full || !(await isFullSize(full))) continue;
      const { sha256, preview } = await slimPhoto(full);
      photos.set(sha256, { path, full });
      contents.set(path, preview);
      text = setPhotoHash(text, file, sha256);
    }
    contents.set(reportPath, new TextEncoder().encode(text));
  }
  if (!photos.size && !opts.always) return null;

  if (cmd) {
    for (const p of [...inPr].filter((x) => REPORT.test(x))) contents.set(p, new TextEncoder().encode(setVerification(new TextDecoder().decode(contents.get(p)!), cmd)));
  }
  const deletions = [
    ...files.filter((f) => f.status === 'removed').map((f) => f.filename),
    ...files.filter((f) => f.status === 'renamed' && f.previous_filename && !inPr.has(f.previous_filename)).map((f) => f.previous_filename!),
  ];
  return { contents, deletions, photos };
}
