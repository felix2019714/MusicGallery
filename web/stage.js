'use strict';
paths.lyrics='M5 3h14q3 0 3 3v10q0 3-3 3h-9l-5 3v-3q-3 0-3-3V6q0-3 3-3M7 8h10M7 13h6';
paths.expand='M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6';
paths.contract='M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6';
const stage=$('stage'),verse=$('verses');
const focusState={job:0,id:0,lines:[],current:-1,browse:false,drag:false,frame:0,clockAt:0,art:'',source:'',status:'',imageStatus:''};
const currentTrack=()=>db.get(S.current);
let timingPreview=null;
// Keep the user's first vocal cue fixed even if a timed file replaces estimated lyrics.
function offset(){
 const first=focusState.lines[0];
 if(!first)return 0;
 const editing=timingPreview?.id===S.current&&$('dialog').open;
 const cue=editing?timingPreview.ms:S.firstLyricMs?.[S.current];
 if(cue==null)return editing?0:(S.offsets?.[S.current]||0);
 return first.start*1000-cue;
}
function stamp(s){
 if(!s)return NaN;
 if(s.endsWith('ms'))return parseFloat(s)/1000;
 return s.replace(/s$/,'').replace(',','.').split(':').reduce((a,v)=>a*60+Number(v),0);
}
function parseLyrics(text){
 text=text.replace(/^\uFEFF/,'').trim();
 const lines=[],rests=[];
 function put(start,raw,parts=[],end=NaN){
  const value=raw.trim();
  if(!Number.isFinite(start))return;
  if(!value){rests.push(start);return}
  if(/^(?:作词|作曲|词曲|编曲|制作人|混音|录音|演唱|歌手|歌词|词|曲|lyrics by|composed by|arranged by)\s*[:：]/i.test(value))return;
  if(parts[0]?.start>start)start=parts[0].start;
  lines.push({start,text:value,parts,sub:[],end:Number.isFinite(end)?end:undefined});
 }
 if(/<tt[\s>]/i.test(text)&&!/<!(ENTITY|DOCTYPE)/i.test(text)){
   const xml=new DOMParser().parseFromString(text,'application/xml');
   for(const p of xml.getElementsByTagNameNS('*','p')){
     let str='',parts=[],sub=[];
     for(const child of p.childNodes){
      const role=child.getAttribute?.('ttm:role')||'';
      if(role.includes('translation')||role.includes('roman')){sub.push(child.textContent);continue}
      const t=stamp(child.getAttribute?.('begin'));
      if(Number.isFinite(t))parts.push({start:t,end:stamp(child.getAttribute('end')),text:child.textContent});
      str+=child.textContent;
     }
     let start=stamp(p.getAttribute('begin'));
     if(!Number.isFinite(start))start=parts[0]?.start;
     put(start,str,parts,stamp(p.getAttribute("end")));for(const v of sub)put(start,v);
   }
   if(!lines.length)return {lines:[],plain:[]};
 }else{
   const bias=Number(text.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1]||0)/1000;
   const plain=[];
   for(const row of text.split(/\r\n?|\n/).slice(0,6000)){
    const marks=[...row.matchAll(/\[(\d{1,3}:\d{1,2}(?:[.:,]\d{1,3})?)\]/g)];
    if(!marks.length){
      if(!/^\s*\[[a-z]+:.*?\]\s*$/i.test(row)&&row.trim())plain.push(row.trim());
      continue;
    }
    const raw=row.slice(marks.at(-1).index+marks.at(-1)[0].length);
    const syllables=[...raw.matchAll(/<(\d{1,3}:\d{1,2}(?:[.,]\d+)?)>([^<]*)/g)];
    const parts=syllables.map(m=>({start:stamp(m[1])-bias,text:m[2]}));
    const value=raw.replace(/<\d{1,3}:\d{1,2}(?:[.,]\d+)?>/g,'');
    const starts=marks.map(mark=>stamp(mark[1].replace(/^(\d+:\d+):/,'$1.'))-bias);
    if(parts.length&&syllables[0].index>0)parts.unshift({start:starts[0],text:raw.slice(0,syllables[0].index)});
    for(const start of starts){
      const p=parts.map(v=>({...v,start:v.start+start-starts[0]}));
      const end=p.length&&!p.at(-1).text?p.at(-1).start:undefined;
      put(start,value,p.filter(x=>x.text),end);
    }
   }
   if(!lines.length)return {lines:[],plain};
 }
 lines.sort((a,b)=>a.start-b.start);
 const merged=[];
 for(const line of lines){
   const prev=merged.at(-1);
   if(prev&&Math.abs(prev.start-line.start)<.012){
    if(prev.text!==line.text)prev.sub.push(line.text);
   }else merged.push(line);
 }
 rests.sort((a,b)=>a-b);
 let r=0;
 merged.forEach((l,i)=>{
   while(r<rests.length&&rests[r]<=l.start)r++;
   if(rests[r]<(merged[i+1]?.start??Infinity))l.end=rests[r];
 });
 merged.forEach((l,i)=>l.parts.forEach((w,j)=>{
  if(!isFinite(w.end))w.end=l.parts[j+1]?.start??Math.min(l.end??Infinity,merged[i+1]?.start??Infinity,w.start+1.4);
 }));
 return {lines:merged,plain:[]};
}
let pictureKey='',pictureTicket=0;
async function stagePicture(){
 const t=currentTrack();if(!t)return;
 if(mobile)return musicHost.stagePicture(t);
 const key=t.id+':'+(t.stageArt||t.cover);
 if(key===pictureKey)return;
 const ticket=++pictureTicket,previous=pictureKey;
 pictureKey=key;
 const incoming=document.createElement('div');
 incoming.className='washLayer';
 incoming.innerHTML=cover(t.id,'ambient')+cover(t.id,'ambient');
 const frame=document.createElement('div');
 frame.innerHTML=cover(t.id,'',true);
 const next=frame.firstElementChild;
 const transition=previous&&!reduced.matches&&!stage.classList.contains('transitioning');
 const image=next.querySelector('img');
 for(const img of [next,...incoming.children].map(el=>el.querySelector('img')))if(img)img.loading='eager';
 if(transition&&image)await image.decode().catch(()=>{});
 if(ticket!==pictureTicket||stage.hidden)return;
 const prior=sleeve.lastElementChild,back=$('backdrop'),old=back.lastElementChild;
 // Keep the current layers visible until their replacements have decoded.
 if(!transition||!prior||!old){
   sleeve.replaceChildren(next);back.replaceChildren(incoming);return;
 }
 for(const container of [back,sleeve])while(container.childElementCount>1)container.firstElementChild.remove();
 back.append(incoming);sleeve.append(next);
 const sameTrack=previous.split(':')[0]===String(t.id);
 const blend=(item,prev,frames,ms)=>{
   const anim=item.animate(frames,{duration:ms,easing:'cubic-bezier(.22,.68,.28,1)'});
   anim.finished.then(()=>prev.remove(),()=>prev.remove());
 };
 blend(next,prior,[{opacity:0,transform:'scale('+(sameTrack?1:0.95)+')'},{opacity:1,transform:'none'}],sameTrack?150:235);
 blend(incoming,old,[{opacity:0},{opacity:1}],315);
}
function stageHeader(){
 syncWordsButton();
 syncSleeve();
 if(mobile&&$('stageBar').childElementCount){
   const toggle=$('stageBar').querySelector('[data-act=stageLyrics]');
   const on=!stage.classList.contains('artOnly');
   toggle.classList.toggle('on',on);
   toggle.setAttribute('aria-label',on?'隐藏歌词':'显示歌词');
   return;
 }
 html('stageBar',btn('stageBack','back','返回资料库','',22)+'<div class="spacer"></div>'+
   btn('stageLyrics','lyrics',stage.classList.contains('artOnly')?'显示歌词':'隐藏歌词',stage.classList.contains('artOnly')?'':'on',19)+
   (mobile?'':btn('stageFull',focusState.full?'contract':'expand',focusState.full?'退出全屏 (F11)':'全屏 (F11)','',17))+
   btn('stageMenu','more','播放页选项','',19));
}
function openStage(){
 if(!currentTrack())return closeStage();
 $('drawer').hidden=true;
 document.body.classList.remove('navOpen');$('search').blur();
 document.querySelector('main').inert=true;document.querySelector('aside').inert=true;
 const opening=stage.hidden;
 if(opening){
   pictureKey='';
   if(mobile){send('stage',{open:true});musicHost.showStage(true);}
 }
 if(opening)stage.classList.toggle('artOnly',portrait.matches);
 stage.hidden=false;
 stageHeader();stageLookup();stagePlayer();
 if(opening)pageTransition(true);
 else if(mobile)musicHost.alignArt();
}
async function closeStage(){
 if(focusState.exiting||stage.hidden)return;
 focusState.exiting=true;
 $('drawer').hidden=true;closeMenu();
 if(currentTrack())await pageTransition(false);
 focusState.exiting=false;
 if(focusState.full)stageAction('stageFull');
 send('cancelLookup');focusState.job++;focusState.id=0;
 document.querySelector('main').inert=false;document.querySelector('aside').inert=false;
 cancelMorph();stage.hidden=true;if(mobile){musicHost.showStage(false);send('stage',{open:false});}pictureTicket++;cancelAnimationFrame(focusState.frame);focusState.frame=0;focusState.motion=null;clearTimeout(focusState.returnTimer);
 $('drawer').hidden=true;drawer();closeMenu();paint();
}
const recentLyrics=new Map();
function stageLookup(force=false,refreshFiles=false){
 const f=focusState,t=currentTrack();
 if(!t)return;
 if(timingPreview&&timingPreview.id!==t.id&&$('dialog').open)$('dialog').close();
 clearTimeout(f.returnTimer);
 const query=S.hints?.[t.id]||{title:'',artist:'',album:''};
 const key=JSON.stringify([t.id,t.stamp,S.priority||'file',query]);
 // Returning to the same track should not rebuild and measure the entire
 // lyric sheet during the cover flight.
 const reuse=mobile&&!force&&key===f.lyricKey&&f.shownLyrics&&f.lines.length&&
    f.nodes?.[0]?.isConnected&&recentLyrics.get(key)===f.shownLyrics;
 $('prelude').hidden=true;$('follow').hidden=true;
 Object.assign(f,{motion:null,waiting:null,sample:null,anchorTime:null,lastFrame:null,job:f.job+1,id:t.id,browse:false,drag:false,art:'',source:'',status:'pending',imageStatus:'pending'});
 if(!reuse){
   Object.assign(f,{untimed:null,estimated:false,position:-1,realTiming:false,lines:[],current:-1});
   verse.className='';verse.scrollTop=0;
 }
 stagePicture();
 f.manual=force;f.lyricKey=key;
 if(force)recentLyrics.delete(f.lyricKey);
 f.shownLyrics=recentLyrics.get(f.lyricKey);
 if(reuse){
   verse.classList.remove('browse');
   syncLine(seconds);centerLine(false);
 }else if(f.shownLyrics)displayLyrics(f.shownLyrics);
 else emptyLyrics('正在查找歌词…');
 if(mobile)musicHost.watchLyrics(f.job);
 send('lookup',{id:t.id,job:f.job,online:S.online!==false,priority:S.priority||'file',force,...(mobile?{refreshFiles}:{}),...query});
}
function stageDetail(m){
 const f=focusState;
 if(stage.hidden||m.job!==f.job||m.id!==S.current||!currentTrack())return;
 const d=m.detail;
 if(d.kind==='image'){
  f.art=d.source;f.imageStatus=d.status;
  if(f.manual&&d.status==='none')toast('未找到匹配的封面');
  if(f.manual&&d.status==='error')toast('封面服务暂时无法连接');
  const t=currentTrack();
  if(d.value&&/^[A-F0-9]+(-hd)?\.jpg$/.test(d.value)&&d.value!==(t.stageArt||t.cover)){
    t.stageArt=d.value;t.remoteArt=!/^(内嵌|本地)/.test(d.source);
    send('mediaArt',mediaArt(t.id));stagePicture();html('art',cover(t.id));paint();drawer();
  }
 }else{
   f.status=d.status;f.source=d.source;
   if(mobile)musicHost.watchLyrics(0);
   if(d.status==='ok'){
     if(f.shownLyrics!==d.value){
       if(f.shownLyrics&&f.lines.length&&!f.estimated&&!parseLyrics(d.value).lines.length)return;
       displayLyrics(d.value);
     }
     f.shownLyrics=d.value;
     recentLyrics.delete(f.lyricKey);recentLyrics.set(f.lyricKey,d.value);
     if(recentLyrics.size>24)recentLyrics.delete(recentLyrics.keys().next().value);
   }else if(!f.shownLyrics&&mobile)emptyLyrics(musicHost.networkMessage(d.status),d.status!=='instrumental');
   else if(!f.shownLyrics)emptyLyrics(({none:'没有匹配的歌词',error:'歌词服务暂时不可用',dns:'无法连接歌词服务器，请检查网络',timeout:'歌词搜索超时，请重试',tls:'连接验证失败，请检查设备日期和网络',local:'没有本地歌词',offline:mobile&&S.online!==false?'网络不可用，未找到本地歌词':'没有本地歌词',instrumental:'纯音乐'})[d.status]||'暂无歌词',d.status!=='instrumental');
 }

}
function emptyLyrics(message,retry=false){
 html('verses','<div class="noWords">'+icon('lyrics',34)+'<div>'+esc(message)+'</div>'+
  (retry?(S.online===false?btn('stageOnline','refresh','允许联网搜索','',16,'允许联网搜索'):(mobile?btn('stageRetry','refresh','重试','',16,'重试')+btn('networkTest','info','检查网络','',16,'检查网络'):'')+btn('stageSearch','search','修改搜索信息','',16,'修改搜索信息')):'')+'</div>');
}

const splitText=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null;
function graphemes(text){
 return splitText?Array.from(splitText.segment(text),x=>x.segment):Array.from(text);
}
function syllables(line,next){
 const chunks=[];
 function split(text,begin,end){
   const units=graphemes(text);
   const weights=units.map(s=>/^\s$/u.test(s)?.18:/^\p{P}/u.test(s)?.36:/^[a-z0-9]$/i.test(s)?.48:1);
   const step=Math.max(.02,end-begin)/(weights.reduce((a,b)=>a+b,0)||1);
   let cursor=begin;
   units.forEach((text,i)=>{
     const start=cursor;cursor+=weights[i]*step;
     chunks.push({text,start,end:cursor});
   });
 }
 if(line.parts.length){
   for(const w of line.parts)split(w.text,w.start,w.end);
 }else{
   const chars=graphemes(line.text);
   const fallback=Math.max(1.15,Math.min(8,chars.length*.35));
   const bound=Math.min(line.end??Infinity,next?.start??Infinity);
   const until=line.estimated?line.end:isFinite(bound)&&bound-line.start<=Math.max(8,fallback*1.75)?bound:line.start+fallback;
   split(line.text,line.start,until);
 }
 return chunks;
}
// With no timestamps at all, provide a reversible estimate instead of a static page.
function approximateLines(plain,length){
 const rows=plain.map(s=>s.trim()).filter(s=>s&&!/^\[[^\]]+\]$/.test(s));
 if(rows.length<2||!Number.isFinite(length)||length<=0)return [];
 const lead=Math.min(7,length*.045),tail=Math.min(6,length*.035);
 const weights=rows.map(s=>1+Math.sqrt(Math.min(90,Array.from(s.replace(/\s+/g,'')).length))*.36);
 const step=(length-lead-tail)/weights.reduce((sum,x)=>sum+x,0);
 let at=lead;
 return rows.map((text,i)=>{
    const start=at;at+=weights[i]*step;
    return {text,start,end:at,parts:[],sub:[],estimated:true};
 });
}
function displayLyrics(text){
 const f=focusState;
 let {lines,plain}=parseLyrics(text);
 const length=duration||currentTrack()?.duration;
 f.untimed=!lines.length&&plain.length>1&&!(length>0)?text:null;
 if(!lines.length&&length)lines=approximateLines(plain,length);
 f.estimated=!!lines[0]?.estimated;
 verse.setAttribute('aria-label',f.estimated?'歌词（按时长估算）':'歌词');
 f.lines=lines;f.current=-1;f.position=-1;f.waiting=null;f.browse=false;f.motion=null;f.realTiming=false;
 $('prelude').hidden=true;$('follow').hidden=true;clearTimeout(f.returnTimer);
 if(!lines.length){
    if(!plain.length){emptyLyrics('没有可显示的歌词',true);return;}
    verse.className='plain';html('verses',plain.map(s=>'<div class="lineText">'+esc(s)+'</div>').join(''));return;
 }
 verse.className=mobile?'timed':'';
 const rows=lines.map((l,i)=>{
   if(l.parts.length)f.realTiming=true;
   return '<div class="lineText" data-line="'+i+'" role="button"><div class="primaryText">'+esc(l.text)+'<span class="ink" aria-hidden="true">'+esc(l.text)+'</span></div>'+l.sub.map(s=>'<small>'+esc(s)+'</small>').join('')+'</div>';
 }).join('');
 html('verses',mobile?'<div id="lyricTrack">'+rows+'</div>':
   '<div style="height:45%"></div>'+rows+'<div style="height:60%"></div>');
 f.nodes=verse.querySelectorAll('.lineText');
 syncLine(seconds);stageClock();centerLine(false);
}
// Measure the shaped text once per line or layout change. Never split the
// underlying text into transient glyph nodes (this also preserves kerning).
function measureLine(line,node){
 const text=node.firstChild,range=document.createRange(),box=node.getBoundingClientRect();
 if(!box.width)return;
 const style=getComputedStyle(node),scale=parseFloat(style.width)/box.width;
 const height=parseFloat(style.lineHeight);
 let index=0;
 for(const part of line.chars){
   const end=Math.min(text.length,index+part.text.length);
   range.setStart(text,index);range.setEnd(text,end);index=end;
   const r=range.getBoundingClientRect();
   part.x=(r.left-box.left)*scale;part.width=r.width*scale;
   part.y=Math.max(0,Math.round(((r.top+r.bottom)/2-box.top)*scale/height-.5))*height;
 }
 line.height=height;
}
function fillLine(i,at){
 const line=focusState.lines[i],chars=line.chars,node=focusState.nodes[i].firstChild;
 if(!line.height)measureLine(line,node);
 if(!line.height)return;
 let lo=0,hi=chars.length;
 while(lo<hi){const mid=(lo+hi)>>1;if(chars[mid].end<=at)lo=mid+1;else hi=mid}
 line.cursor=lo;
 const part=chars[lo],ink=node.lastElementChild;
 if(!part){ink.style.clipPath='inset(0)';return}
 const fraction=Math.max(0,Math.min(1,(at-part.start)/Math.max(.001,part.end-part.start)));
 const x=(part.x+fraction*part.width).toFixed(2)+'px',y=part.y+'px',bottom=part.y+line.height+'px';
 // Reveal complete rows plus only the sung portion of the current row.
 ink.style.clipPath='polygon(0 0,100% 0,100% '+y+','+x+' '+y+','+x+' '+bottom+',0 '+bottom+')';
}
function centerLine(smooth){
 const f=focusState;if(f.browse||!f.lines.length||!verse.clientHeight)return;
 if(mobile){
   musicHost.centerLyric(f.nodes[Math.max(0,f.position)],smooth);
   return;
 }
 if(f.position<0)return;
 const row=f.nodes[f.position];
 const target=Math.min(verse.scrollHeight-verse.clientHeight,Math.max(0,row.offsetTop+row.offsetHeight/2-verse.clientHeight*.45));
 if(!smooth||matchMedia('(prefers-reduced-motion:reduce)').matches){
   f.motion=null;verse.scrollTop=target;return;
 }
 const now=performance.now();
 f.motion={target,y:f.motion?.y??verse.scrollTop,v:f.motion?.v??0,last:now};
 scheduleClock();
}
function scrollFrame(now){
 const f=focusState,m=f.motion;
 if(!m||f.browse)return;
 // Critically damped motion. Preserve velocity when the next lyric arrives mid-scroll.
 const dt=Math.min(.08,Math.max(0,(now-m.last)/1000)),omega=11;
 const x=m.y-m.target,b=m.v+omega*x,decay=Math.exp(-omega*dt);
 m.y=m.target+(x+b*dt)*decay;m.v=(m.v-omega*b*dt)*decay;m.last=now;
 if(Math.abs(m.y-m.target)<.24&&Math.abs(m.v)<3){verse.scrollTop=m.target;f.motion=null}
 else verse.scrollTop=m.y;
}
function syncLine(at){
 const f=focusState;if(!f.lines.length)return;
 at+=offset()/1000+1e-8;
 let lo=0,hi=f.lines.length;
 while(lo<hi){const mid=(hi+lo)>>1;if(f.lines[mid].start<=at)lo=mid+1;else hi=mid}
 // Gaps pause highlighting without jumping back to the introduction.
 const previous=f.position;
 let i=f.position=lo-1;
 if(i>=0&&Number.isFinite(f.lines[i].end)&&at>=f.lines[i].end&&(f.lines[i+1]?.start??Infinity)-f.lines[i].end>1.4)i=-1;
 if(f.waiting!==(lo===0)){
   f.waiting=lo===0;verse.classList.toggle('waiting',f.waiting);
   $('prelude').hidden=!f.waiting||f.browse;
   if(f.waiting){
     f.motion=null;
     if(mobile)centerLine(false);
     else if(!f.browse)verse.scrollTop=0;
   }
 }
 if(i<0&&f.position>=0&&previous!==f.position)centerLine(false);
 if(i!==f.current){
   const old=f.current;f.current=i;
   if(old>=0){
     const prev=f.lines[old];
     prev.chars=null;prev.height=0;prev.cursor=null;
   }
   for(const j of new Set([old-1,old,old+1,i-1,i,i+1])){
     const row=f.nodes[j];if(!row)continue;
     row.classList.toggle('near',i>=0&&Math.abs(j-i)===1);row.classList.toggle('current',j===i);
   }
   if(i<0)return;
   const line=f.lines[i];
   line.chars=syllables(line,f.lines[i+1]);
   // LRC and TTML can contain indentation outside of their timed words.
   while(line.chars.length&&/^\s+$/.test(line.chars[0].text))line.chars.shift();
   while(line.chars.length&&/^\s+$/.test(line.chars.at(-1).text))line.chars.pop();
   centerLine(!f.drag&&(previous===-1?i===0:Math.abs(previous-i)<=3));
 }
 if(i>=0)fillLine(i,at);
}
function estimateTime(now){
 const f=focusState;
 if(!f.running)return f.anchorTime??seconds;
 return f.anchorTime+Math.min(.65,Math.max(0,(now-f.clockAt)/1000));
}
function scheduleClock(){
 if(!focusState.frame&&!stage.hidden)focusState.frame=requestAnimationFrame(onStageFrame);
}
function onStageFrame(now){
 const f=focusState;f.frame=0;
 if(stage.hidden)return;
 if(f.running&&!f.drag&&f.lines.length&&!stage.classList.contains('artOnly')){
   f.lastFrame=Math.max(f.lastFrame??0,estimateTime(now));
   syncLine(f.lastFrame);
 }
 scrollFrame(now);
 if(f.motion||f.running&&!f.drag&&f.lines.length&&!stage.classList.contains('artOnly'))scheduleClock();
}
function stageClock(){
 const f=focusState;if(f.drag||stage.hidden)return;
 if(f.untimed&&!f.lines.length&&duration>0){displayLyrics(f.untimed);return}
 $('scrub').max=duration||1;range($('scrub'),seconds);$('scrub').disabled=!loaded||duration<=0;
 const since=time(seconds),until='−'+time(Math.max(0,duration-seconds));
 if($('since').textContent!==since)$('since').textContent=since;
 if($('until').textContent!==until)$('until').textContent=until;
 const now=performance.now(),run=loaded&&isPlaying;
 if(f.running!==run||f.sample!==seconds||f.anchorTime==null||f.seek){
   const predicted=estimateTime(now),delta=seconds-predicted;
   const jump=f.seek||delta>.48||delta< -1.2||f.running!==run||!run||f.anchorTime==null;
   f.anchorTime=jump?seconds:predicted+delta*.22;
   if(jump)f.lastFrame=seconds;
   f.clockAt=now;f.running=run;f.sample=seconds;f.seek=false;
   if(run&&jump)syncLine(seconds);
   else if(mobile&&run&&f.lines.length&&!stage.classList.contains('artOnly')&&
           seconds-(f.lastFrame??0)>.24){
     // WebView may throttle animation frames after background playback.
     f.lastFrame=seconds;syncLine(seconds);
   }
 }
 if(!run)syncLine(seconds);
 else scheduleClock();
}

function stagePlayer(){
 const f=focusState,t=currentTrack();if(!t)return closeStage();
 if(!stage.hidden&&t.id!==f.id)stageLookup();
 const artist=[t.artist||'未知艺人',t.album].filter(Boolean).join(' · ');
 const metaKey=JSON.stringify([t.id,t.title,artist,isLiked(t.id)]);
 if(!mobile||$('meta').dataset.key!==metaKey){
 $('meta').dataset.key=metaKey;
 html('meta','<div><strong class="ell">'+esc(t.title)+'</strong><small class="ell">'+esc(artist)+'</small></div><button data-act="stageLike" aria-label="'+(isLiked(t.id)?'取消喜欢':'喜欢')+'">'+icon('star',18,isLiked(t.id))+'</button>');
 }
 const controls=$('controls').innerHTML;
 if(!mobile||f.controls!==controls){
 f.controls=controls;
 const bar=$('stageControls');
 if(mobile&&bar.childElementCount){
   for(const src of $('controls').children){
     const button=bar.querySelector('[data-act="'+src.dataset.act+'"]');
     if(!button)continue;
     if(button.innerHTML!==src.innerHTML)button.innerHTML=src.innerHTML;
     button.className=src.className;
     button.setAttribute('aria-label',src.getAttribute('aria-label'));
   }
 }else html('stageControls',controls+'<button class="wordsButton" data-act="stageLyrics"></button>');
 syncWordsButton();
 }
 if(!mobile||!$('silence').childElementCount)html('silence',icon(S.volume?'speaker':'mute'));
 range($('gain'),S.volume);
 if(!mobile||!$('upNext').childElementCount)html('upNext',icon('queue'));
 stageClock();
}
function cueText(ms){
 const minutes=Math.floor(ms/60000);
 return minutes+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
}
function parseCue(value){
 const match=value.trim().replace('：',':').replace('。','.').match(/^(?:(\d+):)?(\d+)(?:\.(\d{1,3}))?$/);
 if(!match||match[1]!=null&&+match[2]>=60)return NaN;
 return (+match[1]||0)*60000+Number(match[2])*1000+Number((match[3]||'').padEnd(3,'0'));
}
function timeDialog(){
 const track=currentTrack(),f=focusState;
 if(!track)return;
 if(!f.lines.length){toast('有可同步的歌词后才能校准');return}
 const id=track.id,d=$('dialog');
 const limit=Math.max(0,Math.ceil((duration||track.duration||360000)*1000)-1);
 const clamp=ms=>Math.min(limit,Math.max(0,Math.round(ms)));
 const original=()=>clamp(f.lines[0].start*1000);
 const preview={id,ms:clamp(f.lines[0].start*1000-offset()),reset:false};
 function refresh(){
   if(id!==S.current||stage.hidden)return;
   if(f.browse)followLine();
   syncLine(f.drag?+$('scrub').value:f.lastFrame??seconds);
   centerLine(false);
 }
 function validate(){
   const ms=parseCue(input.value);
   input.setCustomValidity(!Number.isFinite(ms)?'请输入分:秒或秒数，最多保留三位小数。':
     ms>limit?'首句时间不能超过歌曲时长。':'');
   return ms;
 }
 dialog('歌词校准','<p class="ell">'+esc(f.lines[0].text)+'</p>'+
  '<div class="cueHeading"><label for="cueTime">首句开始时间</label>'+
  '<button class="cueNow" '+(loaded?'':'disabled')+'>设为当前进度</button></div>'+
  '<div class="lyricAdjust"><button class="secondary" data-shift="-100">提前</button>'+
  '<input id="cueTime" type="text" required spellcheck="false" value="'+cueText(preview.ms)+'">'+
  '<button class="secondary" data-shift="100">延后</button></div>'+
  '<p>输入分:秒或秒数。每次微调 0.1 秒，后续歌词同步移动。</p>','保存',()=>{
    const ms=validate();
    if(!input.reportValidity()||id!==S.current)return false;
    S.firstLyricMs??={};
    if(preview.reset&&ms===original())delete S.firstLyricMs[id];else S.firstLyricMs[id]=ms;
    if(S.offsets)delete S.offsets[id];
    save();
 });
 timingPreview=preview;
 const input=d.querySelector('#cueTime');
 input.oninput=()=>{
   preview.reset=false;
   const ms=validate();
   if(!input.validity.valid)return;
   preview.ms=ms;
   refresh();
 };
 function setCue(ms){
   input.value=cueText(clamp(ms));
   input.oninput();
 }
 for(const button of d.querySelectorAll('[data-shift]')){
   button.onclick=()=>setCue(preview.ms+Number(button.dataset.shift));
 }
 d.querySelector('.cueNow').onclick=()=>setCue((f.running?estimateTime(performance.now()):seconds)*1000);
 const reset=document.createElement('button');
 reset.textContent='重置';reset.className='timingReset';
 reset.onclick=()=>{setCue(original());preview.reset=true};
 d.querySelector('.footer').prepend(reset);
 d.addEventListener('close',()=>{
   if(timingPreview!==preview)return;
   timingPreview=null;
   refresh();
 },{once:true});
}
function queryDialog(){
 const t=currentTrack(),hint=S.hints?.[S.current]||t;
 const field=(k,l)=>'<label class="query">'+l+'<input name="'+k+'" maxlength="150" value="'+esc(hint[k])+'"></label>';
 dialog('匹配歌词与封面',field('title','歌名')+field('artist','艺人')+field('album','专辑')+'<p>仅用于在线匹配。歌词按设置中的优先级选择，封面优先使用本地图片，音乐文件不会被修改。</p>','重新搜索',()=>{
   const query=Object.fromEntries([...$('dialog').querySelectorAll('input')].map(e=>[e.name,e.value.trim()]));
   if(!query.title||t.id!==S.current)return false;
   S.hints??={};S.hints[t.id]=query;delete t.stageArt;html('art',cover(t.id));save();stageLookup(true);
 });
}
function stageAction(code,at){
 if(focusState.exiting&&code!=='stageFull')return;
 switch(code){
  case 'openStage':openStage();break;
  case 'stageBack':closeStage();break;
  case 'stageFull':if(mobile)return;focusState.full=!focusState.full;send('fullscreen',{enabled:focusState.full});stageHeader();break;
  case 'stageLyrics':switchSleeve();break;
  case 'stageLike':like(S.current);stagePlayer();break;
  case 'stageSearch':queryDialog();break;
  case 'stageRetry':stageLookup(true);break;
  case 'follow':followLine();break;
  case 'stageOnline':S.online=S.online===false;save();prepare();stageLookup(true);break;
  case 'stageMenu':
   menu(at,[
    ...(mobile?[['shuffle',S.shuffle?'关闭随机播放':'开启随机播放',()=>action('shuffle')],['queue','待播清单',()=>action('queue')]]:[]),
    ['info','歌曲信息',()=>info(S.current)],
    ...(mobile?[S.online===false?['refresh','允许联网搜索',()=>stageAction('stageOnline')]:['search','搜索歌词与封面',queryDialog]]:[]),
    ['refresh','重新读取歌词与封面',()=>stageLookup(true,true)],
    ['clock','歌词校准',timeDialog]
   ],true);break;
 }
}
function followLine(){
 clearTimeout(focusState.returnTimer);focusState.browse=false;verse.classList.remove('browse');$('prelude').hidden=!focusState.waiting;if(focusState.waiting)verse.scrollTop=0;$('follow').hidden=true;centerLine(true);
}
function browseLines(){
 const f=focusState;if(!f.lines.length)return;
 if(!f.browse){
   f.motion=null;f.browse=true;$('prelude').hidden=true;verse.classList.add('browse');$('follow').hidden=false;
 }
 clearTimeout(f.returnTimer);f.returnTimer=setTimeout(followLine,4000);
}
if(mobile)musicHost.bindLyricGestures(verse);
else{
 verse.addEventListener('wheel',browseLines,{passive:true});
 verse.addEventListener('touchmove',browseLines,{passive:true});
 verse.addEventListener('keydown',e=>{if(['PageUp','PageDown','ArrowUp','ArrowDown','Home','End'].includes(e.key))browseLines()});
}
verse.onclick=e=>{
 const row=e.target.closest('[data-line]');if(!row)return;
 const t=focusState.lines[+row.dataset.line];
 if(!loaded){toast('请先播放歌曲');return}
 seconds=Math.max(0,Math.min(duration||Infinity,t.start-offset()/1000));
 focusState.seek=true;send('seek',{ms:Math.round(seconds*1000)});clock();followLine();
};
$('gain').oninput=e=>$('volume').oninput(e);
$('gain').onchange=()=>{range($('volume'),S.volume);html('silence',icon(S.volume?'speaker':'mute'));save()};
$('scrub').oninput=e=>{
 const v=+e.target.value;focusState.drag=true;range(e.target,v);
 $('since').textContent=time(v);$('until').textContent='−'+time(duration-v);syncLine(v);
};
$('scrub').addEventListener('pointercancel',()=>{focusState.drag=false;stageClock();});
$('scrub').addEventListener('blur',()=>{if(focusState.drag){focusState.drag=false;stageClock();}});
$('scrub').onchange=e=>{focusState.drag=false;seconds=+e.target.value;focusState.seek=true;send('seek',{ms:Math.round(seconds*1000)});clock();followLine()};
new ResizeObserver(()=>{
 const f=focusState;
 if(stage.hidden||!verse.clientWidth)return;
 const line=f.lines[f.current];
 if(line){
   line.height=0;
   fillLine(f.current,(f.drag?+$('scrub').value:f.lastFrame??seconds)+offset()/1000);
 }
 centerLine(false);
}).observe(verse);
document.addEventListener('keydown',e=>{
 if(mobile||stage.hidden||$('dialog').open||e.repeat)return;
 if(e.key==='F11'||(e.key==='Escape'&&focusState.full&&$('menu').hidden&&$('drawer').hidden)){
   e.stopImmediatePropagation();e.preventDefault();stageAction('stageFull');
 }
},true);
send('ready');
