'use strict';
// Tests execute the actual production source, not copied statistical functions.
// Scriptable native APIs are mocked; these tests cannot verify native rendering.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../DuoFoldAnalytics.js'), 'utf8');
const marker = '\ntry{\n  const a=await load();';
const split = source.lastIndexOf(marker);
assert.ok(split > 0, 'Production entry point changed; update test adapter');
new vm.Script('(async()=>{\n'+source+'\n})()');
const date = (y,m,d,h=0,min=0,s=0)=>new Date(y,m-1,d,h,min,s);
const event = (t,e)=>'sample,'+e+','+(+t/1000);
const session = (t,seconds)=>[event(t,'open'),event(+t+seconds*1000,'closed')];
const csv = (...rows)=>rows.flat(Infinity).join('\n');
function boot({now=date(2026,12,6,23,30), raw='', family=null, files=new Map(), enabled=false, mod=1}={}){
  let reads=0, drawings=0, shares=0;
  class Clock extends Date { constructor(...args){super(...(args.length?args:[+now]));} static now(){return +now;} }
  const noop=()=>{};
  class Color {static white(){return new Color();}}
  class Rect {constructor(x,y,width,height){Object.assign(this,{x,y,width,height});}}
  class Size {constructor(width,height){Object.assign(this,{width,height});}}
  class DrawContext {
    constructor(){drawings++;this.rects=[];}
    setFont(){} setTextColor(){} setTextAlignedCenter(){} setTextAlignedRight(){} setTextAlignedLeft(){}
    setFillColor(){} setStrokeColor(){} setLineWidth(){} addPath(){} strokePath(){}
    check(r){for(const n of [r.x,r.y,r.width,r.height])assert.ok(Number.isFinite(n));assert.ok(r.width>=0&&r.height>=0);assert.ok(r.x>=-0.01&&r.y>=-0.01&&r.x+r.width<=this.size.width+0.01&&r.y+r.height<=this.size.height+0.01,JSON.stringify(r));}
    fillRect(r){this.check(r);} drawTextInRect(s,r){this.check(r);this.rects.push({s,...r});}
    getImage(){return {size:this.size,opaque:this.opaque,scale:this.respectScreenScale,rects:this.rects};}
  }
  const local={documentsDirectory:()=>'/local',temporaryDirectory:()=>'/tmp',joinPath:(a,b)=>a+'/'+b,readString:p=>{if(!files.has(p))throw Error('missing');return files.get(p);},writeString:(p,v)=>files.set(p,v),fileSize:p=>Buffer.byteLength(files.get(p)||''),fileExists:p=>files.has(p),remove:p=>files.delete(p)};
  const cloud={...local,bookmarkedPath:()=>'/data',fileExists:()=>true,modificationDate:()=>new Date(mod),fileSize:()=>Buffer.byteLength(raw),isFileDownloaded:()=>true,readString:()=>{reads++;return raw;},writeString:()=>{throw Error('Raw data must be read only');}};
  const ctx={Date:Clock,FileManager:{iCloud:()=>cloud,local:()=>local},config:{runsInWidget:!!family,widgetFamily:family},ListWidget:class{},Color,Rect,Size,DrawContext,Point:class{},Path:class{move(){} addLine(){}},Font:{systemFont:n=>n,boldSystemFont:n=>n},Keychain:{contains:()=>true,get:()=>String(enabled)},ShareSheet:{present:async()=>{shares++;}},console};
  const api=vm.runInNewContext(source.slice(0,split)+'\n;({analyze,classify,bucket,load,renderShareCard,shareCard,saveDiagnostic,diag})',ctx);
  return {...api,files,reads:()=>reads,drawings:()=>drawings,shares:()=>shares};
}
const plain=x=>JSON.parse(JSON.stringify(x));
test('parser: empty, header only, whitespace, duplicate, unordered and pending events',()=>{
  const a=boot();
  for(const raw of ['', 'date,event,timestamp'])assert.throws(()=>a.analyze(raw),/CSV/);
  const t=date(2026,12,6,10);
  const r=a.analyze(csv(event(+t+60000,'closed'),event(t,' open '),event(+t+1000,'open'),event(+t+62000,'closed'),event(+t+120000,'open')));
  assert.equal(r.today.n,2);assert.equal(r.today.time,60000);assert.equal(r.today.avg,60000);assert.equal(r.ignored,2);assert.equal(r.pending,+t+120000);
});
test('cross-midnight: opening count and complete session mean vs clipped duration',()=>{
  const r=boot().analyze(csv(session(date(2026,12,5,23,59,59),2),session(date(2026,12,6,10),600)));
  assert.equal(r.today.n,1);assert.equal(r.today.time,601000);assert.equal(r.today.avg,600000);assert.equal(r.today.long,600000);
});
test('cross-week, month and year duration conservation',()=>{
  let r=boot({now:date(2026,12,7,12)}).analyze(csv(session(date(2026,12,6,23,30),3600)));
  assert.equal(r.week.time,1800000);assert.equal(r.all.time,3600000);assert.equal(r.week.n,0);
  r=boot({now:date(2027,1,1,12)}).analyze(csv(session(date(2026,12,31,23,30),3600)));
  assert.equal(r.month.time,1800000);assert.equal(r.all.time,3600000);
});
test('DST wall-clock comparison and short prior month',()=>{
  const now=date(2026,11,1,23,30);
  let r=boot({now}).analyze(csv(session(date(2026,10,18,12),60),session(date(2026,10,25,23,15),60),session(date(2026,11,1,23,15),60)));
  assert.ok(r.reports[0].prior);assert.equal(r.reports[0].prior.n,1);
  r=boot({now:date(2026,3,31,12)}).analyze(csv(session(date(2026,1,1,12),60),session(date(2026,3,31,10),60)));
  assert.equal(r.reports[1].prior,null);assert.equal(r.reports[1].priorReason,'基期无对应日期');
});
test('profile classification: all threshold combinations and duration bins',()=>{
  const a=boot();
  for(const [f,fi] of [[7.999,0],[8,1],[15,1],[15.001,2]])for(const [s,si] of [[89.999,0],[90,1],[900,1],[900.001,2]])assert.deepEqual(plain(a.classify(f,s)),[fi,si]);
  assert.deepEqual([0,89.999,90,479.999,480,900,900.001].map(a.bucket),[0,0,1,1,2,2,3]);
  assert.equal(a.analyze(csv(session(date(2026,12,6,10),60))).behavior.valid,false);
  const rows=[session(date(2026,11,30,12),60)];
  for(let d=1;d<=5;d++)for(let h=8;h<12;h++)rows.push(session(date(2026,12,d,h),120));
  const b=a.analyze(csv(rows)).behavior;
  assert.equal(b.valid,true);assert.equal(b.days,5);assert.equal(b.sessionCount,20);assert.equal(b.opensPerDay,4);assert.equal(b.type,'低频适中型');
});
test('cache reuse, invalidation and disabled diagnostics',async()=>{
  const raw=csv(session(date(2026,12,6,10),60)),files=new Map();
  let a=boot({raw,files,family:'extraLargePortrait'});
  await a.load();assert.equal(a.reads(),1);assert.equal(a.drawings(),0);
  a.saveDiagnostic();assert.ok([...files.keys()].every(p=>!p.includes('performance')));
  a=boot({raw,files,family:'small',enabled:true});
  assert.equal((await a.load()).today.n,1);assert.equal(a.reads(),0);assert.equal(a.diag.cache,'hit');assert.equal(a.diag.cacheMode,'portrait');
  a.saveDiagnostic();assert.ok([...files.keys()].some(p=>p.includes('performance')));
  a=boot({raw:raw+'\n'+csv(session(date(2026,12,6,11),60)),files,family:'small'});
  assert.equal((await a.load()).today.n,2);assert.equal(a.reads(),1);
});
test('five share templates, two exact dimensions; no drawing during analysis',async()=>{
  const a=boot(),r=a.analyze(csv(session(date(2026,12,1,10),60),session(date(2026,12,6,10),600)));
  assert.equal(a.drawings(),0);
  for(const kind of ['today','profile','heatmap','weekly','overview'])for(const ratio of ['square','portrait']){
    const im=a.renderShareCard(r,kind,ratio);
    assert.equal(im.size.width,1080);assert.equal(im.size.height,ratio==='square'?1080:1440);
    assert.equal(im.opaque,true);assert.equal(im.scale,false);
    const labels=im.rects.filter(x=>/^周[一二三四五六日]$/.test(x.s)&&x.x===64);
    for(let i=1;i<labels.length;i++)assert.ok(labels[i-1].y+labels[i-1].height<=labels[i].y+0.01);
  }
  assert.equal(a.drawings(),10);assert.throws(()=>a.renderShareCard(r,'invalid','square'));
  await a.shareCard(r,'today','square');assert.equal(a.shares(),1);assert.equal(a.files.size,0);
});
test('benchmark: 1/3/5 years, informational timings only',()=>{
  const a=boot();
  for(const years of [1,3,5]){
    const rows=[];
    for(let d=365*years;d>0;d--)for(let i=0;i<20;i++){const t=date(2026,12,6,8);t.setDate(t.getDate()-d);t.setMinutes(i*20);rows.push(...session(t,120));}
    const raw=csv(rows),start=performance.now(),r=a.analyze(raw);
    assert.equal(r.all.n,365*years*20);
    assert.equal(r.all.time,365*years*20*120000);
    console.log('benchmark',years,'years',rows.length,'events',Math.round(performance.now()-start),'ms');
  }
});
