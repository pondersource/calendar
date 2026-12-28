// The test with the real rs.js and a real storage server.
const { test, expect } = require('@playwright/test');
const { connect, signUp } = require('./rs-stub/real.cjs');

test('an event made before connecting is there on a fresh browser', async ({ page, browser, baseURL, request, contextOptions }) => {
  const account = await signUp(request, 'http://localhost:8335');
  await page.goto('/');
  await page.getByRole('button', { name: '+ Event', exact: true }).click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Lunch');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.event')).toHaveText(/Lunch/);
  await page.locator('.rs-box-initial').click();
  await connect(page, account);
  await expect(page.locator('.rs-widget')).toHaveClass(/rs-state-connected/);
  await expect(page.locator('.event')).toHaveText(/Lunch/);

  const context = await browser.newContext({ ...contextOptions, baseURL });
  const fresh = await context.newPage();
  await fresh.goto('/');
  await fresh.locator('.rs-box-initial').click();
  await connect(fresh, account);
  // This waits until the first browser has saved it and this one has synced.
  await expect(fresh.locator('.event')).toHaveText(/Lunch/, { timeout: 40_000 });

  await fresh.locator('.rs-widget').click();
  await fresh.getByRole('button', { name: 'Disconnect' }).click();
  await expect(fresh.locator('.event')).toHaveCount(0);
  await context.close();
});
