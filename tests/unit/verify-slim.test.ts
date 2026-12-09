import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { PREVIEW, sha256Hex } from '../../scripts/lib/photo-store.ts';
import { planSlim } from '../../scripts/lib/verify-slim.ts';
import { checkPlan, staleWith, isUnderData, outsideData, planProblems, verifiedMarker, type PrFile, type SlimPlan } from '../../scripts/lib/verify-plan.ts';

const DIR = 'data/reports/2026/2026-12-01-abcd';
const jpeg = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#777' } }).jpeg().toBuffer();
const report = (photos: string) => `---
listing: amazon-uk/B0TEST
verification: pending
photos:
${photos}findings: []
---

What I found.
`;

async function pr(extra: Record<string, Uint8Array> = {}) {
  const full = await jpeg(2000, 1500);
  const small = await jpeg(480, 360);
  const files: Record<string, Uint8Array> = {
    [`${DIR}/report.md`]: new TextEncoder().encode(
      report('  - file: 01-plug.jpg\n    caption: The plug.\n  - file: 02-label.jpg\n    caption: The label.\n  - file: 03-old.jpg\n    caption: Already on main.\n'),
    ),
    [`${DIR}/photos/01-plug.jpg`]: full,
    [`${DIR}/photos/02-label.jpg`]: small,
    'data/listings/amazon-uk/B0TEST.yaml': new TextEncoder().encode('title: Lamp\n'),
    ...extra,
  };
  const list: PrFile[] = Object.keys(files).map((filename) => ({ filename, status: 'added' }));
  const read = async (p: string) => {
    if (!files[p]) throw new Error(`read outside the pull request: ${p}`);
    return files[p]!;
  };
  return { files, list, read, full };
}

describe('planSlim', () => {
  it('replaces each full photo the pull request adds with its preview, and records the hash and level', async () => {
    const { list, read, full } = await pr();
    const plan = (await planSlim(list, read, { level: 'reviewed' }))!;
    const sha = sha256Hex(full);
    expect([...plan.photos.keys()]).toEqual([sha]);
    expect(plan.photos.get(sha)!.path).toBe(`${DIR}/photos/01-plug.jpg`);
    expect((await sharp(plan.contents.get(`${DIR}/photos/01-plug.jpg`)!).metadata()).width).toBe(PREVIEW.maxEdge);
    const text = new TextDecoder().decode(plan.contents.get(`${DIR}/report.md`)!);
    expect(text).toMatch(new RegExp(`file: 01-plug\\.jpg\\n\\s+caption: The plug\\.\\n\\s+sha256: ${sha}`));
    expect(text).toContain('verification: reviewed');
    expect(text.match(/sha256/g)).toHaveLength(1); // the small one and the one not in the pull request are left alone
    // Every file the pull request adds is in the commit, other files as they were.
    expect([...plan.contents.keys()].sort()).toEqual(list.map((f) => f.filename).sort());
    expect(new TextDecoder().decode(plan.contents.get('data/listings/amazon-uk/B0TEST.yaml')!)).toBe('title: Lamp\n');
  });

  it('is null when there is nothing to slim, so /verify only sets the level', async () => {
    const { list, read } = await pr();
    expect(await planSlim(list.filter((f) => !f.filename.endsWith('01-plug.jpg')), read, { level: 'reviewed' })).toBeNull();
  });

  it('keeps the level as it is when none is given, and carries removals and renames', async () => {
    const { list, read } = await pr();
    const files: PrFile[] = [
      ...list,
      { filename: 'data/listings/old.yaml', status: 'removed' },
      { filename: `${DIR}/photos/02-label.jpg`, status: 'renamed', previous_filename: `${DIR}/photos/label.jpg` },
    ];
    const plan = (await planSlim(files, read))!;
    expect(new TextDecoder().decode(plan.contents.get(`${DIR}/report.md`)!)).toContain('verification: pending');
    expect(plan.deletions.sort()).toEqual(['data/listings/old.yaml', `${DIR}/photos/label.jpg`]);
  });

  it('refuses a file that isn’t an image', async () => {
    const { list, read } = await pr({ [`${DIR}/photos/01-plug.jpg`]: new TextEncoder().encode('not a jpeg') });
    await expect(planSlim(list, read)).rejects.toThrow();
  });
});

describe('the commit job’s checks', () => {
  const files: PrFile[] = [
    { filename: `${DIR}/report.md`, status: 'modified' },
    { filename: `${DIR}/photos/01-plug.jpg`, status: 'added' },
    { filename: 'data/listings/gone.yaml', status: 'removed' },
  ];
  const good = {
    additions: [
      { path: `${DIR}/report.md`, file: '0' },
      { path: `${DIR}/photos/01-plug.jpg`, file: '1' },
    ],
    deletions: ['data/listings/gone.yaml'],
    photos: [{ sha256: 'a'.repeat(64), path: `${DIR}/photos/01-plug.jpg`, file: `${'a'.repeat(64)}.jpg` }],
  };

  it('accept a plan that matches the pull request', () => {
    expect(checkPlan(good, files)).toEqual([]);
  });

  it('refuse a path outside data/, or one the pull request doesn’t touch', () => {
    expect(checkPlan({ ...good, additions: [...good.additions, { path: '.github/workflows/x.yml', file: '2' }] }, files)).toEqual(['.github/workflows/x.yml is outside data/']);
    expect(checkPlan({ ...good, additions: [...good.additions, { path: 'data/hazards.yaml', file: '2' }] }, files)).toEqual([
      "data/hazards.yaml isn't a file the pull request adds or changes",
    ]);
    expect(checkPlan({ ...good, deletions: [...good.deletions, 'data/hazards.yaml'] }, files)).toEqual(["data/hazards.yaml isn't a file the pull request removes"]);
  });

  it('refuse a plan that leaves out a change, or stores a photo for no file', () => {
    expect(checkPlan({ ...good, additions: good.additions.slice(0, 1) }, files)).toEqual([
      `the photo for ${DIR}/photos/01-plug.jpg isn't one of the pull request's files`,
      `${DIR}/photos/01-plug.jpg is missing from the plan`,
    ]);
    expect(checkPlan({ ...good, deletions: [] }, files)).toEqual(['data/listings/gone.yaml should be deleted']);
  });

  it('only count real paths under data/ as data', () => {
    expect(isUnderData('data/reports/x/report.md')).toBe(true);
    for (const p of ['data/../.github/x.yml', 'data/a/./b', 'data/a/..', 'datax/a', '/data/a', 'data/a\\b']) expect(isUnderData(p), p).toBe(false);
    expect(outsideData([{ filename: 'data/a', status: 'renamed', previous_filename: 'src/a' }])).toEqual(['src/a']);
  });

  it('find files main changed that the pull request changes too, file by file', async () => {
    // Blob SHAs at the merge base and at main; null where a file doesn't exist.
    const blobs: Record<string, Record<string, string | null>> = {
      base: { [`${DIR}/report.md`]: 'r1', [`${DIR}/photos/01-plug.jpg`]: null, 'data/listings/gone.yaml': 'g1' },
      main: { [`${DIR}/report.md`]: 'r1', [`${DIR}/photos/01-plug.jpg`]: null, 'data/listings/gone.yaml': 'g2' },
    };
    const blobAt = async (ref: string, p: string) => blobs[ref]![p] ?? null;
    expect(await staleWith(files, blobAt, 'base', 'main')).toEqual(['data/listings/gone.yaml']);
    blobs.main!['data/listings/gone.yaml'] = 'g1';
    expect(await staleWith(files, blobAt, 'base', 'main')).toEqual([]);
    // Added on main since (a file the pull request adds too) counts.
    blobs.main![`${DIR}/photos/01-plug.jpg`] = 'p1';
    expect(await staleWith(files, blobAt, 'base', 'main')).toEqual([`${DIR}/photos/01-plug.jpg`]);
  });

  it('check the plan’s own shape: this pull request, a commit SHA, file names inside the plan', () => {
    const plan: SlimPlan = { pr: 5, sha: 'b'.repeat(40), headRef: 'feature/x', level: 'reviewed', by: 'r', ...good };
    expect(planProblems(plan, 5)).toEqual([]);
    expect(planProblems(plan, 6)).toEqual(['the plan is for another pull request']);
    expect(planProblems({ ...plan, additions: [{ path: 'data/a', file: '../../etc/passwd' }] }, 5)).toEqual(['bad file name in the plan: ../../etc/passwd']);
    expect(planProblems({ ...plan, photos: [{ sha256: 'a'.repeat(64), path: 'data/a', file: '../x.jpg' }] }, 5)).toEqual(['bad photo in the plan: ../x.jpg']);
  });

  it('mark the reply with the commit verified', () => {
    expect(verifiedMarker(12, 'c'.repeat(40), 'octo')).toBe(`<!-- unearthed:verified pr=12 sha=${'c'.repeat(40)} by=octo -->`);
  });
});
