// compares NAME(args) from the app with the rebuilt merged version, inside the same running app, for many inputs
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import { chromium } from 'playwright';
const UA='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const [, , FILE, TESTJS, MODE] = process.argv;
const HOOK='<script>\n(function(){\n"use strict";\n';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hb-'));fs.writeFileSync(path.join(dir,'index.html'),fs.readFileSync(FILE,'utf8').replace(HOOK,HOOK+'window.__hbEval=function(c){return eval(c)};\n'));
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
const ctx=await b.newContext({userAgent:UA,viewport:{width:390,height:844},isMobile:true,serviceWorkers:'block',timezoneId:'America/New_York'});
await ctx.addInitScript(()=>{try{localStorage.setItem('hitboard.tour.v1','1');localStorage.setItem('hb.seen426',String(Date.now()))}catch(e){}});
await ctx.route(/^https:\/\/[^/]*espn\.com\//,async route=>{try{const r=await fetch(route.request().url(),{headers:{'user-agent':UA}});const body=Buffer.from(await r.arrayBuffer());await route.fulfill({status:r.status,headers:{'content-type':r.headers.get('content-type')||'application/json','access-control-allow-origin':'*'},body})}catch(e){try{await route.abort()}catch(x){}}});
const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto('file://'+path.join(dir,'index.html'));await p.waitForTimeout(60000);
const code=fs.readFileSync(TESTJS,'utf8');
const res=await p.evaluate(async ({code,MODE})=>{const E=__hbEval;E(code);const S=E('S'),kind=E('kind'),F=E('feedSheet'),M=window.__mergedAll;
  const all=[];Object.keys(S.feed).forEach(lg=>(S.feed[lg]||[]).forEach(g=>all.push(g)));
  const pick=[];const by={};all.forEach(g=>{const k=g.lg+'|'+kind(g);by[k]=(by[k]||0)+1;if(by[k]<=6)pick.push(g)});
  const out={n:0,same:0,diff:[]};
  for(const g of pick){for(const withSheet of [false,true]){
    S.sheet=withSheet?{type:'game',id:g.id}:null;
    let b1,a,b2;try{b1=M(g)}catch(e){b1='ERR '+e.message}
    try{a=F(g)}catch(e){a='ERR '+e.message}
    try{b2=M(g)}catch(e){b2='ERR '+e.message}
    out.n++;
    if(a===b2||a===b1)out.same++;else{let i=0;while(i<a.length&&a[i]===b2[i])i++;out.diff.push(g.lg+' '+kind(g)+' '+g.id+(withSheet?' (open)':'')+' at '+i+': '+String(a).slice(i-40,i+60)+' ||| '+String(b2).slice(i-40,i+60))}
    await new Promise(r=>setTimeout(r,0));
  }}
  S.sheet=null;out.kinds=by;return out},{code,MODE});
console.log('compared',res.n,'pages; identical',res.same);console.log('games by league and state',JSON.stringify(res.kinds));res.diff.slice(0,6).forEach(d=>console.log('DIFF',d));
console.log('errors',errs.length,errs.slice(0,3));await b.close();
