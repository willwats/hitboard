// removes retired screens: their declarations, wrapper layers and aliases (load-level statements only)
import fs from 'node:fs';import * as acorn from 'acorn';
const [, , FILE, OUT] = process.argv;
const html=fs.readFileSync(FILE,'utf8');const HOOK='<script>\n(function(){\n"use strict";\n';
const A=html.indexOf(HOOK)+'<script>\n'.length,B=html.indexOf('</script>',A);const src=html.slice(A,B);
const ast=acorn.parse(src,{ecmaVersion:'latest',ranges:true});
const T=new Set(['vPicks2','vPl4','vParl','vPicksOld257']);const STUB=new Set(['vToday']);
const isFn=n=>n&&(n.type==='FunctionExpression'||n.type==='ArrowFunctionExpression');
const isIIFE=s=>s.type==='ExpressionStatement'&&s.expression.type==='CallExpression'&&isFn(s.expression.callee)&&s.expression.arguments.length===0;
const cuts=[];const touched=new Set();
function scan(body,aliases,iife){
  for(const s of body){
    if(isIIFE(s)){scan(s.expression.callee.body.body,new Set(aliases),s);continue}
    const all=new Set([...T,...STUB,...aliases]);
    if(s.type==='FunctionDeclaration'&&(T.has(s.id.name)||STUB.has(s.id.name))){
      cuts.push({s:s.start,e:s.end,r:STUB.has(s.id.name)?'function '+s.id.name+"(){return ''} /* 2.4: retired screen; the name stays because render swaps other screens in through it */":''});if(iife)touched.add(iife);continue}
    if(s.type==='VariableDeclaration'){
      const al=s.declarations.filter(d=>d.init&&d.init.type==='Identifier'&&all.has(d.init.name));
      if(al.length){al.forEach(d=>aliases.add(d.id.name));
        if(al.length===s.declarations.length||s.declarations.every(d=>al.includes(d)||!d.init||d.init.type==='Literal')){cuts.push({s:s.start,e:s.end,r:''});if(iife)touched.add(iife)}
        else console.log('MIXED var kept:',src.slice(s.start,s.end).slice(0,120));}
      continue}
    if(s.type==='ExpressionStatement'&&s.expression.type==='AssignmentExpression'&&s.expression.left.type==='Identifier'&&(T.has(s.expression.left.name)||STUB.has(s.expression.left.name))){cuts.push({s:s.start,e:s.end,r:''});if(iife)touched.add(iife);continue}
  }
}
scan(ast.body[0].expression.callee.body.body,new Set(),null);
cuts.sort((a,b)=>a.s-b.s);
let out=src;for(const c of cuts.slice().reverse())out=out.slice(0,c.s)+c.r+out.slice(c.e);
console.log('cuts',cuts.length,'bytes',cuts.reduce((a,c)=>a+c.e-c.s-c.r.length,0));
for(const t of touched){const b=t.expression.callee.body.body;const left=b.filter(s=>!cuts.some(c=>c.s<=s.start&&s.end<=c.e));console.log('IIFE at',t.start,'left:',left.map(s=>src.slice(s.start,s.end).replace(/\s+/g,' ').slice(0,90)).join(' || ')||'(empty)')}
fs.writeFileSync(OUT,html.slice(0,A)+out+html.slice(B));
