// replays real calls (recorded while using the app) into each merged block and its original, inside the same running app
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import { chromium } from 'playwright';
const UA='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const [, , FILE, TESTJS, NAME] = process.argv;
const HOOK='<script>\n(function(){\n"use strict";\n';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hb-'));fs.writeFileSync(path.join(dir,'index.html'),fs.readFileSync(FILE,'utf8').replace(HOOK,HOOK+'window.__hbEval=function(c){return eval(c)};\n'));
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
const ctx=await b.newContext({userAgent:UA,viewport:{width:390,height:844},isMobile:true,serviceWorkers:'block',timezoneId:'America/New_York'});
await ctx.addInitScript(()=>{try{localStorage.setItem('hitboard.tour.v1','1');localStorage.setItem('hb.seen426',String(Date.now()))}catch(e){}});
await ctx.route(/^https:\/\/[^/]*espn\.com\//,async route=>{try{const r=await fetch(route.request().url(),{headers:{'user-agent':UA}});const body=Buffer.from(await r.arrayBuffer());await route.fulfill({status:r.status,headers:{'content-type':r.headers.get('content-type')||'application/json','access-control-allow-origin':'*'},body})}catch(e){try{await route.abort()}catch(x){}}});
const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto('file://'+path.join(dir,'index.html'));await p.waitForTimeout(15000);
const tab=t=>p.evaluate(t=>{const e=document.querySelector('[data-act="tab"][data-t="'+t+'"]');e&&e.click()},t);
const btn=re=>p.evaluate(s=>{const r=new RegExp(s);const e=[...document.querySelectorAll('#view button')].find(b=>r.test(b.innerText.trim()));e&&e.click();return !!e},re);
await tab('best');await p.waitForTimeout(20000);await btn('^Parlays$');await p.waitForTimeout(5000);
await tab('props');await p.waitForTimeout(20000);await btn('^All props$');await p.waitForTimeout(8000);await btn('^Parlays$');await p.waitForTimeout(5000);
await tab('games');await p.waitForTimeout(3000);
for(let k=0;k<3;k++){await p.evaluate(k=>{const e=document.querySelectorAll('#view [data-act="fgame"]')[k];e&&e.click()},k);await p.waitForTimeout(6000);await p.evaluate(()=>{const c=document.querySelector('[data-act="close"]');c&&c.click()});await p.waitForTimeout(800)}
const sheets=async()=>{for(const sel of ['[data-act="pbk"]','[data-act="prof"]']){for(let k=0;k<4;k++){const ok=await p.evaluate(({sel,k})=>{const e=document.querySelectorAll('#view '+sel+', #sheet '+sel)[k];if(e){e.click();return true}return false},{sel,k});if(!ok)break;await p.waitForTimeout(2500);await p.evaluate(()=>{const c=document.querySelector('[data-act="close"]');c&&c.click()});await p.waitForTimeout(600)}}};
await tab('props');await p.waitForTimeout(3000);await btn('^Best props$');await p.waitForTimeout(3000);await sheets();
await tab('games');await p.waitForTimeout(2000);
for(let k=0;k<3;k++){await p.evaluate(k=>{const e=document.querySelectorAll('#view [data-act="fgame"]')[k];e&&e.click()},k);await p.waitForTimeout(5000);
  for(const sel of ['[data-act="pbk"]','[data-act="prof"]']){const ok=await p.evaluate(sel=>{const e=document.querySelector('#sheet '+sel+', .sheet '+sel);if(e){e.click();return true}return false},sel);if(ok)await p.waitForTimeout(2500)}
  await p.evaluate(()=>{const c=document.querySelector('[data-act="close"]');c&&c.click()});await p.waitForTimeout(800)}
await tab('picks');await p.waitForTimeout(4000);
await p.evaluate(()=>{const E=__hbEval;let P=[];try{P=E('propBets293')(E('gdTest')())||[]}catch(e){}const seen={};let n=0;
  for(const x of P){try{const lg=x.g&&x.g.lg,nm=x.pn||x.n,tm=(x.o&&x.o.r&&x.o.r.t)||x.team||x.tm||(typeof x.t==='string'?x.t:null)||(x.o&&(x.o.team||x.o.t))||(x.px&&(x.px.team||x.px.t));if(!lg||!nm||seen[nm])continue;seen[nm]=1;
    if(!E('pmBlocks')(lg,nm,tm).length)continue;E('pmSheet')({type:'pm',n:nm,lg:lg,team:tm});if(++n>=12)break}catch(e){}}
  window.__pmTried=n+' of '+P.length+' keys '+(P[0]?Object.keys(P[0]).join(','):'')+' o:'+(P[0]&&P[0].o?Object.keys(P[0].o).join(','):'')});
await p.evaluate(()=>{const E=__hbEval;const L=['nfl','nba','ncaamb','ncaafb','nhl'];
  for(const lg of L){try{E('legList')(lg)}catch(e){}
    let C=[];try{C=E('spCats')(lg)}catch(e){}
    for(const c of C.slice(0,4)){let R=[];try{R=E('spRows')(lg,c[0])||[]}catch(e){}R.slice(0,4).forEach(r=>{try{E('spCard')(r)}catch(e){}});try{E('pbRows')(lg,c[0])}catch(e){}}}});
console.log('pm sheets drawn',await p.evaluate(()=>window.__pmTried));
const res=await p.evaluate(async ({code})=>{const E=__hbEval;E(code);
  const ser=v=>{const seen=new WeakSet();let t;try{t=JSON.stringify(v,(k,x)=>{if(typeof x==='function')return 'fn';if(x&&typeof x==='object'){if(seen.has(x))return 'cycle';seen.add(x)}return x})}catch(e){t='unserializable:'+String(v)}
    /* button ids are handed out one by one on every call, so they always differ between two calls */
    return String(t).replace(/data-k=\\"r\d+\\"/g,'data-k=r').replace(/data-k="r\d+"/g,'data-k=r')};
  const calls=(window.__args||[]);const uniq=[];const keys=new Set();calls.forEach(a=>{const k=ser(a);if(!keys.has(k)){keys.add(k);uniq.push(a)}});
  const out={recorded:calls.length,unique:uniq.length,n:0,same:0,diff:[]};
  for(const k of window.__blocks){const F=window['__blk'+k+'_after'],M=window['__blk'+k+'_merged'];if(!F||!M){out.diff.push('block '+k+' missing');continue}
    for(const a of uniq.slice(0,120)){let b1,x,b2;try{b1=ser(M.apply(null,a))}catch(e){b1='ERR '+e.message}try{x=ser(F.apply(null,a))}catch(e){x='ERR '+e.message}try{b2=ser(M.apply(null,a))}catch(e){b2='ERR '+e.message}
      out.n++;if(x===b1||x===b2)out.same++;else if(out.diff.length<4){let i=0;while(i<x.length&&x[i]===b2[i])i++;out.diff.push('block '+k+' at '+i+': '+x.slice(Math.max(0,i-50),i+70)+' ||| '+b2.slice(Math.max(0,i-50),i+70))}
      if(out.n%20===0)await new Promise(r=>setTimeout(r,0))}}
  return out},{code:fs.readFileSync(TESTJS,'utf8')});
console.log(NAME,'calls recorded',res.recorded,'unique',res.unique,'| compared',res.n,'identical',res.same);res.diff.forEach(d=>console.log('DIFF',d));console.log('errors',errs.length,errs.slice(0,2));await b.close();
