// 2.39: removes functions nothing uses any more, starting from the names in SEED. usage: node tools/sweep-unused.mjs index.html out.html (needs acorn, acorn-walk)
import fs from 'node:fs';import * as acorn from 'acorn';import * as walk from 'acorn-walk';
const [,,F,OUT]=process.argv;let html=fs.readFileSync(F,'utf8');const H='<script>\n(function(){\n"use strict";\n';
const isFn=n=>n&&/Function/.test(n.type);const SEED=/276$|276[A-Z]?$|^story295$|^hit295$|^mean295$|^median295$|^simCard|^simFly|^simPick293$|^simTxt293$|^simBuilt318$|^ps[A-Z]\w*33[67]$|^css337$|^CSS337$|^sim405Z$|^rho405$|^RHO405K?$|^DEF405$|^SIM/;
let total=0,names=new Set();
for(let round=1;round<40;round++){
 const A=html.indexOf(H)+9,B=html.indexOf('</script>',A),src=html.slice(A,B),ast=acorn.parse(src,{ecmaVersion:'latest'});
 const top=ast.body[0].expression.callee.body.body;const units=[];// {s,e,def,alias}
 const scan=(body)=>{for(const s of body){
  if(s.type==='ExpressionStatement'&&s.expression.type==='CallExpression'&&isFn(s.expression.callee)&&!s.expression.arguments.length&&s.expression.callee.body.type==='BlockStatement'){const inner=s.expression.callee.body.body;if(!inner.length){units.push({s:s.start,e:s.end,empty:1});continue}scan(inner);continue}
  if(s.type==='FunctionDeclaration')units.push({s:s.start,e:s.end,def:[s.id.name]});
  else if(s.type==='VariableDeclaration')for(const d of s.declarations){const whole=s.declarations.length===1;units.push({s:whole?s.start:d.start,e:whole?s.end:d.end,def:[d.id.name],node:d,multi:!whole&&s,pure:!d.init||['Literal','ObjectExpression','ArrayExpression','Identifier','FunctionExpression'].includes(d.init.type)||d.init.type==='UnaryExpression',of:d.init&&d.init.type==='Identifier'?d.init.name:null})}
  else if(s.type==='ExpressionStatement'&&s.expression.type==='AssignmentExpression'&&s.expression.left.type==='Identifier')units.push({s:s.start,e:s.end,def:[s.expression.left.name],asg:1,pure:isFn(s.expression.right)||s.expression.right.type==='Literal'});
 }};scan(top);
 const FN=[];walk.full(ast,x=>{if(isFn(x))FN.push(x)});const refs={};walk.ancestor(ast,{Identifier(n,_,an){(refs[n.name]=refs[n.name]||[]).push(n.start)},VariablePattern(n){(refs[n.name]=refs[n.name]||[]).push(n.start)}});
 const by={};units.forEach(u=>u.def&&u.def.forEach(n=>(by[n]=by[n]||[]).push(u)));
 const inU=(p,U)=>U.some(u=>p>=u.s&&p<u.e);let dead=new Set(),cuts=[];
 for(const n of Object.keys(by)){ if(!(SEED.test(n)||names.has(n)))continue;
  const U=by[n];if(U.some(u=>u.pure===false))continue;
  // aliases: var x=n directly
  const al=units.filter(u=>u.of===n);const all=U.concat(al.filter(a=>(refs[a.def[0]]||[]).every(p=>inU(p,U)||inU(p,[a])||!within(p,a))));
  const out=(refs[n]||[]).filter(p=>!inU(p,all));if(out.length)continue;dead.add(n);cuts.push(...all)}
 function within(p,a){ // same IIFE scope as alias
  if(a._w===undefined){let q=null;for(const x of FN)if(x.start<=a.s&&x.end>=a.e&&(!q||x.start>q.start))q=x;a._w=q}const best=a._w;return best&&best.start>ast.body[0].expression.callee.start?p>=best.start&&p<best.end:true}
 units.filter(u=>u.empty).forEach(u=>cuts.push(u));
 // names referenced in the dead code become candidates
 cuts.forEach(c=>{Object.keys(by).forEach(n=>{if((refs[n]||[]).some(p=>p>=c.s&&p<c.e))names.add(n)})});
 if(!cuts.length)break;
 cuts=[...new Set(cuts)].filter(c=>!c.multi||(()=>{return false})()).concat([...new Set(cuts.filter(c=>c.multi).map(c=>c.multi))].filter(m=>m.declarations.every(d=>cuts.some(c=>c.node===d))).map(m=>({s:m.start,e:m.end})));
 if(!cuts.length)break;
 cuts.sort((a,b)=>b.s-a.s);let o=src,k=0,lastS=Infinity;for(const c of cuts){if(c.e>lastS)continue;let e=c.e;if(o[e]===';')e++;o=o.slice(0,c.s)+o.slice(e);k+=e-c.s;lastS=c.s}
 total+=k;console.log('round',round,'removed',k,'bytes:',[...dead].join(' ').slice(0,900));html=html.slice(0,A)+o+html.slice(B);
}
console.log('TOTAL',total);fs.writeFileSync(OUT,html);
