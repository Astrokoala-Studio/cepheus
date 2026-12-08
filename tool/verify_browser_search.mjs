import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const repo=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const {chromium}=createRequire(path.join(repo,'target/browser-check/package.json'))('playwright');
const root=await mkdtemp(path.join(tmpdir(),'cepheus-browser-ime-'));
const facts='人物 曹操\n  姓名: 曹操\n  简介: 魏武帝\n人物 曹丕\n  姓名: 曹丕\n  简介: 魏文帝\n  对手: @孙吴\n人物 刘备\n  姓名: 刘备\n  简介: 汉昭烈帝\n阵营 孙吴\n  名称: 孙吴\n  别名: 东吴\n回目 前事\n  正文: 关于孙吴的故事\n';
const source=path.join(root,'facts.cep');await writeFile(source,facts);
const server=spawn(process.env.CEPHEUS_BIN??path.join(repo,'target','release',process.platform==='win32'?'cepheus.exe':'cepheus'),['serve','--root',root,'--port','0'],{windowsHide:true,env:{...process.env,CEPHEUS_WEB_DIR:path.join(repo,'web')}});
let browser;
try {
 const base=await new Promise((resolve,reject)=>{server.on('error',reject);server.stdout.on('data',chunk=>{const match=String(chunk).match(/listening on (http:\/\/[^\s]+)/);if(match)resolve(match[1]);});server.on('exit',code=>reject(new Error('Server exited: '+code)));});
 browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'msedge'}:{})});
 const context=await browser.newContext({locale:'zh-CN',viewport:{width:1200,height:820}});
 const page=await context.newPage();page.setDefaultTimeout(10000);
 const errors=[],queries=[];page.on('pageerror',error=>errors.push(error.message));
 page.on('request',request=>{const url=new URL(request.url());if(url.pathname==='/api/browser')queries.push({q:url.searchParams.get('q')??'',mode:url.searchParams.get('mode')});});
 const search=()=>page.getByRole('searchbox',{name:'搜索',exact:true});
 const idle=()=>page.waitForSelector('.model-browser[aria-busy="false"] .mb-table');
 const cdp=await context.newCDPSession(page);
 async function compose(text){await cdp.send('Input.imeSetComposition',{text,selectionStart:text.length,selectionEnd:text.length});}
 async function rememberInput(){await search().evaluate(node=>{window.imeInput=node;});}
 async function sameInput(){return page.evaluate(()=>window.imeInput.isConnected&&document.activeElement===window.imeInput);}
 async function commit(text){const response=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/api/browser'&&url.searchParams.get('q')===text;});await cdp.send('Input.insertText',{text});await response;await idle();}
 await page.goto(base+'browser.html?'+new URLSearchParams({type:'人物'}));await idle();
 await search().focus();await rememberInput();queries.length=0;
 await compose('cao');await page.waitForTimeout(400);
 assert.equal(queries.length,0,'Uncommitted pinyin must not trigger a search: '+JSON.stringify(queries));
 assert.equal(await sameInput(),true,'The composing input must remain attached and focused');
 await compose('曹');await page.waitForTimeout(250);assert.equal(queries.length,0);
 await commit('曹操');assert.equal(await search().inputValue(),'曹操');assert.equal(await page.locator('tr[data-key="entity:曹操"]').count(),1);
 assert.deepEqual(queries.map(query=>query.q),['曹操'],'The final committed text triggers one search');

 // Real same-origin preference updates and runtime publication during composition.
 const peer=await context.newPage();await peer.route('**/peer',route=>route.fulfill({contentType:'text/html',body:'<p>Peer tab</p>'}));await peer.goto(base+'peer');
 await page.bringToFront();
 await search().focus();await search().evaluate(node=>node.select());await rememberInput();queries.length=0;
 await compose('liu');
 await peer.evaluate(()=>localStorage.setItem('cepheus.preferences',JSON.stringify({theme:'light',locale:'zh'})));
 await writeFile(source,facts+'人物 刘禅\n  姓名: 刘禅\n  简介: 蜀汉后主\n');
 await page.waitForTimeout(2800);
 assert.equal(await sameInput(),true,'Peer renders and background refresh cannot interrupt composition');assert.equal(queries.length,0);
 await commit('刘备');assert.equal(await page.locator('tr[data-key="entity:刘备"]').count(),1);
 assert.equal(await page.locator('.model-browser').getAttribute('data-theme'),'light');

 // Release a superseded response after a new composition has started.
 let release, intercepted;
 const gate=new Promise(resolve=>{release=resolve;}), seen=new Promise(resolve=>{intercepted=resolve;});
 await page.route('**/api/browser?**',async route=>{const url=new URL(route.request().url());if(url.searchParams.get('q')!=='曹')return route.continue();const response=await route.fetch();intercepted();await gate;await route.fulfill({response}).catch(()=>{});});
 await search().fill('曹');await seen;await search().evaluate(node=>node.select());await rememberInput();await compose('liu');release();
 await page.waitForTimeout(400);assert.equal(await sameInput(),true,'A late response must not replace a composing input');
 await commit('刘备');await page.unroute('**/api/browser?**');

 // Preserve the entire selection when an ordinary search redraws the results.
 const selected=page.waitForResponse(response=>new URL(response.url()).searchParams.get('q')==='曹操');
 await search().fill('曹操');await search().evaluate(node=>{window.oldSearch=node;node.setSelectionRange(0,1,'backward');});
 await selected;await page.waitForFunction(()=>document.querySelector('input[type=search]')!==window.oldSearch);await idle();
 assert.deepEqual(await search().evaluate(node=>[node.selectionStart,node.selectionEnd,node.selectionDirection]),[0,1,'backward']);

 const cleared=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/browser'&&new URL(response.url()).searchParams.get('q')==='');await search().fill('');await cleared;await idle();assert.equal(await page.locator('tr[data-key]').count(),4);
 await search().focus();await compose('cao');await cdp.send('Input.imeSetComposition',{text:'',selectionStart:0,selectionEnd:0});
 await page.waitForTimeout(250);await idle();assert.equal(await search().inputValue(),'');
 await page.locator('[data-mode="schema"]').click();await idle();await search().focus();await rememberInput();queries.length=0;
 await compose('jianjie');await page.waitForTimeout(300);assert.equal(await sameInput(),true);assert.equal(queries.length,0);
 await commit('简介');assert.equal(await page.getByLabel('在表格中显示：简介',{exact:true}).count(),1);assert.equal(await page.locator('[data-column-checkbox]').count(),1);
 await page.locator('[data-mode="items"]').click();await idle();await page.locator('button[data-kind="all"]').click();await idle();
 await page.locator('tr[data-key="entity:前事"] button.mb-row-title').click();await idle();
 async function searchFor(text){const response=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/browser'&&new URL(response.url()).searchParams.get('q')===text);await search().fill(text);await response;await idle();}
 await searchFor('孙吴');assert.equal(await page.locator('.mb-items-table tbody tr').first().getAttribute('data-key'),'entity:孙吴');
 assert.equal(await page.locator('.mb-inspector-title h3').innerText(),'孙吴','A new search selects the best match instead of retaining an old body mention');
 await searchFor('东吴');assert.equal(await page.locator('.mb-items-table tbody tr').first().getAttribute('data-key'),'entity:孙吴','Alias matches are shown first');
 await searchFor('孙吴');await page.getByRole('button',{name:'排序：类型',exact:true}).click();await idle();
 assert.notEqual(await page.locator('.mb-items-table tbody tr').first().getAttribute('data-key'),'entity:孙吴','Explicit column sorting still controls the result order');
 await page.getByRole('button',{name:'按相关度',exact:true}).click();await idle();assert.equal(await page.locator('.mb-items-table tbody tr').first().getAttribute('data-key'),'entity:孙吴');
 assert.deepEqual(errors,[]);
 console.log('Search UI: OK (native composition, asynchronous updates, selection, schema search, identity/alias ranking, inspector selection and relevance reset)');
} finally {
 await browser?.close();server.kill();await new Promise(resolve=>server.exitCode!=null?resolve():server.once('exit',resolve));
 if(path.dirname(root)===tmpdir()&&path.basename(root).startsWith('cepheus-browser-ime-'))await rm(root,{recursive:true,force:true});
}
