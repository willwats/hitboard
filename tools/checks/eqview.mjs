// compares a view function (no arguments) from the app with its rebuilt merged version, in the same running app, under several settings
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import { chromium } from 'playwright';
const UA='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const [, , FILE, TESTJS, NAME, STATES] = process.argv;
const HOOK='<script>\n(function(){\n"use strict";\n';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hb-'));fs.writeFileSync(path.join(dir,'index.html'),fs.readFileSync(FILE,'utf8').replace(HOOK,HOOK+'window.__hbEval=function(c){return eval(c)};\n'));
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
const ctx=await b.newContext({userAgent:UA,viewport:{width:390,height:844},isMobile:true,serviceWorkers:'block',timezoneId:'America/New_York'});
await ctx.addInitScript(()=>{try{localStorage.setItem('hitboard.tour.v1','1');localStorage.setItem('hb.seen426',String(Date.now()))}catch(e){}});
await ctx.route(/^https:\/\/[^/]*espn\.com\//,async route=>{try{const r=await fetch(route.request().url(),{headers:{'user-agent':UA}});const body=Buffer.from(await r.arrayBuffer());await route.fulfill({status:r.status,headers:{'content-type':r.headers.get('content-type')||'application/json','access-control-allow-origin':'*'},body})}catch(e){try{await route.abort()}catch(x){}}});
const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto('file://'+path.join(dir,'index.html'));
// visit the screens first so their data loads
await p.waitForTimeout(15000);for(const t of ['props','picks','best','props']){await p.evaluate(t=>{const e=document.querySelector('[data-act="tab"][data-t="'+t+'"]');e&&e.click()},t);await p.waitForTimeout(20000)}
const res=await p.evaluate(async ({code,NAME,STATES})=>{const E=__hbEval;E(code);const S=E('S');const PAIRS=window.__blocks?window.__blocks.map(k=>[window['__blk'+k+'_after'],window['__blk'+k+'_merged'],'block '+k]):[[E(NAME),window.__mergedAll,'all']];const out={n:0,same:0,diff:[]};
  const keep={};Object.keys(STATES[0]).forEach(k=>keep[k]=S[k]);
  for(const st of STATES)for(const [F,M,lab] of PAIRS){Object.assign(S,st);
    /* let the screen finish its work (some screens work out a few more games each time they are drawn) */
    {let prev=null;for(let w=0;w<60;w++){let x;try{x=F()}catch(e){x='ERR'}if(x===prev)break;prev=x;await new Promise(r=>setTimeout(r,250))}}
    let b1,a,b2;try{b1=M()}catch(e){b1='ERR '+e.message}try{a=F()}catch(e){a='ERR '+e.message}try{b2=M()}catch(e){b2='ERR '+e.message}
    out.n++;if(a===b1||a===b2)out.same++;else{let i=0;while(i<a.length&&a[i]===b2[i])i++;out.diff.push(lab+' '+JSON.stringify(st)+' at '+i+': '+String(a).slice(i-40,i+80)+' ||| '+String(b2).slice(i-40,i+80))}
    await new Promise(r=>setTimeout(r,0))}
  Object.assign(S,keep);return out},{code:fs.readFileSync(TESTJS,'utf8'),NAME,STATES:JSON.parse(STATES)});
console.log(NAME,'compared',res.n,'settings; identical',res.same);res.diff.slice(0,4).forEach(d=>console.log('DIFF',d));console.log('errors',errs.length,errs.slice(0,2));await b.close();
