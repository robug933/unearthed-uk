import { describe, expect, it } from 'vitest';
import { parseVerifyCommand, publishBlockers, setVerification } from '../../scripts/lib/verify-command.ts';
import { TODO_ACCOUNT } from '../../scripts/lib/scaffold.ts';

const report = `---
# Who you told: a help comment
listing: amazon-uk/B0TEST0001
submitted: 2026-12-07
submitted_by: anonymous
verification: pending
photos: []
findings:
  - hazard: no-earth-connection
    description: The earth pin is plastic.
---

My account. verification: pending is just text here.
`;

describe('/verify command', () => {
  it('parses levels and notes', () => {
    expect(parseVerifyCommand('/verify')).toEqual({ level: 'reviewed' });
    expect(parseVerifyCommand('/verify Corroborated Matches a second buyer.\nmore text')).toEqual({ level: 'corroborated', note: 'Matches a second buyer.' });
    expect(parseVerifyCommand('/verify approved')).toMatchObject({ error: expect.stringContaining('reviewed, corroborated') });
    expect(parseVerifyCommand('Thanks! /verify')).toBeNull();
    expect(parseVerifyCommand('/verifying')).toBeNull();
  });

  it('changes only the front matter', () => {
    const out = setVerification(report, { level: 'reviewed', note: 'Photos checked: "no earth".' });
    expect(out).toContain('verification: reviewed\nverification_note: "Photos checked: \\"no earth\\"."\nphotos: []');
    expect(out).toContain('# Who you told: a help comment');
    expect(out).toContain('My account. verification: pending is just text here.');
    expect(setVerification(out, { level: 'official' })).toContain('verification: official\nverification_note: "Photos checked');
  });

  it('adds the field after submitted_by when missing', () => {
    expect(setVerification(report.replace('verification: pending\n', ''), { level: 'reviewed' })).toContain('submitted_by: anonymous\nverification: reviewed\n');
  });
});

describe('publishBlockers', () => {
  const report = (front: string, body = 'I bought it and found no earth.') => `---\n${front}\n---\n\n${body}\n`;
  it('passes a complete report', () => {
    expect(publishBlockers(report('findings:\n  - hazard: no-earth-connection\n    description: No earth.\n    photos: [01-plug.jpg]'))).toEqual([]);
  });
  it('lists findings without photos, TODO text and an empty account', () => {
    const out = publishBlockers(report('findings:\n  - hazard: fuse-missing-or-wrong\n    description: x\n    photos: []', ''));
    expect(out).toContain('the "fuse-missing-or-wrong" finding has no photos');
    expect(out.some((p) => p.includes('empty'))).toBe(true);
    expect(publishBlockers(report('findings: []', TODO_ACCOUNT))).toContain('it still has TODO or example text to replace');
  });
});
