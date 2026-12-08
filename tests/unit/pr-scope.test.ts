import { describe, expect, it } from 'vitest';
import { prScope } from '../../scripts/lib/pr-scope.ts';

describe('prScope', () => {
  const report = ['data/reports/2026/2026-12-07-xb5d/report.md', 'data/reports/2026/2026-12-07-xb5d/photos/01.jpg', 'data/listings/amazon-uk/B0X.yaml'];
  it('accepts data-only and code-only pull requests', () => {
    expect(prScope(report, 'submission/2026-12-07-xb5d')).toMatchObject({ kind: 'data', problems: [] });
    expect(prScope(['worker/src/index.ts', 'src/pages/index.astro', 'data/hazards.yaml'], 'site/new-page')).toMatchObject({ kind: 'code', problems: [] });
  });
  it('rejects mixing data and code', () => {
    const s = prScope([...report, 'worker/src/index.ts'], 'my-branch');
    expect(s.kind).toBe('mixed');
    expect(s.problems[0]).toMatch(/split it into two pull requests/);
  });
  it('keeps website submission branches to data', () => {
    expect(prScope(['data/hazards.yaml'], 'submission/2026-12-07-ab12').problems[0]).toMatch(/may only change evidence data/);
  });
  it('keeps the submission App to data, whatever the branch', () => {
    const bot = 'unearthed-report[bot]';
    expect(prScope(['data/listings/amazon-uk/B0X.yaml'], 'checks/2026-12-10-abc1234', bot, bot)).toMatchObject({ kind: 'data', problems: [] });
    expect(prScope(['worker/src/index.ts'], 'checks/2026-12-10-abc1234', bot, bot).problems[0]).toMatch(/submission App may only change evidence data/);
    expect(prScope(['.github/workflows/ci.yml'], 'anything', bot, bot).problems).toHaveLength(1);
    // Other bots (Dependabot) and people may still change code.
    expect(prScope(['package-lock.json'], 'dependabot/npm/x', 'dependabot[bot]', bot).problems).toEqual([]);
  });
});
