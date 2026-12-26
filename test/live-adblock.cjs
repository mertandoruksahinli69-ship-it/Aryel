'use strict';

// Optional online checks. Each site runs unmodified in a new, temporary profile.
// Run with node test/live-adblock.cjs [--off]. The off run contacts third parties.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { _electron } = require('playwright-core');
const { setTimeout: delay } = require('node:timers/promises');

async function measure(url, pattern) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-live-'));
  let app;
  try {
    const profile = path.join(temp, 'profiles', 'default');
    await fs.mkdir(profile, { recursive: true });
    const adBlock = !process.argv.includes('--off');
    await fs.writeFile(path.join(profile, 'browser.json'), JSON.stringify({ welcomed: true, settings: { adBlock } }));
    app = await _electron.launch({
      executablePath: require('electron'), args: [path.resolve(__dirname, '..')], chromiumSandbox: true,
      env: { ...process.env, ARYEL_DEV_DATA_ROOT: temp, ARYEL_DEV_TEST: '1' }
    });
    const chrome = await app.firstWindow();
    await chrome.locator('#home').waitFor();
    const context = app.context();
    let blocked = 0;
    context.on('requestfailed', request => {
      if (request.failure()?.errorText === 'net::ERR_BLOCKED_BY_CLIENT') blocked++;
    });
    await chrome.evaluate(url => window.aryel.command('navigate.url', { url }), url);
    await delay(17000);
    const page = context.pages().find(page => page.url().startsWith(url));
    if (!page) throw Error('Page unavailable: ' + url);
    const score = (await page.locator('body').innerText()).match(pattern)?.[0];
    if (!score) throw Error('No completed test result at ' + url);
    const { value } = await chrome.evaluate(() => window.aryel.command('extensions.list'));
    const item = value.find(item => item.id === 'aryel-ad-blocker');
    if (item.active !== adBlock) throw Error('Incorrect blocking mode');
    console.log({ url, adBlock, score, blocked, counter: item.blockedRequests });
    if (process.env.ARYEL_TEST_OUTPUT) {
      const file = new URL(url).hostname + (adBlock ? '-on' : '-off') + '.png';
      await page.screenshot({ path: path.join(process.env.ARYEL_TEST_OUTPUT, file) });
    }
  } finally {
    await app?.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

(async () => {
  await measure('https://adblock.turtlecute.org/', /Total:\s*\d+\s+\d+ blocked\s+\d+ not blocked/i);
  await measure('https://adblock-tester.com/', /\d+ points out of 100/i);
})().catch(error => { console.error(error); process.exitCode = 1; });
