import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const repo=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { chromium }=createRequire(path.join(repo,'target/browser-check/package.json'))('playwright');
const root=await mkdtemp(path.join(tmpdir(),'cepheus-mixed-ui-'));
await writeFile(path.join(root,'facts.cep'),'Faction F0\n  name: Zero\n  alternate: Another\nPerson P0\n  owner: @F0\n');
const server=spawn(process.env.CEPHEUS_BIN??path.join(repo,'target','release',process.platform==='win32'?'cepheus.exe':'cepheus'),['serve','--root',root,'--port','0'],{windowsHide:true,env:{...process.env,CEPHEUS_WEB_DIR:path.join(repo,'web')}});
const base=await new Promise((resolve,reject)=>{server.on('error',reject);server.stdout.on('data',chunk=>{const match=String(chunk).match(/listening on (http:\/\/[^\s]+)/);if(match)resolve(match[1]);});});
const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'msedge'}:{})});const context=await browser.newContext({viewport:{width:1200,height:820},locale:'zh-CN'});
const legacy=await context.newPage();
// Reproduce the pre-relations client's old preference schema and storage writer.
await legacy.route('**/legacy',route=>route.fulfill({contentType:'text/html',body:`<button id="save">Save old view</button><p id="writes">0</p><script>
const key='cepheus.browser:.';
function saveOld(){const saved=JSON.parse(localStorage.getItem(key)||'{}'),views={};for(const [id,view] of Object.entries(saved.views||{})){const columns=Array.isArray(view.columns)&&view.columns.every(Array.isArray)?view.columns:null;views[id]={...(columns?{columns}:{}),...(view.sort&&!view.sort.field?.relation?{sort:view.sort}:{})};}localStorage.setItem(key,JSON.stringify({...saved,views}));document.querySelector('#writes').textContent=String(Number(document.querySelector('#writes').textContent)+1);}
document.querySelector('#save').onclick=saveOld;
window.addEventListener('storage',event=>{if(event.key===key&&event.newValue?.includes('"relations"'))saveOld();});
localStorage.setItem(key,JSON.stringify({mode:'schema',kind:'object',type:'Faction',source:'',views:{'["object","Faction"]':{columns:[['name']]}}}));
</script>`}));
await legacy.goto(base+'legacy');const page=await context.newPage();page.setDefaultTimeout(10000);
async function idle(){await page.waitForSelector('.model-browser[aria-busy="false"] .mb-table');}
try{
 await page.goto(base+'browser.html?project=.');await idle();
 assert.equal(await page.locator('[data-column-checkbox]:checked').count(),1,'Legacy checked columns are migrated rather than replaced with defaults');
 await page.getByRole('button',{name:'＋ 关联字段',exact:true}).click();await page.locator('dialog button[type=submit]:enabled').waitFor();
 await page.getByLabel('字段名称',{exact:true}).fill('相关人物');await page.getByRole('button',{name:'添加',exact:true}).click();await idle();
 await page.waitForTimeout(250);
 const visible=await page.getByLabel('在表格中显示：相关人物',{exact:true}).count();
 console.log(JSON.stringify({relationVisibleAfterLegacyTabEvent:visible,legacyWrites:await legacy.locator('#writes').innerText()}));
 assert.equal(visible,1,'A legacy open tab must not erase newly added relation rules');
 await legacy.locator('#save').click();await page.waitForTimeout(100);
 await page.locator('[data-mode="items"]').click();await idle();assert.equal(await page.getByLabel('排序：相关人物',{exact:true}).count(),1);
 await page.locator('[data-mode="schema"]').click();await idle();assert.equal(await page.getByLabel('在表格中显示：相关人物',{exact:true}).count(),1);
 await page.reload();await idle();assert.equal(await page.getByLabel('在表格中显示：相关人物',{exact:true}).count(),1);
 await page.getByRole('button',{name:'相关人物',exact:true}).click();await page.getByRole('button',{name:'移除关联',exact:true}).click();await idle();
 assert.equal(await page.getByLabel('在表格中显示：相关人物',{exact:true}).count(),0);
 const recovery={id:'recovered_people',name:'相关人物',targetType:'Person',property:['owner'],display:'list'};
 const recoveryUrl=base+'browser.html?'+new URLSearchParams({project:'.',type:'Faction',mode:'schema',addRelation:JSON.stringify(recovery)});
 await page.goto(recoveryUrl);await page.waitForSelector('[data-column-checkbox][aria-label="在表格中显示：相关人物"]');await idle();
 assert.equal(new URL(page.url()).searchParams.has('addRelation'),false,'A restoration link is consumed once');
 await page.goto(recoveryUrl);await idle();
 assert.equal(await page.getByLabel('在表格中显示：相关人物',{exact:true}).count(),1,'Reopening a restoration link does not duplicate the field');
 const restored=await page.evaluate(()=>JSON.parse(localStorage.getItem('cepheus.browser.v2:.')));
 assert.equal(restored.version,2);assert.equal(restored.views['["object","Faction"]'].relations.length,1);
 assert.deepEqual(restored.views['["object","Faction"]'].columns[0],['name'],'Restoration keeps existing checked columns');
 await page.getByRole('button',{name:'关联',exact:true}).click();await page.locator('dialog button[type=submit]:enabled').waitFor();
 await page.getByLabel('显示方式',{exact:true}).selectOption('count');await page.getByRole('button',{name:'保存',exact:true}).click();await idle();
 await page.goto(recoveryUrl);await idle();
 const kept=await page.evaluate(()=>JSON.parse(localStorage.getItem('cepheus.browser.v2:.')));
 assert.equal(kept.views['["object","Faction"]'].relations.length,1);assert.equal(kept.views['["object","Faction"]'].relations[0].display,'count','Recovery preserves an existing display choice');
 await page.getByRole('button',{name:'恢复默认',exact:true}).click();await idle();await legacy.locator('#save').click();await page.reload();await idle();
 assert.equal(await page.locator('[data-column-checkbox]:checked').count(),2,'An intentional reset does not remigrate stale legacy choices');
 console.log('Mixed-version UI: passed (migration, old-schema writer, mode switches, reload, one-shot recovery, deduplication and reset)');
}finally{await browser.close();server.kill();if(path.dirname(root)===tmpdir()&&path.basename(root).startsWith('cepheus-mixed-ui-'))await rm(root,{recursive:true,force:true});}
