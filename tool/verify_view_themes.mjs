import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { chromium } = createRequire(path.join(repo, 'target/browser-check/package.json'))('playwright');
const root = await mkdtemp(path.join(tmpdir(), 'cepheus-themes-'));
const key = 'cepheus.preferences';
const cases = [
  ['退款放行条件', '.process-node.current', 'backgroundColor'],
  ['系统交接图', '.ribbon', 'fill'],
  ['质检的上下游', '.wire', 'stroke'],
  ['接口覆盖矩阵', '.cell', 'backgroundColor'],
  ['联调排期', '.bar', 'borderLeftColor'],
  ['联调验证看板', '.lane', 'backgroundColor', '::before'],
  ['联调里程碑', '.date-block strong', 'color'],
  ['环节档案', '.cover h3', 'color'],
  ['角色工作量分布', '.arc', 'stroke'],
  ['售后协作全景', 'canvas', 'pixel'],
];

function running(server) {
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.on('exit', code => reject(new Error('Preview exited ' + code)));
    server.stdout.on('data', chunk => {
      const match = String(chunk).match(/listening on (http:\/\/[^\s]+)/);
      if (match) resolve(match[1]);
    });
  });
}

async function markColor(mark, property, pseudo) {
  return mark.evaluate((el, [prop, part]) => {
    if (prop === 'pixel') return [...el.getContext('2d').getImageData(0, 0, 1, 1).data];
    return getComputedStyle(el, part)[prop];
  }, [property, pseudo || null]);
}

async function palette(page, id) {
  await page.waitForFunction(expected => document.documentElement.dataset.cepheusPalette === expected, id);
}

let server, browser;
try {
  await cp(path.join(repo, 'examples', '退货退款'), root, { recursive: true });
  await mkdir(path.join(root, 'other'));
  await writeFile(path.join(root, '.cepignore'), '/other/\n');
  await writeFile(path.join(root, 'other', 'facts.cep'), 'Task Other\n  label: Peer project\n  latitude: 40.75\n  longitude: -73.98\n');
  await writeFile(path.join(root, 'other', 'table.cepv'), 'ViewModel Table\n  presentation: table\n  rows:\n    type: Task\n    fields: [label]\n  options:\n    showTitle: false\n');
  await writeFile(path.join(root, 'other', 'map.cepv'), 'ViewModel Map\n  presentation: map\n  places:\n    type: Task\n  options:\n    mapStyle: offline\n');
  await writeFile(path.join(root, 'other', '无效.cepv'), 'ViewModel Invalid\n  presentation: invalid\n');
  const source = name => readFile(path.join(root, name + '.cepv'), 'utf8');
  const originals = await Promise.all(cases.map(([name]) => source(name)));

  server = spawn(process.env.CEPHEUS_BIN ?? path.join(repo, 'target', 'release', process.platform === 'win32' ? 'cepheus.exe' : 'cepheus'),
    ['serve', '--root', root, '--port', '0'], { windowsHide: true });
  const base = await running(server);
  browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'msedge' } : {}) });
  const context = await browser.newContext({ locale: 'zh-CN', colorScheme: 'light', reducedMotion: 'reduce' });
  context.setDefaultTimeout(8000);
  const home = await context.newPage(), view = await context.newPage();
  const writes = [], errors = [];
  for (const tab of [home, view]) {
    tab.on('pageerror', e => errors.push(e.message));
    tab.on('request', request => {
      const route = new URL(request.url()).pathname;
      // The virtualized table posts its read-only query to the runtime.
      if (request.method() !== 'GET' && route !== '/api/query') writes.push([request.method(), route]);
    });
  }
  const select = tab => tab.locator('[data-theme-picker]');
  const switcher = tab => tab.locator('[data-cepv-switcher]');
  const open = name => view.goto(base + 'present.html?' + new URLSearchParams({ project: '.', viewmodel: name + '.cepv' }));
  await home.goto(base + 'browser.html?project=other');
  await home.waitForSelector('.model-browser[aria-busy="false"] .mb-table');
  await palette(home, 'catppuccin-latte');
  assert.equal(await select(home).inputValue(), 'system');
  await home.emulateMedia({ colorScheme: 'dark' });
  await palette(home, 'catppuccin-mocha');
  await home.evaluate(k => localStorage.setItem(k, JSON.stringify({locale:'zh', keep:42})), key);
  await select(home).selectOption('tokyo-night');
  await home.emulateMedia({ colorScheme: 'light' });
  await palette(home, 'tokyo-night');

  // Sample rendered marks on both palettes. No data or mounted elements should change.
  for (const [name, selector, property, pseudo] of cases) {
    await open(name);
    await palette(view, 'tokyo-night');
    await view.waitForFunction(() => document.querySelector('[data-cepv-switcher]:enabled'));
    assert.ok(await switcher(view).isVisible());
    assert.equal(await switcher(view).inputValue(), name + '.cepv');
    const mark = view.locator(selector).first();
    await mark.waitFor({state:'attached'});
    const node = await mark.elementHandle();
    if (property === 'pixel') {
      await view.bringToFront();
      await view.waitForFunction(() => {
        const canvas = document.querySelector('main').shadowRoot?.querySelector('canvas');
        return canvas?.getContext('2d').getImageData(0, 0, 1, 1).data[3] === 255;
      });
    }
    const night = await markColor(mark, property, pseudo);
    await select(view).selectOption('synthwave-84');
    await palette(home, 'synthwave-84');
    if (property === 'pixel') {
      await view.waitForFunction(() => {
        const canvas = document.querySelector('main').shadowRoot.querySelector('canvas');
        return canvas.getContext('2d').getImageData(0, 0, 1, 1).data[0] === 0x26;
      });
      assert.deepEqual(night, [0x1a, 0x1b, 0x26, 255]);
    }
    const synth = await markColor(mark, property, pseudo);
    assert.notDeepEqual(synth, night, name + ' should recolor its marks');
    assert.equal(await node.evaluate(el => el.isConnected), true, name + ' remounted during a theme change');
    await node.dispose();
    assert.equal(await select(home).inputValue(), 'synthwave-84');
    await select(home).selectOption('tokyo-night');
    await palette(view, 'tokyo-night');
  }

  await open('环节档案');
  await view.getByRole('button', {name:'并排对比'}).click();
  await view.getByRole('searchbox').fill('质检');
  await view.locator('.file-tab').first().click();
  const focused = await view.locator('.cover h3').first().innerText();
  await select(home).selectOption('synthwave-84');
  await palette(view, 'synthwave-84');
  assert.equal(await view.getByRole('button', {name:'并排对比'}).getAttribute('aria-pressed'), 'true');
  assert.equal(await view.getByRole('searchbox').inputValue(), '质检');
  assert.equal(await view.locator('.cover h3').first().innerText(), focused);
  await view.reload();
  await palette(view, 'synthwave-84');
  assert.equal(await select(view).inputValue(), 'synthwave-84');
  assert.deepEqual(await view.evaluate(k => JSON.parse(localStorage.getItem(k)), key),
    {locale:'zh', keep:42, theme:'synthwave-84'});

  await view.setViewportSize({width:320,height:700});
  await view.goto(base + 'present.html?project=other&viewmodel=table.cepv');
  await view.locator('main[data-mode="table"]').waitFor();
  assert.ok(await switcher(view).isVisible(), 'A ViewModel that hides its title still lets you switch');
  await view.waitForFunction(() => document.querySelector('[data-cepv-switcher]:enabled'));
  assert.deepEqual(await switcher(view).locator('option').evaluateAll(options => options.map(option => option.value)), ['table.cepv','map.cepv']);
  assert.ok(await view.locator('body > header').evaluate(header => header.scrollWidth <= header.clientWidth));
  await switcher(view).selectOption('map.cepv');
  await view.locator('main[data-mode="map"]').waitFor();
  assert.equal(new URL(view.url()).searchParams.get('project'), 'other');
  assert.equal(new URL(view.url()).searchParams.get('viewmodel'), 'map.cepv');
  await palette(view, 'synthwave-84');
  await view.goBack();
  assert.equal(await switcher(view).inputValue(), 'table.cepv');
  await view.setViewportSize({width:1280,height:720});
  await open('联调里程碑');
  await switcher(view).selectOption('联调排期.cepv');
  await view.locator('main[data-mode="gantt"]').waitFor();
  assert.equal(new URL(view.url()).searchParams.get('viewmodel'), '联调排期.cepv');

  // Geographic overlays and the virtualized table use the same roles. Embedded
  // presentations get one live preference from their parent without extra chrome.
  for (const [file, selector, property] of [['map.cepv', '.pin', 'fill'], ['table.cepv', '.ct-bar', 'backgroundColor']]) {
    const url = base + 'present.html?' + new URLSearchParams({project:'other', viewmodel:file});
    const frameElement = await home.evaluateHandle(src => {
      const frame = document.createElement('iframe');
      frame.src = src;
      document.body.append(frame);
      return frame;
    }, url);
    const frame = await frameElement.asElement().contentFrame();
    const mark = frame.locator(selector).first();
    await mark.waitFor({state:'attached'});
    assert.ok(await frame.locator('[data-theme-picker]').isHidden());
    assert.ok(await switcher(frame).isHidden());
    const synth = await markColor(mark, property);
    await select(home).selectOption('light');
    await frame.waitForFunction(() => document.documentElement.dataset.cepheusPalette === 'catppuccin-latte');
    assert.notDeepEqual(await markColor(mark, property), synth, file + ' should recolor inside an iframe');
    await frameElement.evaluate(frame => frame.remove());
    await frameElement.dispose();
    await select(home).selectOption('synthwave-84');
  }

  // XYFlow controls, arrows and graph selection survive a change in scheme.
  await open('退款放行条件');
  await view.getByRole('button', {name:'自由画布'}).click();
  const flow = view.locator('.svelte-flow'), node = view.locator('.node-card').first();
  await node.click();
  await view.locator('.node-popup').waitFor();
  const shell = await flow.elementHandle();
  const control = view.locator('.svelte-flow__controls-button').first();
  const darkControl = await markColor(control, 'backgroundColor');
  await select(view).selectOption('light');
  await view.locator('.svelte-flow.light').waitFor();
  assert.notDeepEqual(await markColor(control, 'backgroundColor'), darkControl);
  assert.equal(await shell.evaluate(el => el.isConnected), true);
  assert.ok(await view.locator('.node-popup').isVisible());
  await shell.dispose();

  // A second browser profile at the same address owns an independent preference.
  const second = await browser.newContext({colorScheme:'light'});
  const fresh = await second.newPage();
  await fresh.goto(view.url());
  await palette(fresh, 'catppuccin-latte');
  for (const [raw, expected] of [['invalid json','catppuccin-latte'], ['{"theme":"dark"}','catppuccin-mocha'], ['{"theme":"unknown"}','catppuccin-latte']]) {
    await fresh.evaluate(([k, raw]) => localStorage.setItem(k, raw), [key, raw]);
    await fresh.reload();
    await palette(fresh, expected);
  }
  await second.close();
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  assert.deepEqual(await Promise.all(cases.map(([name]) => source(name))), originals);
  console.log('View themes OK (10 templates, SVG and Canvas, embedded map/table, XYFlow selection, profile isolation and persistence)');
} finally {
  await browser?.close();
  server?.kill();
  await rm(root, { recursive: true, force: true });
}
