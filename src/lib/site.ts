/** Site-wide settings that depend on where the project ends up. Set them as environment variables at build time. */
import { REPO_URL } from './links.ts';

export const SITE = {
  name: 'Unearthed',
  /** e.g. https://github.com/org/unearthed. Until set, GitHub-specific calls to action are hidden. */
  repoUrl: REPO_URL || undefined,
  /** Address for right-of-reply responses and legal contact. */
  contactEmail: process.env.CONTACT_EMAIL || undefined,
  /** The submission Worker's address, e.g. https://unearthed-submit.example.workers.dev. Until set, the online form is hidden. */
  submitApi: process.env.SUBMIT_API?.replace(/\/+$/, '') || undefined,
};

export const newIssueUrl = (template: string) => (SITE.repoUrl ? `${SITE.repoUrl}/issues/new?template=${template}` : undefined);
