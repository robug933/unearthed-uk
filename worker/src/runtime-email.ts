/**
 * The Workers runtime's EmailMessage, for replies to incoming mail (contact.ts). Kept in its own
 * module and loaded only when mail arrives, so tests (in Node) never need `cloudflare:email`.
 */
import { EmailMessage } from 'cloudflare:email';

export const makeMessage = (from: string, to: string, raw: string): unknown => new EmailMessage(from, to, raw);
