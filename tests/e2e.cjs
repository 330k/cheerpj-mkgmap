// End-to-end test: loads the app, edits the TYP, builds a map from the synthetic
// fixture with CheerpJ and checks the downloaded gmapsupp.img.
//
// Usage: node scripts/serve.mjs 8080 &  then  node tests/e2e.cjs [baseUrl] [screenshotDir]
// Requires Playwright (`npm i -D playwright` or a global install) and internet
// access to the CheerpJ CDN.
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const base = process.argv[2] || 'http://localhost:8080/cheerpj-mkgmap/';
const shots = process.argv[3];
const fixture = path.join(__dirname, 'fixtures', 'synthetic.osm.pbf');

function assert(cond, msg) {
  if (!cond) throw new Error('Assertion failed: ' + msg);
}

(async () => {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: 'localhost,127.0.0.1' } } : {});
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);

  // ---- TYP editor
  await page.click('#tab-typ');
  await page.waitForSelector('#typ-list .typ-item');
  const first = await page.textContent('#typ-list .typ-item .typ-item-name');
  assert(first === '市街地', `default TYP should have Japanese names, got ${first}`);
  await page.click('[data-kind=line]');
  await page.click('#typ-list .typ-item >> nth=0');
  await page.fill('#typ-name', 'テスト高速');
  await page.dispatchEvent('#typ-name', 'change');
  await page.$eval('#typ-color-0', (el) => { el.value = '#0000ff'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await page.fill('#typ-lw', '5');
  await page.dispatchEvent('#typ-lw', 'change');
  if (shots) await page.screenshot({ path: path.join(shots, 'typ-editor.png') });
  await page.click('[data-kind=draworder]');
  await page.waitForSelector('.order-row');
  if (shots) await page.screenshot({ path: path.join(shots, 'typ-order.png') });

  // ---- build
  await page.click('#tab-build');
  const codePage = process.env.CODEPAGE || '65001';
  await page.selectOption('#opt-codepage', codePage);
  await page.setInputFiles('#input-file', fixture);
  await page.waitForFunction(() => !document.querySelector('#run').disabled);
  const t0 = Date.now();
  await page.click('#run');
  await page.waitForSelector('#result:not([hidden]), #error:not([hidden])', { timeout: 600000 });
  const err = await page.$eval('#error', (e) => (e.hidden ? null : e.textContent));
  if (err) {
    console.log((await page.textContent('#console')).slice(-3000));
    throw new Error(err);
  }
  console.log(`build finished in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (shots) await page.screenshot({ path: path.join(shots, 'build-done.png'), fullPage: true });

  const links = await page.$$eval('#result a[download]', (as) => as.map((a) => a.download));
  assert(links.includes('gmapsupp.img'), 'gmapsupp.img link');
  assert(links.some((n) => n.endsWith('.typ')), 'typ link');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#result a[download="gmapsupp.img"]')]);
  const file = await dl.path();
  const buf = fs.readFileSync(file);
  assert(buf.length > 50000, `gmapsupp.img size ${buf.length}`);
  assert(buf.subarray(0x10, 0x16).toString('latin1') === 'DSKIMG', 'IMG signature');
  const label = codePage === '932' ? Buffer.from([0x83, 0x65, 0x83, 0x58, 0x83, 0x67, 0x8d, 0x82, 0x91, 0xac]) : Buffer.from('テスト高速', 'utf8');
  assert(buf.includes(label), 'edited TYP label is inside gmapsupp.img');
  assert(links.includes('mapnik-ja.typ'), 'typ file keeps its name');
  console.log(`gmapsupp.img ${buf.length} bytes OK`);

  // ---- second run in the same page (CheerpJ is reused)
  await page.fill('#opt-name', 'Second Run');
  await page.click('#run');
  await page.waitForSelector('#result h3', { state: 'detached', timeout: 10000 }).catch(() => {});
  await page.waitForFunction(() => !document.querySelector('#run').disabled, null, { timeout: 600000 });
  const err2 = await page.$eval('#error', (e) => (e.hidden ? null : e.textContent));
  if (err2) throw new Error('second run: ' + err2);
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#result a[download="gmapsupp.img"]')]);
  const buf2 = fs.readFileSync(await dl2.path());
  assert(buf2.includes(Buffer.from('Second Run')), 'second run uses new map name');
  console.log(`second run OK (${buf2.length} bytes)`);

  assert(errors.length === 0, 'page errors: ' + errors.join('; '));
  await browser.close();
  console.log('E2E PASS');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
