// Run from a folder where acorn and acorn-walk can be imported (node_modules). See the 2.0 changelog entry.
// Merge the load-time layers of one function into one place.
//   node merge.mjs <in.html> <NAME> <out.html> [test.js]
// The function's original body becomes NAME__base. Each layer that has the usual shape
//   [pre statements]; var h = PREV(...args) | PREV.apply(this,arguments); [post statements]   (or: return F(PREV(...), ...))
// becomes one step { pre, post } in a single list right after the base, in the same order, with the layer's comment kept.
// NAME itself becomes: run every step's pre (outermost first, as before), the base, then every post (innermost first).
// A layer that does not have that shape stops the merge there; it and the layers after it stay as they were, wrapped around the
// merged function exactly as before. Writes a test snippet that builds the merged function under another name inside the
// original app, so both can be compared on the same data.
import fs from 'node:fs';import * as acorn from 'acorn';import * as walk from 'acorn-walk';
const [, , IN, NAME, OUT, TEST] = process.argv;
const html=fs.readFileSync(IN,'utf8');const HK='<script>\n(function(){\n"use strict";\n';const A=html.indexOf(HK)+8,B=html.indexOf('</script>',A);const src=html.slice(A,B);
const ast=acorn.parse(src,{ecmaVersion:'latest',onComment:[]});
const main=ast.body[0].expression.callee;
const T=n=>src.slice(n.start,n.end);
const isFn=n=>n&&(n.type==='FunctionExpression'||n.type==='ArrowFunctionExpression'||n.type==='FunctionDeclaration');
// parent map
const parent=new Map();(function mk(n,p){if(!n||typeof n.type!=='string')return;parent.set(n,p);for(const k in n){const v=n[k];if(Array.isArray(v))v.forEach(c=>c&&typeof c.type==='string'&&mk(c,n));else if(v&&typeof v.type==='string')mk(v,n)}})(ast,null);
const fnAnc=n=>{let p=parent.get(n);while(p&&!isFn(p))p=parent.get(p);return p};
// the base declaration
const decl=main.body.body.find(s=>s.type==='FunctionDeclaration'&&s.id.name===NAME);if(!decl)throw new Error('no declaration of '+NAME);
// the layers, in order
const layers=[];walk.full(ast,n=>{if(n.type==='AssignmentExpression'&&n.operator==='='&&n.left.type==='Identifier'&&n.left.name===NAME&&n.right.type==='FunctionExpression')layers.push(n)});
layers.sort((a,b)=>a.start-b.start);
// helpers
const declared=f=>{const s=new Set();(f.params||[]).forEach(p=>p.type==='Identifier'&&s.add(p.name));walk.recursive(f.body,null,{FunctionExpression(){},ArrowFunctionExpression(){},FunctionDeclaration(n){s.add(n.id.name)},VariableDeclarator(n,st,c){if(n.id.type==='Identifier')s.add(n.id.name);if(n.init)c(n.init,st)}});return s};
const mainNames=declared(main);
function freeIds(fn){ // identifiers used in fn that are not declared inside it (scope-aware enough for this code)
  const out=new Set();const vis=(f,loc)=>{const L=new Set([...loc,...declared(f)]);if(f.id&&f.type==='FunctionExpression')L.add(f.id.name);
    walk.recursive(f.body,null,{FunctionExpression(x){vis(x,L)},ArrowFunctionExpression(x){vis(x,L)},FunctionDeclaration(x){vis(x,L)},CatchClause(x,st,c){const L2=new Set(L);if(x.param&&x.param.type==='Identifier')L2.add(x.param.name);walk.recursive(x.body,null,{Identifier(y){if(!L2.has(y.name))out.add(y.name)},FunctionExpression(y){vis(y,L2)},ArrowFunctionExpression(y){vis(y,L2)},FunctionDeclaration(y){vis(y,L2)},MemberExpression(y,s2,c2){c2(y.object,s2);if(y.computed)c2(y.property,s2)},Property(y,s2,c2){if(y.computed)c2(y.key,s2);c2(y.value,s2)},VariableDeclarator(y,s2,c2){if(y.init)c2(y.init,s2)}})},
      Identifier(x){if(!L.has(x.name))out.add(x.name)},MemberExpression(x,st,c){c(x.object,st);if(x.computed)c(x.property,st)},Property(x,st,c){if(x.computed)c(x.key,st);c(x.value,st)},VariableDeclarator(x,st,c){if(x.init)c(x.init,st)}})};
  vis(fn,new Set());return out;}
const usesThisArgs=stmts=>{let bad=false;stmts.forEach(s=>walk.recursive(s,null,{FunctionExpression(){},FunctionDeclaration(){},ArrowFunctionExpression(){},ThisExpression(){bad=true},Identifier(x){if(x.name==='arguments')bad=true},MemberExpression(x,st,c){c(x.object,st);if(x.computed)c(x.property,st)},Property(x,st,c){if(x.computed)c(x.key,st);c(x.value,st)}}));return bad};
const hasReturn=stmts=>{let r=false;stmts.forEach(s=>walk.recursive(s,null,{FunctionExpression(){},FunctionDeclaration(){},ArrowFunctionExpression(){},ReturnStatement(){r=true}}));return r};
// the comment right above a statement
const commentBefore=pos=>{const t=src.slice(Math.max(0,pos-1500),pos);const m=t.match(/\/\*(?:(?!\*\/)[\s\S])*\*\/\s*(?:\(function\(\)\{\s*)?(?:var [^;]*;\s*)*$/);return m?m[0].replace(/\s*(\(function\(\)\{\s*)?(var [^;]*;\s*)*$/,'').trim():''};
const segs=[[]],report=[];let steps=segs[0];
for(let i=0;i<layers.length;i++){
  const L=layers[i],fn=L.right,why=[];
  const free=[...freeIds(fn)];
  // the variable holding the previous layer: a free identifier, declared in the layer's enclosing scope as NAME, called exactly once
  const encl=fnAnc(L);let prevName=null;
  const cands=free.filter(n=>n!==NAME&&new RegExp('(var |,)'+n.replace(/\$/g,'\\$')+'='+NAME+'[;,]').test(src));
  // find calls to a candidate
  const calls=[];walk.full(fn.body,x=>{if(x.type==='CallExpression'){const c=x.callee;let id=null;if(c.type==='Identifier')id=c.name;else if(c.type==='MemberExpression'&&!c.computed&&c.object.type==='Identifier'&&(c.property.name==='apply'||c.property.name==='call'))id=c.object.name;if(id&&cands.includes(id))calls.push({x,id})}});
  const ids=[...new Set(calls.map(c=>c.id))];
  if(ids.length!==1||calls.length!==1)why.push('calls the previous layer '+calls.length+' times ('+calls.map(c=>c.id).join(',')+')');
  else prevName=ids[0];
  // block-local names other than the previous-layer variable
  const blockLocal=free.filter(n=>n!==prevName&&!mainNames.has(n)&&!['window','document','localStorage','sessionStorage','JSON','Math','Date','Object','Array','String','Number','Promise','setTimeout','clearTimeout','setInterval','clearInterval','isFinite','isNaN','parseInt','parseFloat','navigator','location','fetch','encodeURIComponent','decodeURIComponent','RegExp','Error','Set','Map','requestAnimationFrame','getComputedStyle','console','Infinity','NaN','undefined','Boolean','escape','unescape','performance','Symbol','Intl','URL','Blob','FileReader','Image','alert','confirm','structuredClone','globalThis','history','screen','innerWidth','innerHeight','scrollTo','scrollY','CSS','Node','HTMLElement','Event','CustomEvent','MutationObserver','IntersectionObserver','ResizeObserver','TextDecoder','TextEncoder','atob','btoa','crypto','caches','indexedDB','queueMicrotask','WeakMap','WeakSet','Reflect','Proxy','BigInt','Uint8Array','ArrayBuffer','DataView','Float32Array','Int32Array','arguments','this'].includes(n));
  // a block-local helper that is a plain function using nothing else from the block is carried along with the step
  const carry=[];
  if(blockLocal.length&&encl){
    const left=blockLocal.filter(n=>{
      let found=null;walk.full(encl.body,x=>{if(x.type==='VariableDeclarator'&&x.id.type==='Identifier'&&x.id.name===n&&x.init&&(x.init.type==='FunctionExpression'||x.init.type==='ArrowFunctionExpression'))found=x});
      if(!found)return true;
      const fr=[...freeIds(found.init.type==='ArrowFunctionExpression'?{type:'FunctionExpression',params:found.init.params,body:found.init.body.type==='BlockStatement'?found.init.body:{type:'BlockStatement',body:[{type:'ReturnStatement',argument:found.init.body}]}}:found.init)];
      if(fr.some(f=>!mainNames.has(f)&&declared(encl).has(f)))return true;
      carry.push('var '+n+'='+T(found.init)+';');return false;
    });
    if(left.length)why.push('uses its block\'s own '+left.join(', '));
  }else if(blockLocal.length)why.push('uses its block\'s own '+blockLocal.join(', '));
  if(fn.params.some(p=>p.type!=='Identifier'))why.push('unusual parameters');
  let pre=[],post=[],hv='h',form='',fin=null;
  if(!why.length){
    const body=fn.body.body,call=calls[0].x;
    const idx=body.findIndex(s=>s.start<=call.start&&call.end<=s.end);const st=body[idx];
    const callOK=c=>{const cc=c.callee;if(cc.type==='Identifier')return c.arguments.length===fn.params.length&&c.arguments.every((a,k)=>a.type==='Identifier'&&a.name===fn.params[k].name);
      return cc.property.name==='apply'&&c.arguments.length===2&&c.arguments[0].type==='ThisExpression'&&c.arguments[1].type==='Identifier'&&c.arguments[1].name==='arguments'};
    if(!callOK(call))why.push('passes different arguments to the previous layer');
    else if(st.type==='VariableDeclaration'&&st.declarations[0].init===call&&st.declarations[0].id.type==='Identifier'){
      form='var';hv=st.declarations[0].id.name;pre=body.slice(0,idx);
      const rest=st.declarations.slice(1);post=(rest.length?[{text:'var '+rest.map(T).join(',')+';'}]:[]).concat(body.slice(idx+1).map(s=>({node:s})));
    }else if(st.type==='TryStatement'&&!st.handler&&st.finalizer&&st.block.body.length===1&&st.block.body[0].type==='ExpressionStatement'&&st.block.body[0].expression.type==='AssignmentExpression'&&st.block.body[0].expression.right===call&&st.block.body[0].expression.left.type==='Identifier'&&idx>0&&body[idx-1].type==='VariableDeclaration'&&body[idx-1].declarations.length===1&&!body[idx-1].declarations[0].init&&body[idx-1].declarations[0].id.name===st.block.body[0].expression.left.name){
      /* var h; try{ h = PREV(..) } finally { FIN } */
      form='tryfin';hv=st.block.body[0].expression.left.name;pre=body.slice(0,idx-1);fin=st.finalizer.body;post=body.slice(idx+1).map(s=>({node:s}));
    }else if(st.type==='ReturnStatement'&&idx===body.length-1){
      form='return';pre=body.slice(0,idx);post=[{text:'return '+src.slice(st.argument.start,call.start)+'h'+src.slice(call.end,st.argument.end)+';'}];
    }else why.push('calls the previous layer inside a larger statement');
    if(!why.length){
      if(hasReturn(pre))why.push('can return before calling the previous layer');
      if(usesThisArgs(pre)||usesThisArgs(post.filter(p=>p.node).map(p=>p.node))||(fin&&usesThisArgs(fin)))why.push('uses this/arguments');
      if(fin&&hasReturn(fin))why.push('returns from its finally');

      // a name declared in pre and used in post is fine (same step function)
    }
  }
  // the previous-layer variable must be used only by this layer (and set once from NAME)
  if(!why.length&&prevName){const re=new RegExp('(^|[^A-Za-z0-9_$.])'+prevName.replace(/\$/g,'\\$')+'(?![A-Za-z0-9_$])','g');const scope=encl?T(encl):src;const n=(scope.match(re)||[]).length;if(n!==2)why.push(prevName+' is used '+n+' times');}
  if(why.length){report.push('layer '+(i+1)+' (line '+html.slice(0,A+L.start).split('\n').length+') kept as it is: '+why.join('; '));segs.push([]);steps=segs[segs.length-1];continue}
  const preT=pre.map(T).join('\n    '),postT=post.map(p=>p.text||T(p.node)).join('\n      ');
  const pname=fn.params.map(p=>p.name).join(',')||'g';
  const cm=commentBefore(parent.get(L).start);
  const finT=fin?fin.map(T).join('\n      '):'';
  steps.push({L,prevName,code:(cm?'  '+cm.replace(/\n/g,'\n  ')+'\n':'')+'  function('+pname+'){'+(carry.length?'\n    '+carry.join('\n    '):'')+(preT?'\n    '+preT:'')+(fin?'\n    var '+hv+';':'')+'\n    return {'+(fin?'fin:function(){\n      '+finT+'\n    },':'')+'post:function('+hv+'){\n      '+postT+'\n    }};\n  }'});
}
const nonEmpty=segs.filter(x=>x.length);const merged=nonEmpty.reduce((a,x)=>a+x.length,0);
console.log(NAME+': '+layers.length+' layers, '+merged+' merged into '+nonEmpty.length+' block(s)'+(report.length?'\n'+report.join('\n'):''));
if(!merged)process.exit(0);
// every place that takes NAME's value at load time must be a merged layer's link (no one else may keep an in-between version)
const mergedLinks=new Set(nonEmpty.flat().map(st=>st.prevName));
// only copies made while the app starts matter: a copy made inside a function that runs later gets the finished version
const loadTime=x=>{let f=fnAnc(x);while(f&&f!==main){const p=parent.get(f);if(!(p&&p.type==='CallExpression'&&p.callee===f))return false;f=fnAnc(f)}return true};
const captures=[];walk.full(ast,x=>{if(x.type==='VariableDeclarator'&&x.init&&x.init.type==='Identifier'&&x.init.name===NAME&&loadTime(x))captures.push({n:x.id.name,pos:x.start});if(x.type==='AssignmentExpression'&&x.right.type==='Identifier'&&x.right.name===NAME&&x.left.type==='Identifier'&&loadTime(x))captures.push({n:x.left.name,pos:x.start})});
const allLinks=new Set(layers.map(L=>{const f=[...freeIds(L.right)];return f.find(n=>new RegExp('(var |,)'+n.replace(/\$/g,'\\$')+'='+NAME+'[;,]').test(src))}));
const strangers=captures.filter(c=>!allLinks.has(c.n));
if(strangers.length){console.log('stopped: other code keeps a copy of '+NAME+': '+strangers.map(c=>c.n).join(', '));process.exit(2)}
const disp=(stepsName,baseCall)=>'function(){\n  var t=this,a=arguments,S=('+stepsName+'||[]),P=new Array(S.length),i,j;\n  for(i=S.length-1;i>=0;i--)P[i]=S[i].apply(t,a);\n  try{\n    var h='+baseCall+'.apply(t,a);\n    for(i=0;i<S.length;i++){var f=P[i].fin;if(f){P[i].fin=null;f()}h=P[i].post(h)}\n    return h;\n  }finally{for(j=0;j<P.length;j++)if(P[j]&&P[j].fin){var f2=P[j].fin;P[j].fin=null;f2()}}\n}';
const edits=[];const tests=[];
nonEmpty.forEach((seg,si)=>{
  const sn=NAME+'__steps'+(si?si+1:'');
  const list='var '+sn+'=[\n'+seg.map(st=>st.code).join(',\n')+'\n];\n';
  if(segs.indexOf(seg)===0){
    const baseText='function '+NAME+'__base'+src.slice(decl.id.end,decl.end);
    edits.push({s:decl.start,e:decl.end,r:'/* merged '+NAME+' (2.0): the base, then '+seg.length+' steps that used to be separate layers, in the order they ran.\n   Each step runs its "before" part first (outermost first, as the layers did), then its post part changes the finished page. */\n'+baseText+'\n'+list+'function '+NAME+disp(sn,NAME+'__base').slice(8)});
    tests.push({base:baseText.replace('function '+NAME+'__base','function __b0'),list:list.replace('var '+sn,'var __s0'),disp:disp('__s0','__b0')});
  }else{
    const first=seg[0].L,stmt=parent.get(first);
    const bn=NAME+'__below'+(si+1);
    edits.push({s:stmt.start,e:stmt.end,r:'/* merged '+NAME+' block '+(si+1)+' (2.0): '+seg.length+' more steps on top of the layer above */\nvar '+bn+'='+NAME+';\n'+list+NAME+'='+disp(sn,bn)+';'});
    seg.slice(1).forEach(st=>{const p2=parent.get(st.L);edits.push({s:p2.start,e:p2.end,r:'/* '+NAME+' step moved into merged block '+(si+1)+' */'})});
  }
  if(segs.indexOf(seg)===0)seg.forEach(st=>{const p2=parent.get(st.L);if(p2.type!=='ExpressionStatement')throw new Error('layer is not a statement');edits.push({s:p2.start,e:p2.end,r:'/* '+NAME+' step moved into the merged '+NAME+' */'})});
});
edits.sort((a,b)=>b.s-a.s);for(let k=1;k<edits.length;k++)if(edits[k].e>edits[k-1].s)throw new Error('overlapping edits');
let out=src;for(const e of edits)out=out.slice(0,e.s)+e.r+out.slice(e.e);
fs.writeFileSync(OUT,html.slice(0,A)+out+html.slice(B));
if(TEST&&process.env.BLOCKTEST){
  const hooks=[];const tb=[];let bi=0;
  nonEmpty.forEach((seg,si)=>{const firstStmt=parent.get(seg[0].L),lastStmt=parent.get(seg[seg.length-1].L);
    if(segs.indexOf(seg)!==0)hooks.push({at:firstStmt.start,t:'window.__blk'+si+'_before='+NAME+';'});
    hooks.push({at:lastStmt.end,t:'window.__blk'+si+'_after='+NAME+';'});
    const sn='__bs'+si;tb.push('var '+sn+'=[\n'+seg.map(st=>st.code).join(',\n')+'\n];\nwindow.__blk'+si+'_merged=(function(below){return '+disp(sn,'below')+'})('+(segs.indexOf(seg)===0?'__b0':'window.__blk'+si+'_before')+');');});
  hooks.push({at:main.body.end-1,t:'\n;(function(){var f='+NAME+';window.__args=[];'+NAME+'=function(){try{if(window.__args.length<400)window.__args.push(Array.prototype.slice.call(arguments))}catch(e){}return f.apply(this,arguments)}})();\n'});
  hooks.sort((a,b)=>b.at-a.at);let o2=src;for(const hk of hooks)o2=o2.slice(0,hk.at)+hk.t+o2.slice(hk.at);
  fs.writeFileSync(TEST.replace(/\.js$/,'.orig.html'),html.slice(0,A)+o2+html.slice(B));
  fs.writeFileSync(TEST,'(function(){\n'+(tests[0]?tests[0].base:'')+'\n'+tb.join('\n')+'\nwindow.__blocks='+JSON.stringify(nonEmpty.map((x,si)=>si))+';\n})();');
}else if(TEST){
  // rebuild the whole new chain under other names inside the ORIGINAL app: blocks for merged runs, kept layers as they were
  let code='(function(){\n'+tests[0].base+'\nvar cur;\n';let si=0;
  segs.forEach((seg,k)=>{
    if(seg.length){const sn='__s'+si;code+='var '+sn+'=[\n'+seg.map(st=>st.code).join(',\n')+'\n];\n';
      code+='cur=(function(below){return '+disp(sn,'below')+'})('+(k===0?'__b0':'cur')+');\n';si++}
    if(k<segs.length-1){ // the kept layer that ended this run
      const idx=layers.indexOf((segs[k+1][0]||{}).L)-1;const keptL=layers.filter(L=>!segs.flat().some(st=>st.L===L))[k];
      if(keptL){const f=[...freeIds(keptL.right)];const pv=f.find(n=>new RegExp('(var |,)'+n.replace(/\$/g,'\\$')+'='+NAME+'[;,]').test(src));
        code+='cur=(function('+pv+'){return '+T(keptL.right)+'})(cur);\n'}
    }
  });
  code+='window.__mergedAll=cur;\n})();';fs.writeFileSync(TEST,code);
}
console.log('wrote',OUT);
