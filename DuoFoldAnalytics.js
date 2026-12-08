// Duo Fold Analytics v3.1.1 — Public Edition
// Copyright © 2026. Published through anndi.org (GitHub: nAODI).
// All rights not expressly granted are reserved.
// Personal Use License v1.0
// SPDX-License-Identifier: LicenseRef-DuoFold-Personal-1.0
// Free for personal use and private modification.
// Redistribution and commercial use require permission,
// except as permitted by the license.
// Full license: https://github.com/nAODI/duo-fold-analytics/blob/main/LICENSE
// Project blog: https://anndi.org/
// Duo Fold Analytics — published via anndi.org
// Designed for CSV logs produced by Folds: https://bttnns.com/folds/
// v3.1: reliability, cache reuse, and share layout fixes. On-device only.

const SETTINGS = {
  bookmark: 'FoldsData',
  filename: 'duo-folds.csv',
  refreshMinutes: 30,
  frequencyCuts: [8, 15], // low <8; medium 8–15; high >15
  durationCuts: [90, 480, 900], // seconds: short / middle / long / deep
  suspiciousSessionHours: 24, // warning only; never truncates data
  minProfileDays: 3,
  minProfileSessions: 10,
  locale: 'zh-CN',
  accent: '#A6A4FF',
  widgetBackground: '#15171E',
  diagnostics: { enabled: false, retentionDays: 7, maxRecords: 1000 }, // default when no local switch preference exists
};

const fm = FileManager.iCloud();
const w = config.runsInWidget ? new ListWidget() : null;
const now = new Date(), N = +now, D = 86400000;
const day = d => { let x = new Date(d); x.setHours(0,0,0,0); return x; };
const add = (d,n) => { let x = new Date(d); x.setDate(x.getDate()+n); return x; };
const month = (d,n=0) => new Date(d.getFullYear(), d.getMonth()+n, 1);
const week = d => add(day(d), -((d.getDay()+6)%7));
const dayKey = d => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`; };
const fmt = d => new Date(d).toLocaleDateString(SETTINGS.locale);
const fmtShort = d => new Date(d).toLocaleDateString(SETTINGS.locale, { month:'numeric', day:'numeric', weekday:'short' });
const fmtHM = d => new Date(d).toLocaleTimeString(SETTINGS.locale, { hour:'2-digit', minute:'2-digit' });
const cal = d => { const x = new Date(d); return Date.UTC(x.getFullYear(),x.getMonth(),x.getDate())/D; };

const dur = t => {
  let s = Math.floor(Math.max(0,t)/1000);
  return s>=3600 ? `${Math.floor(s/3600)}时${Math.floor(s%3600/60)}分`
    : s>=60 ? `${Math.floor(s/60)}分${s%60}秒`
    : `${s}秒`;
};
const avg = v => v==null ? '—' : dur(v);
const hourLabel = i => String(i).padStart(2,'0');

// Shared visual and behavior definitions. All counts are local, not screen-on time.
const COLORS = ['#F0EEFF','#C9C2FF','#9886F0','#6845D4'];
const HEAT = ['#F0EEFF','#CEC5FF','#A693F5','#8970E8','#6845D4'];
const UNKNOWN = '#30313A';
const PERIODS = [{label:'凌晨',start:0,end:8},{label:'上午',start:8,end:12},{label:'下午',start:12,end:18},{label:'晚间',start:18,end:22},{label:'深夜',start:22,end:24}];
const TYPES = [['偶尔轻用型','中频速览型','高频速览型'],['低频适中型','均衡使用型','高频适中型'],['低频深用型','中频深用型','高频深用型']];
const MEANINGS = [['展开较少，单次停留短。','展开频率适中，单次停留短。','频繁展开，平均单次停留短。'],['展开较少，单次时长适中。','频率与单次时长均适中。','频繁展开，单次时长适中。'],['展开较少，平均单次时长较长。','频率适中，平均单次时长较长。','频繁展开，平均单次时长较长。']];
const sum = a => a.reduce((x,y)=>x+y,0);
const heatColor = (n,max) => n===null ? UNKNOWN : HEAT[n===0?0:Math.min(4,Math.max(1,Math.ceil(n/max*4)))];
const classify = (frequency, seconds) => [frequency<SETTINGS.frequencyCuts[0]?0:frequency<=SETTINGS.frequencyCuts[1]?1:2,seconds<SETTINGS.durationCuts[0]?0:seconds<=SETTINGS.durationCuts[2]?1:2];
const bucket = seconds => seconds<SETTINGS.durationCuts[0]?0:seconds<SETTINGS.durationCuts[1]?1:seconds<=SETTINGS.durationCuts[2]?2:3;
function countActiveDays(opens){
  // Sorted opens: count local-day transitions without allocating a date string per event.
  let n=0, next=-Infinity;
  for(const t of opens)if(t>=next){n++;next=+add(day(t),1);}
  return n;
}
function analyze(raw, mode='report'){
  const full = mode==='report', advanced = full || mode==='portrait', trends = advanced || mode==='large';
  const parseStart=diag?Date.now():0;
  const rows=[]; let sorted=true, prev=-Infinity;
  // Scan lines and the first three fields without allocating a line array.
  for(let pos=0;pos<raw.length;){
    let end=raw.indexOf('\n',pos);if(end<0)end=raw.length;
    const line=raw.slice(pos,end);pos=end+1;
    const c1=line.indexOf(','),c2=c1<0?-1:line.indexOf(',',c1+1);
    if(c2<0)continue;
    const ev=line.slice(c1+1,c2).trim();if(ev!=='open'&&ev!=='closed')continue;
    const c3=line.indexOf(',',c2+1),field=line.slice(c2+1,c3<0?line.length:c3).trim();
    if(!field)continue;const t=Number(field)*1000;
    if(!Number.isFinite(t)||t<0||t>N)continue;
    if(t<prev)sorted=false;prev=t;rows.push({t,e:ev});
  }
  if(!rows.length) throw Error('CSV 中没有有效记录');
  if(!sorted) rows.sort((a,b)=>a.t-b.t);
  const first=rows[0].t, opens=[], sessions=[];
  let pending=null, ignored=0;
  for(const r of rows){
    if(r.e==='open'){if(pending!==null){ignored++;continue;} pending=r.t; opens.push(r.t);}
    else if(pending!==null){sessions.push([pending,r.t]);pending=null;}
    else ignored++;
  }
  if(diag) {diag.events=rows.length; diag.sessions=sessions.length; diag.ignored=ignored; diag.parseMs=Date.now()-parseStart;}
  const todayStart=+day(now), weekStart=+week(now), end=N+1;
  const overlap=(a,b,s,e)=>Math.max(0,Math.min(b,e)-Math.max(a,s));
  // Binary search avoids scanning old events for bounded windows.
  function lower(a,t,key){let l=0,r=a.length;while(l<r){const m=(l+r)>>1;if(key(a[m])<t)l=m+1;else r=m;}return l;}
  function statsWindow(s,e,hours=true){
    s=+s;e=+e;let n=0,time=0,long=0,sessionCount=0,sessionTime=0; const hour=hours?Array(24).fill(0):null;
    if(e<=s)return {n,time,long,sessionCount,hour,avg:null};
    for(let i=lower(opens,s,t=>t);i<opens.length&&opens[i]<e;i++){n++;if(hours)hour[new Date(opens[i]).getHours()]++;}
    for(let i=lower(sessions,s,q=>q[1]);i<sessions.length&&sessions[i][0]<e;i++){
      const [a,b]=sessions[i],v=overlap(a,b,s,e);
      time+=v;
      // Session metrics belong to their opening window; cumulative time is clipped.
      if(a>=s&&a<e&&b<e){const length=b-a;sessionTime+=length;long=Math.max(long,length);sessionCount++;}
    }
    return {n,time,long,sessionCount,hour,avg:sessionCount?sessionTime/sessionCount:null};
  }
  const today=statsWindow(todayStart,end,trends), result={today,first};
  if(trends)result.todayKnown=Array.from({length:24},(_,i)=>{const a=day(now),b=day(now);a.setHours(i,0,0,0);b.setHours(i+1,0,0,0);return +a<=N&&+b>first&&+b>+a;});
  if(!trends)return result;
  const all=statsWindow(first,end,full), weekStats=advanced?statsWindow(weekStart,end,full):null, monthStats=full?statsWindow(month(now),end):null;
  let longest=null;for(const q of sessions)if(!longest||q[1]-q[0]>longest[1]-longest[0])longest=q;
  all.longDateShort=longest?fmtShort(longest[0]):'—';
  const trackedDays=Math.max(1,cal(now)-cal(first)+1), activeDays=countActiveDays(opens);
  const recent=Array.from({length:7},(_,i)=>{
    const d=add(week(now),i), e=+add(d,1), v=statsWindow(d,Math.min(e,end),advanced);
    return {label:`周${'一二三四五六日'[i]}`,n:v.n,time:v.time,known:e>first&&+d<=N,future:+d>N,hour:v.hour};
  });
  Object.assign(result,{all,recent,trackedDays,activeDays});
  if(!advanced)return result;
  // Profile uses complete calendar days and sessions starting within the same period.
  // Prefer current week; fall back to all complete historical days if insufficient.
  const completeStart=+add(day(first),1);
  function profile(s){
    const e=todayStart, days=Math.max(0,cal(e)-cal(s));
    const v=statsWindow(s,e), bins=[0,0,0,0];let count=0,total=0;
    if(days>0)for(let i=lower(sessions,s,q=>q[0]);i<sessions.length&&sessions[i][0]<e;i++){
      const [a,b]=sessions[i]; if(b>e)continue;const seconds=(b-a)/1000;bins[bucket(seconds)]++;count++;total+=b-a;
    }
    return {days,v,bins,count,total,start:s,end:e};
  }
  let basis='本周完整日', p=profile(Math.max(weekStart,completeStart));
  const enough=x=>x.days>=SETTINGS.minProfileDays&&x.count>=SETTINGS.minProfileSessions;
  if(!enough(p)){basis='历史完整日';p=profile(completeStart);}
  const valid=enough(p), frequency=p.days?p.v.n/p.days:0, seconds=p.count?p.total/p.count/1000:0;
  const [fi,ti]=classify(frequency,seconds), dailyTime=p.days?p.v.time/p.days:0;
  const cuts=SETTINGS.durationCuts, cutText=x=>dur(x*1000);
  const labels=['短开','中开','长开','深用'], descriptions=['不足'+cutText(cuts[0]),cutText(cuts[0])+'–不足'+cutText(cuts[1]),cutText(cuts[1])+'–'+cutText(cuts[2]),'超过'+cutText(cuts[2])];
  const structure=labels.map((label,i)=>({label,desc:descriptions[i],count:p.bins[i],ratio:p.count?p.bins[i]/p.count:0}));
  const periods=PERIODS.map(g=>{const n=sum(p.v.hour.slice(g.start,g.end));return {...g,n,ratio:p.v.n?n/p.v.n:0};});
  const periodMax=Math.max(...periods.map(y=>y.n));
  const leading=periods.filter(x=>x.n>0&&x.n===periodMax).map(x=>x.label).join('、')||'暂无';
  const hourlyWeek=recent.map((r,i)=>{const d=add(week(now),i);return Array.from({length:24},(_,h)=>{
    const a=new Date(d), b=new Date(d);a.setHours(h,0,0,0);b.setHours(h+1,0,0,0);
    return +a>N||+b<=first||+b<=+a?null:r.hour[h];
  });});
  const biHourlyWeek=hourlyWeek.map(row=>Array.from({length:12},(_,i)=>{const a=row[i*2],b=row[i*2+1];return a===null&&b===null?null:(a||0)+(b||0);}));
  const flat=biHourlyWeek.flat(), mx=Math.max(0,...flat.map(x=>x||0));
  const peaks=[];biHourlyWeek.forEach((r,i)=>r.forEach((n,h)=>{if(mx&&n===mx)peaks.push(`${recent[i].label} ${hourLabel(h*2)}:00–${hourLabel(h*2+2)}:00`);}));
  const peakHour=peaks.length?peaks[0]+(peaks.length>1?` 等${peaks.length}个并列时段`:''):'暂无';
  const best=recent.reduce((a,b)=>b.time>a.time?b:a,recent[0]);
  const heaviestDay=best.time?`${best.label}（${dur(best.time)}）`:'暂无';
  const weekPeriodCounts=PERIODS.map(g=>({label:g.label,n:sum(hourlyWeek.map(row=>sum(row.slice(g.start,g.end).map(x=>x||0))))}));
  const weekLead=weekPeriodCounts.filter(x=>x.n>0&&x.n===Math.max(...weekPeriodCounts.map(y=>y.n))).map(x=>x.label).join('、')||'暂无';
  const dominant=structure.filter(x=>x.count>0&&x.count===Math.max(...p.bins)).map(x=>x.label).join('、')||'暂无';
  const behavior={type:valid?TYPES[ti][fi]:'数据积累中',meaning:valid?MEANINGS[ti][fi]:`至少${SETTINGS.minProfileDays}个完整日、${SETTINGS.minProfileSessions}次完整会话`,valid,fi,ti,basis,profileStart:p.start,profileEnd:p.end,days:p.days,sessionCount:p.count,opensPerDay:frequency,avgMinutes:seconds/60,dailyTime,structure,periods,leading,dominant,peakHour,heaviestDay,weekLead};
  Object.assign(result,{week:weekStats,behavior,heat:{biHourlyWeek}});
  if(!full)return result;
  function comparable(s,e){ return +s>=first && +e<=N+1 && +e>+s; }
  function change(a,b){ return b===0 ? (a===0 ? '0%' : '基期为零') : `${a>=b?'+':''}${((a/b-1)*100).toFixed(1)}%`; }
  function report(type){
    const s = type==='周' ? week(now) : month(now);
    const p = type==='周' ? add(s,-7) : month(s,-1);
    let y;
    if(type==='周'){
      const th = add(s,3), yr = th.getFullYear(), w1 = week(new Date(yr,0,4));
      const idx = Math.round((cal(s)-cal(w1))/7);
      y = add(week(new Date(yr-1,0,4)), idx*7);
      if(add(y,3).getFullYear() !== yr-1) y = null;
    } else y = new Date(s.getFullYear()-1, s.getMonth(), 1);

    const end = N+1, elapsedDays = cal(now)-cal(s);
    const target=start=>{const d=add(start,elapsedDays);d.setHours(now.getHours(),now.getMinutes(),now.getSeconds(),now.getMilliseconds());return +d+1;};
    const aligned = (start,limit)=>Math.min(+limit,target(start));
    const pl = +s, yl = y ? +(type==='周' ? add(y,7) : month(y,1)) : null;
    const pe = aligned(p,s), ye = y ? aligned(y,new Date(yl)) : null;
    const current = type==='周' ? weekStats : monthStats, prior = statsWindow(p,pe,false), yearly = y ? statsWindow(y,ye,false) : null;
    const valid = comparable(s,end), pv = valid && (target(p)<=pl) && comparable(p,pe), yv = valid && y && (target(y)<=yl) && comparable(y,ye);
    return {
      type, s:+s, end,
      current,
      prior: pv ? prior : null,
      yearly: yv ? yearly : null,
      valid, priorReason:target(p)>pl?'基期无对应日期':'数据不足', yearlyReason:!y?'无对应ISO周':target(y)>yl?'基期无对应日期':'数据不足',
      change: pv ? [change(current.n,prior.n), change(current.time,prior.time)] : null,
      ychange: yv ? [change(current.n,yearly.n), change(current.time,yearly.time)] : null
    };
  }


  const groups=[{label:'工作日（周一至周五）',days:0,n:0,time:0},{label:'周末（周六、周日）',days:0,n:0,time:0}];
  // Calendar-day windows are disjoint; bounded scans avoid history-wide loops.
  for(let d=new Date(completeStart);+d<todayStart;d=add(d,1)){
    const g=groups[[0,6].includes(d.getDay())?1:0],v=statsWindow(d,add(d,1),false);g.days++;g.n+=v.n;g.time+=v.time;
  }
  return Object.assign(result,{first,lastEvent:rows[rows.length-1].t,pending,ignored,suspicious:sessions.filter(q=>q[1]-q[0]>SETTINGS.suspiciousSessionHours*3600000).length,last24:statsWindow(N-D,end,false),month:monthStats,groups,reports:[report('周'),report('月')]});
}

const accent = new Color(SETTINGS.accent), muted = new Color('#989EAE');
function text(p,s,size=11,color=Color.white(),bold=false){
  const t = p.addText(String(s));
  t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = .55;
  return t;
}

function widget(a){
  w.backgroundColor = new Color(SETTINGS.widgetBackground);
  const f = config.widgetFamily || 'large';
  w.setPadding(f==='extraLargePortrait' ? 12 : 9, 12, f==='extraLargePortrait' ? 12 : 8, 12);

  function pair(l,v,l2,v2,sz=13,width=126){
    const r = w.addStack();
    r.layoutHorizontally();
    [[l,v],[l2,v2]].forEach((item,i)=>{
      const q = r.addStack();
      q.layoutVertically();
      q.size = new Size(width, 0);
      text(q, item[0], 9, muted);
      text(q, item[1], sz, Color.white(), true);
      if(i===0) r.addSpacer(6);
    });
    return r;
  }

  function chart(values,labels,known,height,format=String,width=280){
    const c = new DrawContext();
    c.size = new Size(width,height); c.opaque = false; c.respectScreenScale = true;
    const step = width/values.length, max = Math.max(1,...values), base = height-12;
    const barOn=new Color(SETTINGS.accent,.85),barOff=new Color(SETTINGS.accent,.15);
    c.setFont(Font.systemFont(8));c.setTextColor(muted);c.setTextAlignedCenter();
    values.forEach((n,i)=>{
      const h = known[i] ? Math.max(1, (base-10)*(n/max || 0)) : 0;
      const x = i*step + step*.17;
      if(known[i]){
        c.setFillColor(n?barOn:barOff);
        c.fillRect(new Rect(x, base-h, step*.66, h));
      }
      if(known[i]) c.drawTextInRect(format(n), new Rect(i*step, Math.max(0,base-h-10), step, 10));
      if(labels[i]) c.drawTextInRect(labels[i], new Rect(i*step, base+1, step, 11));
    });
    const im = w.addImage(c.getImage());
    im.imageSize = new Size(width,height);
    im.applyFittingContentMode();
  }

  function structureBar(items,width=292){
    const c=new DrawContext();c.size=new Size(width,10);c.opaque=false;c.respectScreenScale=true;
    let x=0;items.forEach((it,i)=>{const dx=width*it.ratio;if(dx>0){c.setFillColor(new Color(COLORS[i]));c.fillRect(new Rect(x,0,dx,10));}x+=dx;});
    if(!x){c.setFillColor(new Color(UNKNOWN));c.fillRect(new Rect(0,0,width,10));}
    const im=w.addImage(c.getImage());im.imageSize=new Size(width,10);im.applyFittingContentMode();
  }
  function heatmap(grid,width=292){
    const height=103,left=20,step=(width-left)/12,top=25,cellH=8,gap=2;
    const c=new DrawContext();c.size=new Size(width,height);c.opaque=false;c.respectScreenScale=true;
    c.setFont(Font.systemFont(8));c.setTextColor(muted);c.setTextAlignedCenter();
    PERIODS.forEach(g=>c.drawTextInRect(g.label,new Rect(left+g.start/2*step,0,(g.end-g.start)/2*step,12)));
    for(let h=0;h<12;h++)c.drawTextInRect(hourLabel(h*2),new Rect(left+h*step,13,step,10));
    const mx=Math.max(1,...grid.flat().map(x=>x||0));
    const palette=Object.fromEntries([...HEAT,UNKNOWN].map(x=>[x,new Color(x)]));
    grid.forEach((row,r)=>{c.drawTextInRect('一二三四五六日'[r],new Rect(0,top+r*(cellH+gap)-1,left-3,10));row.forEach((n,j)=>{c.setFillColor(palette[heatColor(n,mx)]);c.fillRect(new Rect(left+j*step,top+r*(cellH+gap),step-gap,cellH));});});
    const im=w.addImage(c.getImage());im.imageSize=new Size(width,height);im.applyFittingContentMode();
  }

  if(f==='small'){
    text(w,'DUO · 今日使用',10,accent,true); w.addSpacer(2);
    text(w, a.today.n+' 次', 31, Color.white(), true);
    text(w, '今日平均 '+avg(a.today.avg), 12, accent, true);
    text(w, '今日累计 '+dur(a.today.time), 10, muted);
  } else if(f==='medium'){
    text(w,'DUO · 今日使用',10,accent,true); w.addSpacer(2);
    pair('今日展开次数', a.today.n+' 次', '今日平均时长', avg(a.today.avg), 20);
    w.addSpacer(2);
    pair('今日最长时长', dur(a.today.long), '今日累计时长', dur(a.today.time));
  } else if(f==='large'){
    text(w,'DUO · 今日使用',10,accent,true); w.addSpacer(2);
    pair('今日展开次数', a.today.n+' 次', '今日平均时长', avg(a.today.avg), 20);
    w.addSpacer(2);
    pair('今日最长时长', dur(a.today.long), '今日累计时长', dur(a.today.time));
    w.addSpacer(2);
    text(w,'历史统计',10,accent,true); w.addSpacer(3);
    pair('历史展开次数', a.all.n+' 次', '历史累计时长', dur(a.all.time));
    w.addSpacer(2);
    pair('历史平均时长', avg(a.all.avg), '历史单次最长', dur(a.all.long));
    w.addSpacer(2);
    text(w,`共统计 ${a.trackedDays} 天（有活动 ${a.activeDays} 天）；${a.all.longDateShort==='—'?'暂无完整展开会话':'单次最长发生于 '+a.all.longDateShort}`,8.8,muted);
    w.addSpacer(2);
    text(w,'今日 24 小时展开分布',9,muted);
    chart(a.today.hour, a.today.hour.map((_,i)=>i%4===0||i===23?String(i):''), a.todayKnown, 36);
    w.addSpacer(3);
    text(w,'本周展开次数',9,muted);
    chart(a.recent.map(x=>x.n), a.recent.map(x=>x.label), a.recent.map(x=>x.known), 36);
    w.addSpacer(2);
    text(w,'本周展开时长 · 累计 '+dur(a.recent.reduce((sum,x)=>sum+x.time,0)),9,muted);
    chart(a.recent.map(x=>x.time/3600000), a.recent.map(x=>x.label), a.recent.map(x=>x.known), 38, h=>h.toFixed(1)+'h');
  } else if(f==='extraLargePortrait'){
    text(w,'DUO · 折叠屏使用仪表盘',12,accent,true); w.addSpacer(4);
    pair('今日展开次数', a.today.n+' 次', '今日平均时长', avg(a.today.avg), 20, 136);
    w.addSpacer(3);
    pair('今日最长时长', dur(a.today.long), '今日累计时长', dur(a.today.time), 16, 136);

    w.addSpacer(4); text(w,'本周与历史',10,accent,true); w.addSpacer(3);
    pair('本周展开次数', a.week.n+' 次', '本周累计时长', dur(a.week.time), 16, 136);
    w.addSpacer(2);
    pair('历史展开次数', a.all.n+' 次', '历史累计时长', dur(a.all.time), 16, 136);
    w.addSpacer(2);
    text(w,`共统计 ${a.trackedDays} 天（活跃 ${a.activeDays} 天）；${a.all.longDateShort==='—'?'暂无完整展开会话':'最长单次发生于 '+a.all.longDateShort}`,8.8,muted);

    w.addSpacer(4);text(w,'使用习惯分析 · '+a.behavior.basis,10,accent,true);
    const bh=a.behavior;
    text(w,bh.type,16,Color.white(),true);
    text(w,bh.meaning,10,muted);
    text(w,`日均 ${bh.days?bh.opensPerDay.toFixed(1)+' 次':'—'} · 平均 ${bh.sessionCount?dur(bh.avgMinutes*60000):'—'}`,9,muted);
    w.addSpacer(2);structureBar(bh.structure);
    const legend=w.addStack();legend.layoutHorizontally();
    bh.structure.forEach((v,i)=>{text(legend,`${v.label} ${bh.sessionCount?Math.round(v.ratio*100)+'%':'—'}`,9,new Color(COLORS[i]),true);if(i<3)legend.addSpacer();});

    w.addSpacer(4); text(w,'今日 24 小时展开分布',9,muted);
    chart(a.today.hour, a.today.hour.map((_,i)=>i%4===0||i===23?String(i):''), a.todayKnown, 34, n=>n?String(n):'', 292);

    w.addSpacer(4); text(w,'本周展开次数',9,muted);
    chart(a.recent.map(x=>x.n), a.recent.map(x=>x.label), a.recent.map(x=>x.known), 34, n=>n?String(n):'', 292);

    w.addSpacer(4); text(w,'本周展开时长 · 累计 '+dur(a.recent.reduce((sum,x)=>sum+x.time,0)),9,muted);
    chart(a.recent.map(x=>x.time/3600000), a.recent.map(x=>x.label), a.recent.map(x=>x.known), 36, h=>h?`${h.toFixed(1)}h`:'0', 292);

    w.addSpacer(4); text(w,'本周使用节律 · 展开次数 / 2小时',9,muted);
    heatmap(a.heat.biHourlyWeek, 292);
    text(w,`少 → 多（浅 → 深） · 灰：未记录 · ${a.behavior.weekLead}最活跃`,8,muted);
  } else {
    // extraLarge / fallback
    text(w,'DUO · 今日使用',10,accent,true); w.addSpacer(2);
    pair('今日展开次数', a.today.n+' 次', '今日平均时长', avg(a.today.avg), 20, 150);
    w.addSpacer(2);
    pair('今日最长时长', dur(a.today.long), '今日累计时长', dur(a.today.time), 16, 150);
    w.addSpacer(3);
    text(w,'本周展开次数',9,muted);
    chart(a.recent.map(x=>x.n), a.recent.map(x=>x.label), a.recent.map(x=>x.known), 40, String, 320);
  }

  w.addSpacer(2);
  text(w,f==='small'?'查看报告 · 分享画像':'查看详细报告 · 分享画像 · '+fmtHM(a.savedAt||N),8,muted);

  w.url = URLScheme.forRunningScript();
  w.refreshAfterDate = new Date(N + SETTINGS.refreshMinutes*60000);
}

function dashboard(a, status=null, diagnosticOn=false){
  const icons=[
    '<path d="M20 7h-11a5 5 0 0 0-5 5m16-5-4-4m4 4-4 4M4 17h11a5 5 0 0 0 5-5M4 17l4 4m-4-4 4-4"/>',
    '<circle cx="12" cy="14" r="7"/><path d="M12 10v4M9 2h6m3 4 2 2"/>',
    '<path d="M11 3a9 9 0 1 0 10 10H11zM14 2v8h8a9 9 0 0 0-8-8z"/>',
    '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18M7 14h2m3 0h2m3 0h1M7 17h2m3 0h2"/>'
  ];
  const heading=(i,label)=>`<h3 class="dimension"><span class="dimension-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[i]}</svg></span><span>0${i+1} · ${label}</span></h3>`;

  const m = (l,v) => `<div class="metric"><small>${l}</small><strong>${v}</strong></div>`;
  const section = (t,b) => `<section><h2>${t}</h2>${b}</section>`;
  const shareButton=(kind,label='分享')=>`<button class="sharelink" data-label="${label}" onclick="chooseShare('${kind}')">${label}</button>`;
  const grid = (...v) => `<div class="grid">${v.join('')}</div>`;
  const weekCountMax = Math.max(1,...a.recent.map(x=>x.n));
  const weekTimeMax = Math.max(1,...a.recent.map(x=>x.time));
  const bh=a.behavior;
  const weekHeatMax=Math.max(1,...a.heat.biHourlyWeek.flat().map(x=>x||0));
  const reports = a.reports.map(r=>section(`本${r.type}报告`,
    `<p>${fmt(r.s)} — ${fmt(N)} · 截至当前时刻</p>` +
    grid(
      m('展开次数', r.current.n+' 次'),
      m('累计展开', dur(r.current.time)),
      m('次数环比', r.change?.[0] ?? r.priorReason),
      m('时长环比', r.change?.[1] ?? r.priorReason),
      m('次数同比', r.ychange?.[0] ?? r.yearlyReason),
      m('时长同比', r.ychange?.[1] ?? r.yearlyReason)
    ) +
    `<p>上${r.type}同期：${r.prior ? `${r.prior.n} 次 / ${dur(r.prior.time)}` : '数据不足'}<br>` +
    `去年同期：${r.yearly ? `${r.yearly.n} 次 / ${dur(r.yearly.time)}` : '数据不足'}` +
    `${r.valid ? '' : '<br>本周期尚无完整起始记录，当前值仅为已记录部分。'}</p>`
  )).join('');

  const hourTabsData = JSON.stringify([a.today.hour, a.week.hour, a.month.hour, a.all.hour]);
  const heatSvg=`<svg viewBox="0 0 344 221" role="img" aria-label="本周两小时展开次数热力图">
    ${PERIODS.map(g=>`<text x="${32+(g.start+g.end)/4*25-2}" y="12" font-size="10" text-anchor="middle" fill="#c6c1ec">${g.label}</text>`).join('')}
    ${Array.from({length:12},(_,i)=>`<text x="${42+i*25}" y="29" font-size="9" text-anchor="middle" fill="#a7aaba">${hourLabel(i*2)}</text>`).join('')}
    ${a.heat.biHourlyWeek.map((row,r)=>`<text x="27" y="${49+r*23}" text-anchor="end" fill="#a7aaba" font-size="10">周${'一二三四五六日'[r]}</text>`+row.map((n,c)=>`<rect x="${32+c*25}" y="${35+r*23}" width="21" height="19" rx="3" fill="${heatColor(n,weekHeatMax)}"/>`).join('')).join('')}
    <text x="32" y="214" fill="#a7aaba" font-size="9">少</text>${HEAT.map((c,i)=>`<rect x="${47+i*17}" y="204" width="13" height="11" rx="2" fill="${c}"/>`).join('')}<text x="137" y="214" fill="#a7aaba" font-size="9">多</text><rect x="250" y="204" width="12" height="11" rx="2" fill="${UNKNOWN}"/><text x="268" y="214" fill="#a7aaba" font-size="9">未记录</text></svg>`;
  const structureBar=`<div class="stackbar">${bh.structure.map((v,i)=>`<span style="width:${v.ratio*100}%;background:${COLORS[i]}"></span>`).join('')}</div>`;
  const ringCirc=2*Math.PI*42;let ringOffset=0;
  const donut=`<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="42" fill="none" stroke="${UNKNOWN}" stroke-width="14"/>${bh.structure.map((v,i)=>{const len=ringCirc*v.ratio;if(!len)return '';const part=`<circle cx="60" cy="60" r="42" fill="none" stroke="${COLORS[i]}" stroke-width="14" stroke-dasharray="${len} ${ringCirc-len}" stroke-dashoffset="${-ringOffset}" transform="rotate(-90 60 60)"/>`;ringOffset+=len;return part;}).join('')}<text x="60" y="59" fill="#f4f4fa" font-size="22" text-anchor="middle">${bh.sessionCount}</text><text x="60" y="75" font-size="10" text-anchor="middle" fill="#a7aaba">完整会话</text></svg>`;
  const matrix=`<div class="matrix">${[2,1,0].map(r=>TYPES[r].map((t,c)=>`<div class="${bh.valid&&r===bh.ti&&c===bh.fi?'selected':''}">${t}<small>${['低频','中频','高频'][c]} · ${['速览','适中','深用'][r]}</small></div>`).join('')).join('')}</div>`;
  const freqLabel=['低频','中频','高频'][bh.fi],timeLabel=['速览','适中','深用'][bh.ti];
  const profileHTML=section('使用习惯分析 · 四维体系',
    `${shareButton('profile','分享使用画像')}<h2>${bh.type}</h2><p style="margin-top:-2px;margin-bottom:8px">${bh.meaning}</p>${matrix}`+
    `${heading(0,'Frequency / 频率')}${grid(m('日均展开次数',bh.days?bh.opensPerDay.toFixed(1)+' 次':'—'))}<p>${bh.valid?'按设定阈值，属于'+freqLabel+'展开。':'样本尚不足以稳定分类。'}</p>`+
    `${heading(1,'Intensity / 强度')}${grid(m('日均累计展开时长',bh.days?dur(bh.dailyTime):'—'))}<p>累计物理展开时长，不等同于屏幕点亮或实际操作时间。</p>`+
    `${heading(2,'Structure / 结构')}${grid(m('平均单次时长',bh.sessionCount?dur(bh.avgMinutes*60000):'—'))}<div class="beh"><div style="padding-top:4px">${donut}</div><div>${structureBar}<div class="legend">${bh.structure.map((v,i)=>`<div><b style="color:${COLORS[i]}">${v.label}</b> ${bh.sessionCount?Math.round(v.ratio*100)+'%':'—'} · ${v.desc}</div>`).join('')}</div></div></div><p>${bh.sessionCount?'会话数量占比最高：'+bh.dominant+'。':'暂无完整会话。'}</p>`+
    `${heading(3,'Rhythm / 节律')}${bh.periods.map(g=>`<div class="period"><span>${g.label}</span><div class="track"><i style="width:${g.ratio*100}%"></i></div><span>${Math.round(g.ratio*100)}%</span></div>`).join('')}<p>按展开次数合计，主要活跃时段：${bh.leading}。各时间段长度不同，占比不是每小时频率。</p>`+
    `<h3>综合使用画像</h3><p>${bh.valid?`整体为${bh.type}；日均累计展开${dur(bh.dailyTime)}，会话数量占比最高为${bh.dominant}，主要活跃时段为${bh.leading}。`:'数据积累中，暂不生成稳定画像。'}</p>`+
    `<p class="summary" style="font-size:11px">画像说明 · ${bh.basis}：${bh.days?fmt(bh.profileStart)+" — "+fmt(add(new Date(bh.profileEnd),-1)):"暂无完整日"}（${bh.days}天，${bh.sessionCount}次完整会话）；统计截止 ${fmt(bh.profileEnd)} 00:00（不含）；原始记录 ${fmt(a.first)} 起，最后事件 ${new Date(a.lastEvent).toLocaleString(SETTINGS.locale)}；生成于 ${now.toLocaleString(SETTINGS.locale)}。分类模型 1.0。画像随数据和使用习惯变化，不是固定标签。<br>分类依据：<br>日均展开频次：低频不足${SETTINGS.frequencyCuts[0]}次；中频${SETTINGS.frequencyCuts[0]}–${SETTINGS.frequencyCuts[1]}次；高频超过${SETTINGS.frequencyCuts[1]}次。<br>平均单次时长：速览不足${dur(SETTINGS.durationCuts[0]*1000)}；适中${dur(SETTINGS.durationCuts[0]*1000)}至${dur(SETTINGS.durationCuts[2]*1000)}；深用超过${dur(SETTINGS.durationCuts[2]*1000)}。<br>经验性阈值；首日与当天不计入画像，会话结构按周期内开始且结束的完整会话计算。</p>`);

  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
  :root{color-scheme:dark;--accent:${SETTINGS.accent}}
  *{box-sizing:border-box}
  body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#101116;color:#f4f4fa;margin:0;padding:12px 12px 24px}
  h1{font-size:26px;margin:10px 0}
  h2{font-size:17px;margin:0 0 9px}
  p,small{font-size:12px;color:#a7aaba;line-height:1.6}
  section{background:#1b1d26;border-radius:18px;padding:12px;margin:8px 0}
  .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
  .metric{min-width:0}
  .metric small{display:block;color:#a7aaba;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .metric strong{display:block;font-size:22px;letter-spacing:-.5px;margin-top:2px;white-space:nowrap;line-height:1.15;overflow:hidden;text-overflow:ellipsis}
  .summary{margin-top:8px;padding-top:8px;border-top:1px solid #343643}
  .beh{display:grid;grid-template-columns:112px 1fr;gap:10px;align-items:center}
  .stackbar{display:flex;height:12px;border-radius:999px;overflow:hidden;background:#303342;margin:6px 0}
  .stackbar span{display:block;height:100%}
  .legend{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px 8px;margin-top:6px}
  .legend div{font-size:10.5px;color:#a7aaba;line-height:1.45}
  .legend b{color:#f4f4fa}
  button{border:0;background:#303342;color:#fff;padding:9px 13px;border-radius:10px;margin:0 4px 8px 0}
  button.active{background:${SETTINGS.accent};color:#14151c}
  svg{width:100%;height:auto}
  table{width:100%;font-size:12px;border-collapse:collapse}
  td,th{text-align:right;padding:10px 3px;border-bottom:1px solid #343643}
  td:first-child,th:first-child{text-align:left}
  footer{margin-top:16px;padding-top:12px;border-top:1px solid #343643;text-align:center;color:#a7aaba;font-size:11px;line-height:1.7}
  footer a{color:${SETTINGS.accent};text-decoration:none}
  .tip{font-size:11px;color:#a7aaba}
  h3{font-size:14px;margin:12px 0 6px;border-top:1px solid #343643;padding-top:8px}
  .dimension{display:flex;align-items:center;gap:8px;margin:12px 0 4px;border-top:1px solid #343643;padding-top:8px}.dimension-icon{display:flex;align-items:center;justify-content:center;width:24px;height:24px;background:#2d2b40;color:var(--accent);border-radius:7px;flex:none}.dimension-icon svg{width:14px;height:14px}.switch{position:relative;display:inline-block;width:48px;height:28px;border-radius:16px;background:#45464e;vertical-align:middle;margin:0}.switch.on{background:#30a65a}.switch:after{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:white}.switch.on:after{left:23px}.switchrow{display:flex;align-items:center;justify-content:space-between;gap:12px}.danger{color:#ffaaa5}
  .matrix{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}.matrix div{background:#282936;border-radius:6px;padding:7px 2px;text-align:center;font-size:10.5px;line-height:1.35}.matrix small{display:block;font-size:8.5px;line-height:1.35}.matrix .selected{background:#6845D4;color:white}.matrix .selected small{color:#f0eeff}
  .period{display:grid;grid-template-columns:35px 1fr 38px;gap:7px;align-items:center;margin:6px 0;font-size:11.5px}.track{height:8px;background:#303342;border-radius:5px;overflow:hidden}.track i{display:block;height:100%;background:${SETTINGS.accent}}
  </style>
  <h1>折叠屏使用分析</h1>
  ${shareButton('overview','分享综合信息')}
  <p id="share-status" aria-live="polite">点击分享后，关闭报告即可选择图片比例并打开系统分享菜单。</p>
  <p>记录始于 ${fmt(a.first)} · ${now.toLocaleString(SETTINGS.locale)} 更新</p>
  ${section('今日核心指标',
    shareButton('today','分享今日使用')+grid(
      m('今日展开次数', a.today.n+' 次'),
      m('今日平均时长', avg(a.today.avg)),
      m('今日最长时长', dur(a.today.long)),
      m('今日累计时长', dur(a.today.time))
    )
  )}
  ${section('本周概览',
    shareButton('weekly','分享本周概览')+grid(
      m('本周展开次数', a.week.n+' 次'),
      m('本周累计时长', dur(a.week.time)),
      m('本周平均单次', avg(a.week.avg)),
      m('本周最长单次', dur(a.week.long))
    ) + `<p class="summary">本周最重的一天：${a.behavior.heaviestDay}；最常展开时段：${a.behavior.peakHour}。</p>`
  )}
  ${section('历史统计',
    grid(
      m('历史展开次数', a.all.n+' 次'),
      m('历史累计时长', dur(a.all.time)),
      m('历史平均时长', avg(a.all.avg)),
      m('历史单次最长', dur(a.all.long))
    ) + `<p class="summary">目前共统计 ${a.trackedDays} 天，其中有展开活动的天数为 ${a.activeDays} 天；历史${a.all.longDateShort==='—'?'暂无完整展开会话':'单次最长发生于 '+a.all.longDateShort}，时长 ${dur(a.all.long)}。当前状态：${a.pending===null ? '已闭合' : '正在展开 ' + dur(N-a.pending)}。</p>`
  )}
  ${profileHTML}
  ${section('24 小时展开分布', `<div id="tabs">${['今日','本周','本月','全部'].map((x,i)=>`<button onclick="chart(${i})">${x}</button>`).join('')}</div><div id="chart"></div><p id="peak"></p>`)}
  ${section('本周展开次数', `<svg viewBox="0 0 336 120">${a.recent.map((x,i)=>{const h=x.n/weekCountMax*74; return `<rect x="${i*48+12}" y="${88-Math.max(1,h)}" width="24" height="${Math.max(1,h)}" rx="3" fill="${SETTINGS.accent}" opacity="${x.known?.8:0}"/><text x="${i*48+24}" y="${83-h}" fill="#dedeee" text-anchor="middle" font-size="10">${x.future?'':x.known?x.n:'—'}</text><text x="${i*48+24}" y="106" fill="#a7aaba" text-anchor="middle" font-size="10">${x.label}</text>`}).join('')}</svg><p>过去 24 小时共展开 ${a.last24.n} 次。</p>`)}
  ${section('本周展开时长', `<svg viewBox="0 0 336 120">${a.recent.map((x,i)=>{const h=x.time/weekTimeMax*74;return `<rect x="${i*48+12}" y="${88-Math.max(1,h)}" width="24" height="${Math.max(1,h)}" rx="3" fill="${SETTINGS.accent}" opacity="${x.known?.8:0}"/><text x="${i*48+24}" y="${83-h}" fill="#dedeee" text-anchor="middle" font-size="10">${x.future?'':x.known?(x.time/3600000).toFixed(1)+'h':'—'}</text><text x="${i*48+24}" y="106" fill="#a7aaba" text-anchor="middle" font-size="10">${x.label}</text>`}).join('')}</svg><p>本周累计 ${dur(a.recent.reduce((sum,x)=>sum+x.time,0))} · 仅统计已闭合会话，跨日按实际时长分配。</p>`)}
  ${section('本周热力图', `${shareButton('heatmap','分享热力图')}${heatSvg}<p>每格2小时，颜色越深代表展开次数越多，灰色为未记录或未来时段。主要活跃时段：${bh.weekLead}；最高频时段：${bh.peakHour}。</p>`)}
  ${section('工作日与周末对比', `<table><tr><th>类型</th><th>有效天数</th><th>日均次数</th><th>日均时长</th></tr>${a.groups.map(g=>`<tr><td>${g.label}</td><td>${g.days}</td><td>${g.days ? (g.n/g.days).toFixed(1) : '—'}</td><td>${g.days ? dur(g.time/g.days) : '—'}</td></tr>`).join('')}</table><p>仅纳入完整自然日；不含记录首日及今天。工作日按周一至周五划分，不考虑法定节假日或调休。</p>`)}
  ${reports}
  <p>统计规则：展开计数会过滤连续重复状态；时长仅统计已闭合会话，跨日会按实际重叠时长分配。平均与最长按窗口内开始、且在统计截止前闭合的完整会话计算（跨日尾段不另计一次）；历史单次最长的日期按该会话开始日期记录。同比为去年同月或去年同 ISO 周，环比为上月或上周的同进度；若历史数据不足则不计算。忽略重复或孤立事件 ${a.ignored} 条。${a.suspicious?`发现 ${a.suspicious} 次超过 ${SETTINGS.suspiciousSessionHours} 小时的会话，建议核对原始记录；未自动截断。`:""}所有数据仅在本机处理。</p>
  ${section('运行状态', `<div class="switchrow"><span>性能诊断</span><button id="diagnostic-switch" class="switch ${diagnosticOn?'on':''}" role="switch" aria-label="性能诊断" aria-checked="${diagnosticOn}" onclick="toggleDiagnostic()"></button></div><p id="diagnostic-status">${diagnosticOn?(status?.message||'正在积累运行样本。'):'诊断已关闭，不新增性能日志。'}</p><p>评价依据脚本耗时及运行记录，并非实测电池耗电。</p><button onclick="requestAction('export')">导出诊断报告</button><button class="danger" onclick="requestAction('clear')">清除诊断记录</button><p id="diagnostic-action">导出或清除时，请关闭本报告以继续系统操作。</p>`)}
  <footer>Duo Fold Analytics · v3.1.1 Public Edition<br>项目博客：<a href="https://anndi.org/" onclick="resetActions();document.getElementById('share-status').textContent='关闭报告后打开项目博客。'">anndi.org</a><br>数据采集：<a href="https://bttnns.com/folds/" onclick="resetActions();document.getElementById('share-status').textContent='关闭报告后打开 Folds 网站。'">Folds</a></footer>
  <script>
  const data=${hourTabsData};
  function resetActions(){document.querySelectorAll('.sharelink').forEach(b=>b.textContent=b.dataset.label);document.getElementById('share-status').textContent='点击分享后，关闭报告即可选择图片比例并打开系统分享菜单。';document.getElementById('diagnostic-action').textContent='导出或清除时，请关闭本报告以继续系统操作。';}
  function chooseShare(kind){resetActions();location.href='https://duo-diagnostics.invalid/share-'+kind;document.getElementById('share-status').textContent='已选择分享，请关闭报告继续选择图片比例。';document.querySelectorAll('.sharelink').forEach(b=>{if(b.getAttribute('onclick')==="chooseShare('"+kind+"')")b.textContent='已选择 · 关闭报告继续';});}
  function requestAction(action){resetActions();location.href='https://duo-diagnostics.invalid/'+action;document.getElementById('diagnostic-action').textContent='已选择'+(action==='export'?'导出':'清除')+'，请关闭报告继续。';}
  function toggleDiagnostic(){const b=document.getElementById('diagnostic-switch'),on=b.getAttribute('aria-checked')!=='true';location.href='https://duo-diagnostics.invalid/'+(on?'enable':'disable');b.setAttribute('aria-checked',String(on));b.classList.toggle('on',on);document.getElementById('diagnostic-status').textContent=on?'已选择开启，下次运行开始记录；重新打开报告查看状态。':'已选择关闭，下次运行不新增日志。';}

  function chart(i){
    const v=data[i], mx=Math.max(1,...v), sum=v.reduce((a,b)=>a+b,0), peak=Math.max(...v);
    document.querySelectorAll('#tabs button').forEach((b,j)=>b.classList.toggle('active',j===i));
    document.getElementById('chart').innerHTML='<svg viewBox="0 0 336 145">'+v.map((n,j)=>{const h=n/mx*100,x=j*14+2;return '<rect x="'+x+'" y="'+(114-Math.max(1,h))+'" width="10" height="'+Math.max(1,h)+'" rx="2" fill="${SETTINGS.accent}" opacity="'+(n?.9:.15)+'"/>'+(n?'<text x="'+(x+5)+'" y="'+(109-h)+'" text-anchor="middle" fill="#d8d9ec" font-size="8">'+n+'</text>':'')+((j%4===0||j===23)?'<text x="'+(x+5)+'" y="132" text-anchor="middle" fill="#a7aaba" font-size="9">'+String(j).padStart(2,'0')+'</text>':'')}).join('')+'</svg>';
    document.getElementById('peak').textContent='共 '+sum+' 次'+(sum ? ' · 峰值时段 '+v.map((n,j)=>n===peak?String(j).padStart(2,'0')+':00':'').filter(Boolean).join('、') : ' · 暂无展开记录');
  }
  chart(0);
  </script></html>`;
}

const local=FileManager.local();
const family=config.widgetFamily||'large';
const mode=!config.runsInWidget?'report':family==='extraLargePortrait'?'portrait':['small','medium'].includes(family)?'basic':'large';
const cacheFor=m=>local.joinPath(local.documentsDirectory(),`duo-fold-widget-v27-${m}.json`);
const cachePath=cacheFor(mode);
// Reuse filenames; schema 31 in fingerprint invalidates earlier statistical semantics.
// Diagnostics: only opt-in; no timers or network calls. Separate bounded logs by family.
const VERSION='3.1.1', preferenceKey='org.anndi.duofold.diagnostics.enabled';
function diagnosticPreference(){try{if(Keychain.contains(preferenceKey))return Keychain.get(preferenceKey)==='true';}catch(e){}return SETTINGS.diagnostics.enabled===true;}
const enabled=diagnosticPreference();
const started=Date.now();
const logFamilies=['small','medium','large','extraLargePortrait','other','report','share'];
const diagFamily=!config.runsInWidget?'report':logFamilies.includes(family)&&family!=='report'?family:'other';
const diag=enabled?{version:VERSION,at:N,family:diagFamily,mode,cache:'not-applicable',downloads:0,reads:0,writes:0,stage:'start',ok:false}:null;
const doc=local.documentsDirectory();
const logPath=f=>local.joinPath(doc,`duo-performance-v30-${f}.json`);
function readArray(path){try{const v=JSON.parse(local.readString(path));return Array.isArray(v)?v:[];}catch(e){return [];}}
function logLimit(){return Math.max(1,Math.floor(SETTINGS.diagnostics.maxRecords/logFamilies.length));}
function recentLogs(f){return readArray(logPath(f)).filter(x=>Number.isFinite(x.at)&&x.at>=N-SETTINGS.diagnostics.retentionDays*D&&x.at<=N+1000).slice(-logLimit());}
function saveDiagnostic(){
  if(!diag)return;
  diag.totalMs=Date.now()-started;
  try{const list=recentLogs(diagFamily);list.push({...diag});local.writeString(logPath(diagFamily),JSON.stringify(list.slice(-logLimit())));}catch(e){console.log('Duo diagnostic log write failed');}
}
function collectLogs(){return logFamilies.flatMap(recentLogs).sort((a,b)=>a.at-b.at);}
function quantile(v,q){if(!v.length)return null;const x=v.slice().sort((a,b)=>a-b);return x[Math.max(0,Math.ceil(x.length*q)-1)];}
function summarize(records){
  const widgets=records.filter(x=>x.family!=='report'&&x.family!=='share'), successes=widgets.filter(x=>x.ok), times=successes.map(x=>x.totalMs), cache=widgets.filter(x=>x.cache==='hit'||x.cache==='miss'), hits=cache.filter(x=>x.cache==='hit').length;
  const p95=quantile(times,.95), errors=widgets.filter(x=>!x.ok).length;
  const message=errors?'检测到小组件运行异常，建议导出诊断报告检查。':widgets.length<5?'诊断已开启，正在积累运行样本。':p95>1000?'部分运行耗时偏高，建议导出诊断报告进一步分析。':'近期小组件运行情况良好，暂未发现明显耗时或稳定性异常。';
  return {message,widgetRuns:widgets.length,errors,p95,median:quantile(times,.5),mean:times.length?sum(times)/times.length:null,cacheHits:hits,cacheEligible:cache.length,downloads:sum(records.map(x=>x.downloads||0)),byFamily:logFamilies.map(f=>{const r=records.filter(x=>x.family===f),t=r.filter(x=>x.ok).map(x=>x.totalMs);return {family:f,runs:r.length,errors:r.filter(x=>!x.ok).length,median:quantile(t,.5),p95:quantile(t,.95)};})};
}
async function exportDiagnostics(){
  const records=collectLogs(), payload={schema:1,version:VERSION,exportedAt:new Date().toISOString(),retentionDays:SETTINGS.diagnostics.retentionDays,summary:summarize(records),records,limitations:'Observed script runs only. Timings exclude host startup, system scheduling, widget compositing, report viewing and diagnostic log write. No direct battery measurement.'};
  const path=local.joinPath(local.temporaryDirectory(),`Duo-Performance-v30-${dayKey(now)}.json`);
  local.writeString(path,JSON.stringify(payload,null,2));
  try{await ShareSheet.present([path]);}finally{try{local.remove(path);}catch(e){}}
}
async function load(){
  const t0=Date.now();if(diag)diag.stage='metadata';
  const path=fm.joinPath(fm.bookmarkedPath(SETTINGS.bookmark),SETTINGS.filename);
  if(!fm.fileExists(path))throw Error('原始 CSV 不存在；请检查文件夹书签及文件名称。');
  const stampFor=()=>{const mod=fm.modificationDate(path),size=fm.fileSize(path);if(!mod||!Number.isFinite(+mod)||!Number.isFinite(size)||size<=0)return null;return JSON.stringify([path,+mod,size,dayKey(now),now.getTimezoneOffset(),SETTINGS.frequencyCuts,SETTINGS.durationCuts,SETTINGS.minProfileDays,SETTINGS.minProfileSessions,SETTINGS.locale,31,Intl.DateTimeFormat().resolvedOptions().timeZone]);};
  let stamp=null;try{stamp=stampFor();if(diag)diag.csvBytes=JSON.parse(stamp)[2];}catch(e){}
  if(diag)diag.metadataMs=Date.now()-t0;
  if(config.runsInWidget){
    const t=Date.now();if(diag){diag.stage='cache';diag.cache='miss';diag.cacheReason='missing-or-unreadable';}
    for(const cm of (mode==='basic'?['basic','large','portrait']:mode==='large'?['large','portrait']:[mode]))try{
      const candidate=cacheFor(cm);
      const c=JSON.parse(local.readString(candidate));
      if(diag){diag.reads++;diag.cacheBytes=local.fileSize(candidate);diag.cacheReason=stamp===null?'metadata-unavailable':c.stamp!==stamp?'source-or-day-changed':N<c.saved?'clock-changed':'expired';}
      if(stamp!==null&&c.stamp===stamp&&N-c.saved<SETTINGS.refreshMinutes*60000&&N>=c.saved){if(diag){diag.cache='hit';diag.cacheMode=cm;delete diag.cacheReason;diag.cacheReadMs=Date.now()-t;}return c.a;}
    }catch(e){}
    if(diag)diag.cacheReadMs=Date.now()-t;
  }
  if(diag)diag.stage='download';
  if(!fm.isFileDownloaded(path)){const t=Date.now();if(diag)diag.downloads++;await fm.downloadFileFromiCloud(path);if(diag)diag.downloadMs=Date.now()-t;try{stamp=stampFor();if(diag)diag.csvBytes=JSON.parse(stamp)[2];}catch(e){stamp=null;}}
  const t=Date.now();if(diag)diag.stage='csv-read';const raw=fm.readString(path);if(diag){diag.reads++;diag.csvReadMs=Date.now()-t;}
  if(!raw)throw Error('原始 CSV 为空');
  const t2=Date.now();if(diag)diag.stage='analysis';const a=analyze(raw,mode);a.savedAt=N;
  if(diag){diag.analysisMs=Date.now()-t2;diag.statisticsMs=Math.max(0,diag.analysisMs-(diag.parseMs||0));}
  if(config.runsInWidget&&stamp!==null){const t3=Date.now();try{if(stamp===stampFor()){local.writeString(cachePath,JSON.stringify({stamp,saved:N,a}));if(diag){diag.writes++;diag.cacheBytes=local.fileSize(cachePath);}}else if(diag)diag.cacheWriteSkipped='source-changed';}catch(e){if(diag)diag.cacheWriteFailed=true;}if(diag)diag.cacheWriteMs=Date.now()-t3;}
  return a;
}
// Share renderer: one opaque bitmap, only after an explicit foreground action.
const SHARE_NAMES={today:'今日使用',profile:'使用习惯画像',heatmap:'本周使用节律',weekly:'本周概览',overview:'综合信息'};
function renderShareCard(a,kind,ratio){
  if(!Object.prototype.hasOwnProperty.call(SHARE_NAMES,kind)||!['square','portrait'].includes(ratio))throw Error('无效分享模板');
  const H=ratio==='portrait'?1440:1080, W=1080, tall=H>W, p=64, R=W-p, width=R-p;
  const c=new DrawContext();c.size=new Size(W,H);c.opaque=true;c.respectScreenScale=false;
  const palette=new Map(),fonts=new Map();
  const col=s=>{if(!palette.has(s))palette.set(s,new Color(s));return palette.get(s);};
  const font=(n,b)=>{const k=n+':'+b;if(!fonts.has(k))fonts.set(k,b?Font.boldSystemFont(n):Font.systemFont(n));return fonts.get(k);};
  const fg='#F4F2FA',sub='#C0BBD3',ac=SETTINGS.accent;
  function rect(x,y,w,h,color){if(w<=0||h<=0)return;c.setFillColor(col(color));c.fillRect(new Rect(x,y,w,h));}
  function label(s,x,y,w,n=28,color=fg,b=false,align='left'){
    const str=String(s),units=Array.from(str).reduce((v,ch)=>v+(/[\u0000-\u007f]/.test(ch)?0.67:1.08),0);
    n=Math.max(10,Math.min(n,Math.floor(w/Math.max(1,units))));
    c.setFont(font(n,b));c.setTextColor(col(color));if(align==='center')c.setTextAlignedCenter();else if(align==='right')c.setTextAlignedRight();else c.setTextAlignedLeft();
    c.drawTextInRect(String(s),new Rect(x,y,w,n*1.6));
  }
  function line(y){rect(p,y,width,1,'#49435E');}
  function title(s,y){label(s,p,y,width,32,fg,true);}
  function metrics(items,y,row=126){items.forEach(([l,v],i)=>{const x=p+(i%2)*(width/2+10), yy=y+Math.floor(i/2)*row;label(l,x,yy,width/2-24,25,sub);label(v,x,yy+37,width/2-24,String(v).length>13?34:46,fg,true);});}
  function bars(values,labels,known,y,h,format=String){
    const step=width/values.length, max=Math.max(1,...values), base=y+h-40, area=h-83;
    values.forEach((n,i)=>{const x=p+i*step, bh=n/max*area;if(known[i]){rect(x+step*.20,base-Math.max(2,bh),step*.60,Math.max(2,bh),n?ac:'#514965');if(values.length<=7||n)label(format(n),x,base-Math.max(2,bh)-32,step,values.length>7?18:23,fg,false,'center');}else if(values.length<=7)label('—',x,base-35,step,23,sub,false,'center');if(labels[i])label(labels[i],x,base+8,step,values.length>7?19:25,sub,false,'center');});
  }
  function weekBars(key,y,h){const time=key==='time';bars(a.recent.map(d=>time?d.time/3600000:d.n),a.recent.map(d=>d.label),a.recent.map(d=>d.known),y,h,time?v=>v.toFixed(1)+'h':String);}
  function heat(y,h){const grid=a.heat.biHourlyWeek, max=Math.max(1,...grid.flat().map(x=>x||0)),left=p+76,step=(width-76)/12,cellH=(h-105)/7;
    PERIODS.forEach(g=>label(g.label,left+g.start/2*step,y,(g.end-g.start)/2*step,21,sub,false,'center'));
    for(let j=0;j<12;j++)label(hourLabel(j*2),left+j*step,y+31,step,21,sub,false,'center');
    grid.forEach((r,i)=>{label('周'+'一二三四五六日'[i],p,y+63+i*cellH+1,70,Math.min(24,Math.floor((cellH-2)/1.6)),sub);r.forEach((n,j)=>rect(left+j*step+2,y+63+i*cellH,step-5,cellH-5,heatColor(n,max)));});
    const yy=y+h-30;label('少',p,yy,42,22,sub);HEAT.forEach((v,i)=>rect(p+45+i*36,yy+4,29,23,v));label('多',p+230,yy,50,22,sub);rect(R-205,yy+4,28,23,UNKNOWN);label('未记录 / 未来',R-170,yy,170,20,sub);
  }
  function structure(y){const b=a.behavior;title('单次展开时长结构',y);rect(p,y+54,width,18,'#48425A');let x=p;b.structure.forEach((v,i)=>{const z=width*v.ratio;rect(x,y+54,z,18,COLORS[i]);x+=z;label(v.label+' '+(b.sessionCount?Math.round(v.ratio*100)+'%':'—'),p+i*width/4,y+84,width/4,25,COLORS[i]);});}
  function periodBars(y,step=46){const counts=PERIODS.map(g=>sum(a.heat.biHourlyWeek.map(row=>sum(row.slice(g.start/2,g.end/2).map(n=>n||0))))),total=sum(counts);PERIODS.forEach((g,i)=>{const yy=y+i*step,r=total?counts[i]/total:0;label(g.label,p,yy,100,25,sub);rect(p+115,yy+8,width-220,13,'#49435E');rect(p+115,yy+8,(width-220)*r,13,ac);label(total?Math.round(r*100)+'%':'—',R-95,yy,95,25,fg,false,'right');});}
  // Flat background with restrained geometric line ornament, no raster assets or shadows.
  rect(0,0,W,H,'#211D35');
  c.setStrokeColor(new Color('#A6A4FF',.10));c.setLineWidth(1.5);
  for(let i=0;i<9;i++){const path=new Path();path.move(new Point(680+i*35,0));path.addLine(new Point(W,220+i*30));c.addPath(path);c.strokePath();}
  label('Duo Fold Analytics',p,48,width,34,ac,true);label(SHARE_NAMES[kind],p,111,width,52,fg,true);line(195);
  const b=a.behavior, stamp=dayKey(now)+' '+fmtHM(now), profileRange=b.days?dayKey(b.profileStart)+' — '+dayKey(add(new Date(b.profileEnd),-1)):'暂无完整记录日';
  let range=dayKey(week(now))+' — '+dayKey(now),cutoff=stamp, note='时长仅计已闭合会话 · 物理展开非屏幕使用时间';
  if(kind==='today'){
    range=dayKey(now);metrics([['展开次数',a.today.n+' 次'],['累计展开',dur(a.today.time)],['平均单次',avg(a.today.avg)],['最长单次',dur(a.today.long)]],230,tall?170:132);
    const y=tall?620:545;title('24 小时展开分布',y);bars(a.today.hour,a.today.hour.map((_,i)=>i%4===0||i===23?hourLabel(i):''),a.todayKnown,y+65,tall?490:280);
  }else if(kind==='weekly'){
    metrics([['本周展开次数',a.week.n+' 次'],['本周累计展开',dur(a.week.time)],['平均单次',avg(a.week.avg)],['最长单次',dur(a.week.long)]],225,tall?138:110);
    const y=tall?530:461, h=tall?330:195;title('每日展开次数',y);weekBars('n',y+48,h);title('每日展开时长',y+h+63);weekBars('time',y+h+110,h);note='自然周 · 灰空或 — 表示未记录 / 未来';
  }else if(kind==='profile'){
    range=profileRange;cutoff=dayKey(b.profileEnd)+' 00:00（不含）';note=`${b.days} 个完整日 · ${b.sessionCount} 次完整会话 · 动态画像`;
    label(b.type,p,228,width,72,fg,true);label(b.meaning,p,326,width,30,sub);
    metrics([['01 频率 · 日均展开',b.days?b.opensPerDay.toFixed(1)+' 次/日':'—'],['02 强度 · 日均累计',b.days?dur(b.dailyTime)+'/日':'—'],['03 结构 · 平均单次',b.sessionCount?dur(b.avgMinutes*60000):'—'],['04 节律 · 活跃时段',b.leading]],tall?440:395,tall?160:120);
    structure(tall?810:660);if(tall){title('综合使用画像',1040);label(b.valid?`会话占比最高：${b.dominant}；主要活跃：${b.leading}。`:'样本不足，暂不分类。',p,1095,width,30,sub);}
  }else if(kind==='heatmap'){
    label('主要活跃时段 · '+b.weekLead,p,230,width,34,fg,true);label('峰值：'+b.peakHour,p,286,width,27,sub);
    heat(360,tall?530:400);if(tall){title('五时段展开次数占比',920);periodBars(975,50);}else{label('每格2小时 · 色深表示展开次数较多',p,810,width,28,sub);}
    note='按展开次数统计 · 非展开时长';
  }else{
    label(b.type,p,218,width,50,fg,true);label('画像基于：'+profileRange,p,284,width,24,sub);
    const rows=[['今日',a.today],['本周',a.week],['历史',a.all]];rows.forEach(([l,v],i)=>{const yy=(tall?330:315)+i*(tall?91:48);label(l,p,yy,125,29,sub);label(v.n+' 次',p+145,yy,width*.32,38,fg,true);label(dur(v.time),p+width*.53,yy,width*.47,38,fg,true);});
    const y=tall?650:465;title('本周展开次数',y);weekBars('n',y+38,tall?205:145);title('本周使用节律',tall?900:655);heat(tall?950:695,tall?340:268);
    range='历史起始 '+dayKey(a.first)+' · 本周 '+dayKey(week(now));note='今日 / 本周 / 历史累计 · 画像周期独立';
  }
  line(H-106);label(range+'  |  截止 '+cutoff,p,H-94,width,19,sub);label(note,p,H-53,width-200,19,sub);label('anndi.org',R-190,H-54,190,23,ac,true,'right');
  return c.getImage();
}
async function shareCard(a,kind,ratio){
  const t=Date.now(), monitor=diagnosticPreference();let image;
  try{image=renderShareCard(a,kind,ratio);}catch(e){if(monitor)saveShareDiagnostic({kind,ratio,renderMs:Date.now()-t,ok:false});throw e;}
  const renderMs=Date.now()-t;
  // Share Image directly; no permanent or temporary PNG file is required.
  if(monitor)saveShareDiagnostic({kind,ratio,renderMs,ok:true});
  await ShareSheet.present([image]);
}
function saveShareDiagnostic(entry){
  try{const f='share',path=logPath(f),list=recentLogs(f);list.push({version:VERSION,at:Date.now(),family:f,mode:'share',...entry,totalMs:entry.renderMs,stage:'share-render',cache:'not-applicable'});local.writeString(path,JSON.stringify(list.slice(-logLimit())));}catch(e){}
}

let pendingAction=null, preferenceError=false;
async function clearDiagnostics(){
  const alert=new Alert();alert.title='清除诊断记录？';alert.message='仅清除本机 v2.7 / v2.8 / v3.0 / v3.1.x 的性能诊断日志，不影响原始 CSV 或统计缓存。';alert.addDestructiveAction('清除');alert.addCancelAction('取消');
  if(await alert.presentAlert()!==0)return;
  let failed=0;
  for(const v of ['27','28','30'])for(const f of logFamilies){const path=local.joinPath(doc,`duo-performance-v${v}-${f}.json`);try{if(local.fileExists(path))local.remove(path);}catch(e){failed++;}}
  const result=new Alert();result.title=failed?'部分记录未能清除':'诊断记录已清除';result.addAction('确定');await result.presentAlert();
}

try{
  const a=await load();
  if(config.runsInWidget){
    const t=Date.now();if(diag)diag.stage='widget-render';widget(a);Script.setWidget(w);if(diag){diag.renderMs=Date.now()-t;diag.ok=true;diag.stage='done';}saveDiagnostic();
  }else{
    const status=enabled?summarize(collectLogs()):null;
    const view=new WebView();
    view.shouldAllowRequest=request=>{
      const prefix='https://duo-diagnostics.invalid/';
      if(request.url==='about:blank'||request.url==='about:blank#')return true;
      if(['https://anndi.org/','https://bttnns.com/folds/'].includes(request.url)){pendingAction='external:'+request.url;return false;}
      if(!request.url.startsWith(prefix))return false;
      const action=request.url.slice(prefix.length);
      if(action==='enable'||action==='disable'){try{Keychain.set(preferenceKey,String(action==='enable'));}catch(e){preferenceError=true;}}
      else if(action==='export'||action==='clear'||/^share-(today|profile|heatmap|weekly|overview)$/.test(action))pendingAction=action;
      return false;
    };
    const t=Date.now();if(diag)diag.stage='report-html';const html=dashboard(a,status,enabled);if(diag){diag.htmlMs=Date.now()-t;diag.stage='webview-load';}
    const t2=Date.now();await view.loadHTML(html);if(diag){diag.webviewMs=Date.now()-t2;diag.ok=true;diag.stage='done';}saveDiagnostic();
    await view.present();
    if(preferenceError){const alert=new Alert();alert.title='诊断开关保存失败';alert.message='请重新打开报告确认状态，或修改 SETTINGS 中的默认值。';alert.addAction('确定');await alert.presentAlert();}
    if(pendingAction&&pendingAction.startsWith('external:'))Safari.open(pendingAction.slice(9));
    if(pendingAction==='export')await exportDiagnostics();
    if(pendingAction==='clear')await clearDiagnostics();
    if(pendingAction&&pendingAction.startsWith('share-')){
      const choice=new Alert();choice.title='分享'+SHARE_NAMES[pendingAction.slice(6)];choice.message='选择图片比例';choice.addAction('1:1 正方形');choice.addAction('3:4 纵向');choice.addCancelAction('取消');
      const selected=await choice.presentAlert();if(selected===0||selected===1)await shareCard(a,pendingAction.slice(6),selected===0?'square':'portrait');
    }
  }
}catch(e){
  if(diag&&!diag.ok){diag.errorStage=diag.stage;saveDiagnostic();}
  if(config.runsInWidget){w.backgroundColor=new Color('#15171e');text(w,'无法读取 Folds 数据',14,accent,true);text(w,String(e),10,muted);w.url=URLScheme.forRunningScript();w.refreshAfterDate=new Date(N+60*60000);Script.setWidget(w);}
  else{const alert=new Alert();alert.title='运行失败';alert.message=String(e)+'\n请确认文件夹书签以及 CSV 文件。';alert.addAction('确定');await alert.presentAlert();}
}
Script.complete();
