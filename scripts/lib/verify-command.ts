/**
 * The `/verify` pull-request comment: `/verify [reviewed|corroborated|official|pending] [note…]`.
 * Pure helpers; scripts/verify-pr.ts applies them through the GitHub API.
 */
import { VERIFICATION_LEVELS, type Verification } from '../../src/lib/schema.ts';

export interface VerifyCommand {
  level: Verification;
  note?: string;
}

/** Parse the first line of a comment. Returns null if it isn't a /verify command, or an error message. */
export function parseVerifyCommand(body: string): VerifyCommand | { error: string } | null {
  const line = body.trim().split(/\r?\n/)[0]!.trim();
  const m = line.match(/^\/verify(?:\s+(\S+))?(?:\s+(.+))?$/i);
  if (!m) return null;
  const word = (m[1] ?? 'reviewed').toLowerCase();
  if (!(VERIFICATION_LEVELS as readonly string[]).includes(word)) {
    return { error: `"${m[1]}" isn't a verification level. Use one of: ${VERIFICATION_LEVELS.join(', ')}.` };
  }
  const note = m[2]?.trim();
  return { level: word as Verification, ...(note && { note: note.slice(0, 500) }) };
}

/** Set `verification:` (and optionally `verification_note:`) in a report.md's front matter, keeping everything else. */
export function setVerification(text: string, cmd: VerifyCommand): string {
  const m = text.match(/^(---\r?\n)([\s\S]*?)(\r?\n---\r?\n?)([\s\S]*)$/);
  if (!m) throw new Error("report.md doesn't start with front matter");
  const lines = m[2]!.split(/\r?\n/);
  const set = (key: string, value: string, after?: string) => {
    const i = lines.findIndex((l) => l.startsWith(`${key}:`));
    const row = `${key}: ${value}`;
    if (i >= 0) lines[i] = row;
    else {
      const j = after ? lines.findIndex((l) => l.startsWith(`${after}:`)) : -1;
      if (j >= 0) lines.splice(j + 1, 0, row);
      else lines.push(row);
    }
  };
  set('verification', cmd.level, 'submitted_by');
  if (cmd.note) set('verification_note', JSON.stringify(cmd.note), 'verification');
  return `${m[1]}${lines.join('\n')}${m[3]}${m[4]}`;
}
