import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { chromium } = createRequire(path.join(repo, 'target/browser-check/package.json'))('playwright');
const binary = process.env.CEPHEUS_BIN ?? path.join(repo, 'target', 'release', process.platform === 'win32' ? 'cepheus.exe' : 'cepheus');
const server = spawn(binary, ['serve', '--root', path.join(repo, 'examples/退货退款'), '--port', '0'], { windowsHide:true });
let browser;
try {
  const base = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('exit', code => reject(new Error('Preview exited ' + code)));
    server.stdout.on('data', chunk => {
      const match = String(chunk).match(/listening on (http:\/\/\S+)/);
      if (match) resolve(match[1]);
    });
  });
  browser = await chromium.launch({ headless:true, ...(process.platform === 'win32' ? { channel:'msedge' } : {}) });
  const page = await browser.newPage({ locale:'zh-CN', reducedMotion:'reduce', viewport:{width:1440,height:900} });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const url = name => base + 'present.html?' + new URLSearchParams({project:'.',viewmodel:name+'.cepv'});
  async function fillsHost(surface) {
    const diagram = surface.locator('.diagram');
    await diagram.waitFor();
    const graph = await diagram.boundingBox(), host = await surface.locator('main').boundingBox();
    assert.ok(Math.abs(host.width - graph.width) < 2, 'Trace fills the mount width');
    assert.ok(Math.abs(host.y + host.height - graph.y - graph.height) < 2, 'Trace reaches the bottom of the mount');
    assert.ok(host.height - graph.height < 100, 'Only the control bar occupies space above the canvas');
  }

  await page.goto(url('质检的上下游'));
  await fillsHost(page);
  await page.getByRole('button',{name:'对象详情',exact:true}).click();
  assert.match(await page.locator('.impact').innerText(), /退款到账/);
  await page.getByRole('button',{name:'关闭详情'}).click();
  await page.locator('.neighbor').filter({hasText:'发起退款'}).click();
  assert.match(await page.locator('.hub').innerText(), /发起退款/);
  await page.getByRole('button',{name:'返回上个对象'}).click();
  await page.getByRole('button',{name:'放大',exact:true}).click();
  assert.equal(await page.locator('.zoom-value').textContent(), '125%');
  await page.getByRole('button',{name:'适应画布'}).click();
  await page.getByRole('button',{name:'全屏画布'}).click();
  await page.waitForFunction(() => Boolean(document.fullscreenElement));
  assert.equal(await page.locator('body > header').isVisible(), false);
  const immersive = await page.locator('.diagram').boundingBox();
  assert.ok(immersive.y < 1 && Math.abs(immersive.height - (await page.evaluate(() => innerHeight))) < 1);
  await page.getByRole('button',{name:'退出全屏'}).click();
  await page.waitForFunction(() => !document.fullscreenElement);

  await page.setViewportSize({width:390,height:740});
  await fillsHost(page);
  const hub = await page.locator('.hub').boundingBox();
  const upstream = await page.locator('.neighbor').filter({hasText:'仓库收货'}).boundingBox();
  assert.ok(upstream.y + upstream.height < hub.y, 'Phone lays out incoming links above the focus');
  await page.evaluate(src => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;top:0;left:0;border:0;width:330px;height:250px';
    frame.src = src;
    document.body.append(frame);
  },url('质检的上下游'));
  const embedded = page.frameLocator('iframe');
  await fillsHost(embedded);
  assert.equal(await embedded.locator('body > header').isVisible(), false);

  await page.goto(url('环节清单'));
  await page.locator('.ct-id').first().waitFor();
  assert.equal(await page.locator('.ct-row').count(), 8);
  const first = page.locator('tbody td[data-primary]').first();
  const initial = await first.boundingBox();
  const scrolled = await page.locator('.ct-viewport').evaluate(el => { el.scrollLeft = el.scrollWidth; return el.scrollLeft; });
  assert.ok(scrolled > 0);
  assert.ok(Math.abs((await first.boundingBox()).x - initial.x) < 2);
  await page.getByRole('button',{name:'紧凑行距'}).click();
  assert.ok((await first.boundingBox()).height < initial.height);
  await page.locator('.ct-search input').fill('质检系统');
  await page.locator('.ct-search input').press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.ct-row').length === 1);
  await page.locator('.ct-id').click();
  const card = page.locator('[data-cepheus-info]');
  await card.locator('dl').waitFor();
  assert.equal(await card.locator('header strong').innerText(),'质检');
  assert.match(await card.locator('dl').innerText(),/质检系统/);

  await page.goto(url('环节档案'));
  await page.locator('.file-tab').filter({hasText:'质检'}).click();
  assert.match(await page.locator('.properties').innerText(),/质检系统/);
  await page.getByRole('button',{name:'并排对比'}).click();
  await page.getByLabel('对比对象').selectOption('仓库收货');
  await page.getByLabel('只看差异',{exact:false}).check();
  assert.match(await page.locator('.comparison tbody').innerText(), /仓储系统/);
  assert.doesNotMatch(await page.locator('.comparison tbody').innerText(), /验证状态/);

  // A pre-evaluated table can be embedded without a live query.
  const staticTable = await page.evaluate(async () => {
    const { mount } = await import('/cepheus/views/table.js');
    const host = document.createElement('div'); document.body.append(host);
    const life = mount(host, {data:{rows:{columns:[{property:['value']}],rows:[[42]]}}, options:{}, context:{}});
    const value = host.querySelector('.ct-cell').textContent;
    const searchHidden = host.querySelector('.ct-search').hidden;
    life.dispose(); host.remove();
    return {value, searchHidden};
  });
  assert.deepEqual(staticTable,{value:'42',searchHidden:true});
  assert.deepEqual(errors,[]);
  console.log('View layouts OK (desktop, phone, iframe, native fullscreen, table and record cards)');
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close');
    server.kill(); await closed;
  }
}
