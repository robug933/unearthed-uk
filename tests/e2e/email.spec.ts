/** Email updates: the product page's "Email me" form, and the alerts page that acts on links from emails. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const API = 'https://submit.test';
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Content-Type': 'application/json' };

async function stub(page: Page, path: string, reply: { status?: number; json: unknown }, seen: unknown[] = []) {
  await page.route(`${API}${path}`, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    seen.push(route.request().postDataJSON());
    return route.fulfill({ status: reply.status ?? 200, headers, body: JSON.stringify(reply.json) });
  });
  return seen;
}

test('asks for email updates about a product, then says to check the inbox', async ({ page }) => {
  const seen = await stub(page, '/api/watch', { status: 202, json: { ok: true } });
  await page.goto('products/example-metal-desk-lamp/');
  const box = page.getByRole('region', { name: 'Get updates by email' });
  await box.getByRole('button', { name: 'Email me' }).click();
  await expect(box.getByRole('status')).toHaveText('Enter your email address.');
  await box.getByLabel('Your email address').fill('someone@example.com');
  await box.getByRole('button', { name: 'Email me' }).click();
  await expect(box.getByRole('status')).toContainText('Check your inbox');
  expect(seen).toEqual([{ email: 'someone@example.com', product: 'example-metal-desk-lamp' }]);
});

test('shows the server’s reason when a request is refused', async ({ page }) => {
  await stub(page, '/api/watch', { status: 429, json: { error: 'busy', message: 'Too many requests. Try again in a minute.' } });
  await page.goto('products/example-metal-desk-lamp/');
  const box = page.getByRole('region', { name: 'Get updates by email' });
  await box.getByLabel('Your email address').fill('someone@example.com');
  await box.getByRole('button', { name: 'Email me' }).click();
  await expect(box.getByRole('status')).toHaveText('Too many requests. Try again in a minute.');
});

test('confirms only when the button is pressed, and clears the token from the address bar', async ({ page }) => {
  const seen = await stub(page, '/api/watch/confirm', { json: { ok: true, product: 'example-metal-desk-lamp' } });
  await page.goto('alerts/#confirm=abcdefghijklmnopqrstuvwx');
  expect(new URL(page.url()).hash).toBe('');
  expect(seen).toEqual([]);
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('status')).toContainText('We’ll email you when something changes');
  await expect(page.getByRole('link', { name: 'Back to the product' })).toHaveAttribute('href', /products\/example-metal-desk-lamp\/$/);
  expect(seen).toEqual([{ token: 'abcdefghijklmnopqrstuvwx' }]);
});

test('stops all emails from a link', async ({ page }) => {
  const seen = await stub(page, '/api/watch/stop', { json: { ok: true } });
  await page.goto(`alerts/#stop=${'a'.repeat(32)}&k=${'b'.repeat(32)}`);
  await page.getByRole('button', { name: 'Stop all emails' }).click();
  await expect(page.getByRole('status')).toContainText('deleted your address');
  expect(seen).toEqual([{ h: 'a'.repeat(32), k: 'b'.repeat(32) }]);
});

test('stops a submission’s emails from a link, and says when a link is no good', async ({ page }) => {
  await stub(page, '/api/email/stop-submission', { status: 400, json: { error: { message: 'That link isn’t valid.' } } });
  await page.goto('alerts/#submission=2026-12-08-ab12&k=zz');
  await page.getByRole('button', { name: 'Stop these emails' }).click();
  await expect(page.getByRole('status')).toHaveText('That link isn’t valid.');
});

test('the alerts page has no detectable accessibility violations', async ({ page }) => {
  await page.goto('alerts/#confirm=abcdefghijklmnopqrstuvwx');
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});
