'use strict';
window.MusicHost={
 mobile:true,insets:{top:0,left:0,right:0,bottom:0},
 post(message){
   if(message.action==='prepare')message.playing=loaded&&isPlaying;
   if(message.action==='play')message.request=musicHost.playRequest=(musicHost.playRequest||0)+1;
   AndroidMusic.post(JSON.stringify(message));
 },
 receive(handleMessage){
   window.fromAndroid=m=>{
     if(m.type==='init')musicHost.version=m.version;
     if(m.type==='detail'&&m.detail.kind==='lyrics'&&stage.classList.contains('artOnly')&&
        stage.classList.contains('transitioning')&&flight){
       // Finish the cover flight before measuring off-screen lyric lines.
       if(!focusState.exiting&&m.job===focusState.job)flight.lyrics=m;
       return;
     }
     if(m.type==='lookupNotice'){
       if(!stage.hidden&&focusState.job===m.job)toast(musicHost.networkMessage(m.status)+'，已显示缓存歌词');
       return;
     }
     if(m.type==='networkTest'){
       const out=document.querySelector('#dialog [data-network="'+m.key+'"]');
       if(out&&m.request===networkRequest)out.textContent=m.key==='link'?m.value:musicHost.networkMessage(m.value);
       return;
     }
     if(m.type==='missingStageArt'){
       const t=currentTrack();
       if(t&&!stage.hidden&&m.file===(t.stageArt||t.cover))sleeve.innerHTML=musicHost.placeholder(t.id%6,'');
       return;
     }
     if(m.type==='systemVolume'){
       S.volume=m.value;
       if(S.volume)lastVolume=S.volume;
       for(const k of ['volume','gain'])range($(k),S.volume);
       for(const k of ['mute','silence'])html(k,icon(S.volume?'speaker':'mute',19));
       return;
     }
     if(m.type==='insets'){
       musicHost.insets=m;scheduleBounds();
       const root=document.documentElement;
       for(const side of ['top','left','right','bottom'])root.style.setProperty('--safe-'+side,m[side]+'px');
       return;
     }
     if(m.type==='playback'){
       if(musicHost.playRequest&&m.request!==musicHost.playRequest)return;
       if(m.id&&!db.has(m.id))return;
       const changed=S.current!==m.id||loaded!==!!m.id||isPlaying!==m.playing;
       if(m.id)S.current=m.id;
       loaded=!!m.id;isPlaying=loaded&&m.playing;
       seconds=m.sec;duration=m.duration;
       if(m.history){S.history=m.history;S.plays=m.plays;}
       if(page==='history'&&changed)render();else paint();
       if(changed)player();else clock();
       return;
     }
     if(m.type==='scanning'||m.type==='done'||m.type==='cancelled'){
       $('scanStrip').hidden=m.type!=='scanning';
       $('scanLabel').textContent='正在扫描 · '+m.count+' 首';
     }
     handleMessage(m);
   };
 },
 about(pref){
   return pref('MusicGallery · Android  v'+musicHost.version,'制作者 Felix H','')+
     pref('操作说明','',btn('help','info','查看操作说明','secondary',16,'查看'))+
     pref('播放引擎','VideoLAN LibVLC 3.6.5（LGPL 2.1）。资料库保存在应用内。','');
 },
 help(){
   dialog('操作说明','<p>轻触歌名播放，点封面打开播放页。长按歌曲可多选。点排序按钮，选择「开始手动排序」，长按任意一行后拖动。点返回或再点排序按钮结束。队列可直接拖动封面排序。</p><p>点底部浮条进入播放页，点大封面切换歌词。横竖屏均可从封面或顶部空白处下滑返回曲库。轻触歌词跳转，滑动浏览，点右上角「…」校准时间或切换随机播放。</p><p>添加文件夹可同时读取同名歌词和封面。扫描设备音乐只读取系统媒体库。可在设置中关闭联网匹配。</p>');
 },
 tap(id){
   if(selected.size)select(id,{ctrlKey:true});
   else action('track:'+id);
 },
 back(){
   if($('dialog').open)$('dialog').close();
   else if(!$('menu').hidden)closeMenu();
   else if(!$('drawer').hidden)action('queue');
   else if(focusState.full)stageAction('stageFull');
   else if(!stage.hidden)closeStage();
   else if(document.body.classList.contains('navOpen'))document.body.classList.remove('navOpen');
   else if(editMode)musicHost.mode('');
   else if(selected.size)action('unselect');
   else if($('search').value)action('clear');
   else if(group)go(page);
   else if(page!=='all')go('all');
   else return false;
   return true;
 }
};
document.addEventListener('DOMContentLoaded',()=>{
 const library=document.createElement('div');
 library.id='libraryPlane';
 document.body.insertBefore(library,$('navBackdrop'));
 library.append($('navBackdrop'),document.querySelector('aside'),document.querySelector('main'));
 // Keep the transport outside the changing cover/lyrics grid.
 const deck=$('deck'),transport=document.createElement('div');
 transport.id='stageTransport';
 transport.append(deck.querySelector('.stageTime'),$('stageControls'),deck.querySelector('.level'));
 deck.append(transport);
 $('bar').insertAdjacentHTML('afterend','<div id="scanStrip" hidden><span id="scanLabel"></span>'+btn('cancel','','取消扫描','',0,'取消扫描')+'</div>');
});

// Keep nearby rows and their decoded covers alive. Only reconcile changed fields.
const mounted=new Map();
let editMode='',scrollFrameId=0,fillJob=0,fillIndex=0,hold=null,dragRow=null,blockClick=0;
// Share the six built-in illustrations instead of cloning hundreds of SVG paths.
const symbols=new Set();
window.MusicHost.placeholder=function(index,cls){
 if(!symbols.has(index)){
   document.querySelector('.maskDefs').insertAdjacentHTML('beforeend',
     '<symbol id="fallback'+index+'" viewBox="0 0 120 120">'+albumArt(index).replace(/^<svg[^>]*>|<\/svg>$/g,'')+'</symbol>');
   symbols.add(index);
 }
 return '<div class="cover '+cls+'"><svg viewBox="0 0 120 120"><use href="#fallback'+index+'"/></svg></div>';
};
let revision=0;
const rowTemplate=document.createElement('template');
function fillRows(first,last,refresh=false){
 const fresh=document.createDocumentFragment();
 for(let i=first;i<last;i++){
   const id=ids[i],t=db.get(id);
   let row=mounted.get(i);
   if(!row){
     rowTemplate.innerHTML=songRow(i).trim();
     row=rowTemplate.content.firstElementChild;
     row._art=t.stageArt||t.cover;
     row._star=isLiked(id);
     mounted.set(i,row);
     fresh.append(row);
   }else if(refresh&&row._revision!==revision){
     const star=isLiked(id);
     row.classList.toggle('playing',id===S.current);
     row.classList.toggle('selected',selected.has(id));
     if(row._star!==star){
       row._star=star;
       const button=row.querySelector('.star');
       button.classList.toggle('liked',star);
       button.setAttribute('aria-label',star?'取消喜欢':'喜欢');
       button.innerHTML=icon('star',16,star);
     }
     const pic=t.stageArt||t.cover;
     if(row._art!==pic){row._art=pic;row.querySelector('.cover').outerHTML=cover(id)}
     const count=row.querySelector('.count'),value=String(S.plays[id]||'–');
     if(count.textContent!==value)count.textContent=value;
     const box=row.querySelector('.pickBox'),checked=String(selected.has(id));
     if(box.getAttribute('aria-checked')!==checked)box.setAttribute('aria-checked',checked);
   }
   if(refresh)row._revision=revision;
 }
 if(fresh.childElementCount)$('rows').append(fresh);
}
function viewport(refresh=false){
 if($('columns').hidden)return;
 const pane=$('body'),top=Math.floor(pane.scrollTop/50),size=Math.ceil(pane.clientHeight/50)+1;
 if(refresh)revision++;
 // Mount text ahead of both scroll directions. Paint the viewport first on a long fling.
 const pad=Math.max(24,size*2);
 fillRows(Math.max(0,top-4),Math.min(ids.length,top+size+4),true);
 const a=Math.max(0,top-pad),b=Math.min(ids.length,top+size+pad);
 if(ids.length>400&&mounted.size>280){
   for(const [i,row] of mounted)if(i<top-95||i>top+95){row.remove();mounted.delete(i)}
 }
 fillRows(a,b,true);
 pane.classList.toggle('fastList',ids.length>32);
 if(ids.length<=400&&!fillJob&&fillIndex<ids.length){
   const fill=()=>{
     fillJob=0;
     if($('columns').hidden)return;
     const end=Math.min(ids.length,fillIndex+28);
     fillRows(fillIndex,end);fillIndex=end;
     if(end<ids.length)fillJob=requestIdleCallback(fill,{timeout:180});
   };
   fillJob=requestIdleCallback(fill,{timeout:180});
 }
}
function resetRows(){
 stopFling();$('body').classList.remove('fastList');
 if(fillJob)cancelIdleCallback(fillJob);
 fillJob=0;fillIndex=0;mounted.clear();$('rows').replaceChildren();
}
function setMode(next,id){
 if(editMode===next)return;
 endHold();finishDrop(false);closeMenu();
 const before=$('body').getBoundingClientRect().top;
 const scroll=$('body').scrollTop;
 editMode=next;
 selected.clear();
 if(id)selected.add(id);
 document.body.classList.toggle('picking',next==='pick');
 document.body.classList.toggle('arranging',next==='sort');
 if(next==='sort'){
   $('search').value='';$('search').blur();
   sort='manual';dir=1;
   render();
 }
 if(!next||next==='pick'){selection();paint()}
 $('body').scrollTop=scroll;
 if(!reduced.matches){
   const delta=before-$('body').getBoundingClientRect().top;
   $('body').animate([{transform:'translateY('+delta+'px)'},{transform:'none'}],{duration:230,easing:'cubic-bezier(.2,.8,.25,1)'});
   if(next==='pick')$('selectbar').animate([{transform:'translateY(100%)'},{transform:'none'}],{duration:230,easing:'ease-out'});
 }
}
function showSelection(){
 const bar=$('selectbar');
 bar.hidden=editMode!=='pick';
 if(bar.hidden)return;
 $('pickedCount').textContent='已选择 '+selected.size+' 项';
 const tool=(key,glyph,label)=>btn(key,glyph,label,'',20,'<span>'+label+'</span>');
 const all=selected.size===ids.length;
 bar.innerHTML=tool('pickedNext','next','下一首播放')+tool('pickedLike','heart','添加至我喜欢')+
   tool('addSelected','addlist','添加至歌单')+tool('pickedAll','check',all?'取消全选':'全选');
 for(const b of bar.children)b.disabled=!selected.size&&b.dataset.act!=='pickedAll';
}
function batchAction(code,at){
 if(!editMode)return false;
 if(code==='toggle'||code==='unselect'||code==='sort'){setMode('');return true}
 if(code==='pickedAll'){
   selected=selected.size===ids.length?new Set():new Set(ids);
   selection();paint();return true;
 }
 if(code==='pickedNext'){
   enqueue(selectedIds());setMode('');return true;
 }
 if(code==='pickedLike'){
   const known=new Set(S.likes.map(groupOf));let n=0;
   for(const id of selectedIds())if(!known.has(groupOf(id))){S.likes.push(id);known.add(groupOf(id));n++}
   liked=new Set(visibleTracks(S.likes));save();nav();setMode('');
   toast(n?'已添加 '+n+' 首到「我喜欢的」':'已在「我喜欢的」中');return true;
 }
 if(code==='addSelected'){
   const chosen=selectedIds(),rect=at.getBoundingClientRect();
   setMode('');addMenu(rect,chosen);return true;
 }
 return false;
}
Object.assign(window.MusicHost,{
 resetRows,mode:setMode,selection:showSelection,action:batchAction,
 paint(){if($('stage').hidden)viewport(true)},
 scroll(){
   if(!scrollFrameId)scrollFrameId=requestAnimationFrame(()=>{scrollFrameId=0;viewport()});
 }
});
document.getElementById('toggle').insertAdjacentHTML('afterend','<span id="pickedCount" aria-live="polite"></span>');
function endHold(){if(hold)clearTimeout(hold.timer);hold=null}
function beginDrop(row,e){
 const bounds=row.getBoundingClientRect();
 dragRow={id:+row.dataset.id,from:+row.dataset.pos,at:+row.dataset.pos,y:e.clientY,
   offset:e.clientY-bounds.top,ghost:row.cloneNode(true),frame:0};
 const g=dragRow.ghost;g.classList.add('lifted');
 g.removeAttribute('data-id');
 Object.assign(g.style,{left:bounds.left+'px',width:bounds.width+'px',transform:'translateY('+bounds.top+'px)'});
 document.body.append(g);
 document.body.classList.add('reordering');
 dropFrame();
}
function dropFrame(){
 const d=dragRow;if(!d)return;
 const pane=$('body'),r=pane.getBoundingClientRect();
 const top=Math.max(r.top,Math.min(r.bottom-50,d.y-d.offset));
 if(d.y<r.top+35)pane.scrollTop-=9;
 if(d.y>r.bottom-35)pane.scrollTop+=9;
 const at=Math.max(0,Math.min(ids.length-1,Math.round((pane.scrollTop+top-r.top)/50)));
 d.ghost.style.transform='translate3d(0,'+top+'px,0) scale(1.015)';
 if(d.last!==at||d.rows!==mounted.size){
   d.at=d.last=at;d.rows=mounted.size;
   for(const [i,row] of mounted){
     if(i<Math.min(d.from,at)-1||i>Math.max(d.from,at)+1){if(!row.dataset.shifted)continue;delete row.dataset.shifted}
     else row.dataset.shifted='1';
     row.classList.toggle('vacant',i===d.from);
     const shift=i>d.from&&i<=at?-1:i<d.from&&i>=at?1:0;
     row.style.transform='translateY('+(i+shift)*50+'px)';
   }
 }
 d.frame=requestAnimationFrame(dropFrame);
}
function finishDrop(commit){
 const d=dragRow;if(!d)return;
 cancelAnimationFrame(d.frame);dragRow=null;
 d.ghost.remove();document.body.classList.remove('reordering');
 for(const [i,row] of mounted){if(!row.dataset.shifted)continue;delete row.dataset.shifted;row.classList.remove('vacant');row.style.transform='translateY('+i*50+'px)'}
 if(commit&&d.from!==d.at)move([d.id],d.at,false,false);
}
document.addEventListener('pointerdown',e=>{
 if(e.button||!e.isPrimary||$('dialog').open)return;
 endHold();blockClick=0;
 const row=e.target.closest('.row,.qrow');if(!row)return;
 if(!editMode&&e.target.closest('button,input')||row.dataset.q&&(e.pointerType!=='touch'||e.target.closest('.cover,button')))return;
 hold={x:e.clientX,y:e.clientY,id:+row.dataset.id,q:+row.dataset.q,thumb:!!e.target.closest('.cover'),pointer:e.pointerId};
 if(hold.q||editMode==='pick')return;
 hold.timer=setTimeout(()=>{
   if(!hold||!row.isConnected)return;
   hold.long=true;
   if(editMode==='sort')beginDrop(row,e);
   else setMode('pick',+row.dataset.id);
   blockClick=performance.now()+1000;
 },390);
});
document.addEventListener('pointermove',e=>{
 if(hold?.pointer!==e.pointerId)return;
 if(dragRow){dragRow.y=e.clientY;return}
 if(Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>9)endHold();
});
// Let a regular swipe scroll natively until the long press has actually lifted a row.
document.getElementById('body').addEventListener('touchmove',e=>{if(dragRow&&e.cancelable)e.preventDefault()},{passive:false});
document.addEventListener('pointercancel',()=>{endHold();finishDrop(false)});
document.addEventListener('pointerup',e=>{
 if(!hold||hold.pointer!==e.pointerId)return;
 const {id,q,thumb}=hold;endHold();
 blockClick=performance.now()+500;
 if(dragRow){finishDrop(true);return}
 if(editMode==='sort')return;
 if(editMode==='pick'){select(id,{ctrlKey:true});return}
 if(q)start(q);
 else if(thumb){if(S.current!==id)playFrom(id);openStage()}
 else action('track:'+id);
});
document.addEventListener('click',e=>{
 if((editMode||performance.now()<blockClick)&&e.target.closest('.row,.qrow')){
   e.preventDefault();e.stopImmediatePropagation();
 }
},true);
document.addEventListener('contextmenu',e=>{
 if(e.target.closest('.row,.qrow')){e.preventDefault();e.stopImmediatePropagation()}
},true);
// The full-size bitmap stays in StageSurface. Pass only endpoints in CSS pixels.
// The native renderer scales them to its actual width, including split-screen.
let nativeArt='',stageResize=0,lastGlass='',warmFile=null,warmTimer;
const ease='cubic-bezier(.24,.64,.23,1)';
function stageBox(el){
 const r=el.getBoundingClientRect();
 return {viewport:innerWidth,x:r.left,y:r.top,w:r.width,h:r.height,
   radius:parseFloat(getComputedStyle(el).borderTopLeftRadius)||0};
}
function alignArt(ms=0,from=null,to=null){
 if(stage.hidden||stage.classList.contains('transitioning')||focusState.exiting&&!to)return;
 send('stageRect',{...(to||stageBox(sleeve)),from,ms:reduced.matches?0:ms});
}
function refreshGlass(){
 if(stage.hidden)return;
 const sheet=!$('menu').hidden?$('menu'):!$('drawer').hidden?$('drawer'):null;
 const box=sheet?stageBox(sheet):{};
 const key=JSON.stringify(box);
 if(key!==lastGlass){lastGlass=key;send('glassRect',box)}
}
function scheduleBounds(){
 cancelAnimationFrame(stageResize);
 stageResize=requestAnimationFrame(()=>{alignArt();refreshGlass()});
}
window.addEventListener('resize',scheduleBounds);
document.addEventListener('DOMContentLoaded',()=>{
 const bounds=new ResizeObserver(scheduleBounds);
 bounds.observe(sleeve);bounds.observe($('deck'));bounds.observe($('stageTransport'));
 const watch=new MutationObserver(refreshGlass);
 for(const sheet of [$('drawer'),$('menu')]){
   watch.observe(sheet,{attributes:true,attributeFilter:['hidden','style']});
   new ResizeObserver(refreshGlass).observe(sheet);
 }
});
Object.assign(window.MusicHost,{
 alignArt,
 warmArt(t){
   const file=t?.stageArt||t?.cover||'';
   if(file===warmFile)return;
   warmFile=file;clearTimeout(warmTimer);
   warmTimer=setTimeout(()=>{
     if(!stage.hidden)return;
     send('warmArt',{file});
     if(!currentTrack()||$('stageControls').childElementCount)return;
     // Prepare the first layout under the opaque library when WebView is idle.
     // stage.hidden stays true, so this never starts a lookup or the lyric clock.
     requestIdleCallback(()=>{
       if(!stage.hidden||!currentTrack()||$('stageControls').childElementCount)return;
       stage.inert=true;
       stage.classList.toggle('artOnly',portrait.matches);
       stageHeader();stagePlayer();
       stage.classList.add('preparing');
       requestAnimationFrame(()=>requestAnimationFrame(()=>stage.classList.remove('preparing')));
     });
   },120);
 },
 showStage(open){
   clearTimeout(warmTimer);
   stage.classList.remove('preparing');stage.inert=false;
   document.body.classList.toggle('nativeStage',open);
   nativeArt='';lastGlass='';
   if(!open)sleeve.replaceChildren();
 },
 stagePicture(t){
   const file=t.stageArt||t.cover||'';
   const key=t.id+':'+file;
   if(key===nativeArt)return;
   nativeArt=key;warmFile=file;
   send('stageArt',{file,reduced:reduced.matches});
   if(file)sleeve.replaceChildren();
   else sleeve.innerHTML=cover(t.id);
 },
 switchArt(){
   const meta=$('meta'),before=sleeve.getBoundingClientRect(),old=meta.getBoundingClientRect();
   cancelMorph();
   const large=stage.classList.toggle('artOnly');
   stageHeader();
   const after=sleeve.getBoundingClientRect(),dest=meta.getBoundingClientRect();
   const ms=portrait.matches?320:260;
   alignArt(ms);
   if(!large){
     stageClock();syncLine(focusState.lastFrame??seconds);centerLine(false);
   }
   if(reduced.matches||!after.width)return;
   const opts={duration:ms,easing:ease};
   if(!portrait.matches){
     const deck=$('deck');
     metaMotion=deck.animate([{transform:'translateX('+(old.x-dest.x)+'px)'},{transform:'none'}],opts);
     if(!large)wordsMotion=panel.animate([{opacity:0},{opacity:1}],opts);
     return;
   }
   stage.classList.add('changing');
   const move=(x,y)=>'translate('+x+'px,'+y+'px)';
   if(sleeve.childElementCount)coverMotion=sleeve.animate([
     {transform:move(before.x-after.x,before.y-after.y)+' scale('+before.width/after.width+')'},
     {transform:'none'}
   ],opts);
   const corner=large?old:dest,small=large?before:after;
   metaMotion=meta.animate([{transform:move(old.x-dest.x,old.y-dest.y)},
     {transform:move(corner.x-dest.x,small.bottom+8-dest.y),offset:large?.12:.88},
     {transform:'none'}],opts);
   const hidden={opacity:0,transform:move(0,26)},shown={opacity:1,transform:'none'};
   wordsMotion=panel.animate(large?[shown,hidden]:[hidden,shown],
      {duration:large?125:230,delay:large?0:90,easing:ease,fill:'both'});
   const current=metaMotion;
   current.finished.then(()=>{if(metaMotion===current)cancelMorph()},()=>{});
 },
 async transition(open){
   const ms=reduced.matches?0:open?370:310;
   if(!open)viewport(true);
   const mini=stageBox($('art')),full=stageBox(sleeve),shrink=portrait.matches&&mini.w>0;
   if(!ms){alignArt();return}
   stage.classList.add('transitioning');
   const library=$('libraryPlane');
   const parts=[$('stageBar'),$('meta'),$('stageTransport')];
   if(!stage.classList.contains('artOnly'))parts.push(panel);
   if(sleeve.childElementCount)parts.push(sleeve);
   const hidden={opacity:0,transform:'translate3d(0,22px,0)'},shown={opacity:1,transform:'none'};
   const fade=library.animate(open?[{opacity:1},{opacity:0,offset:.64},{opacity:0}]:
     [{opacity:0},{opacity:0,offset:.30},{opacity:1}],{duration:ms,fill:'both'});
   const animations=[fade,...parts.map(part=>part.animate(open?[hidden,shown]:[shown,hidden],
     {duration:ms,fill:'both',easing:ease}))];
   // Commit both scenes at their starting pose before starting either clock.
   for(const a of animations)a.pause();
   const active={finish(){for(const a of animations)a.finish()}};
   flight=active;
   try{
     await new Promise(requestAnimationFrame);
     if(flight!==active)return;
     send('stageRect',{...(shrink&&!open?mini:full),from:shrink&&open?mini:null,ms,closing:!open});
     for(const a of animations)a.play();
     await fade.finished;
   }catch{}finally{
     for(const a of animations)a.cancel();
     if(flight===active){
       flight=null;stage.classList.remove('transitioning');
       if(open){
         alignArt();
         if(active.lyrics)stageDetail(active.lyrics);
       }
     }
   }
 }
});
// Keep the Android compositor and the virtual row window in the same frame.
// Touch inertia continues on the render clock, so a busy device cannot scroll
// hundreds of rows past the last populated window. Wheel and keyboard stay native.
let glide=0,pan=null;
function stopFling(){cancelAnimationFrame(glide);glide=0;pan=null}
function scrollList(delta){
 const pane=$('body'),last=pane.scrollTop;
 pane.scrollTop+=delta;
 if(pane.scrollTop===last)return false;
 viewport();
 return true;
}
function fling(speed){
 let last=performance.now();
 function frame(now){
   const elapsed=Math.min(36,Math.max(1,now-last));last=now;
   const distance=Math.sign(speed)*Math.min(Math.abs(speed)*elapsed,$('body').clientHeight*.36);
   speed*=Math.exp(-elapsed/390);
   if(Math.abs(speed)>.055&&scrollList(distance))glide=requestAnimationFrame(frame);
   else glide=0;
 }
 glide=requestAnimationFrame(frame);
}
document.addEventListener('pointerdown',e=>{
 stopFling();
 if(e.pointerType!=='touch'||!e.isPrimary||!e.target.closest('#body.fastList .row'))return;
 pan={id:e.pointerId,y:e.clientY,origin:e.clientY,t:e.timeStamp,speed:0,active:false};
},true);
document.addEventListener('pointermove',e=>{
 if(!pan||pan.id!==e.pointerId||dragRow)return;
 if(!pan.active&&Math.abs(pan.origin-e.clientY)<7)return;
 pan.active=true;endHold();
 const dy=pan.y-e.clientY,ms=Math.max(4,e.timeStamp-pan.t);
 pan.speed=.4*pan.speed+.6*dy/ms;
 pan.y=e.clientY;pan.t=e.timeStamp;
 scrollList(dy);
},true);
document.addEventListener('pointerup',e=>{
 if(!pan||pan.id!==e.pointerId)return;
 const p=pan;pan=null;
 if(!p.active||dragRow)return;
 blockClick=performance.now()+500;
 if(e.timeStamp-p.t<105)fling(Math.max(-5.5,Math.min(5.5,p.speed)));
},true);
document.addEventListener('pointercancel',stopFling,true);
// Timed lyrics have one coordinate system for playback and touch browsing.
// row.offsetTop is the untransformed line box, including prior wraps/translations.
function lyricOffset(track){
 return track.offsetTop+verse.getBoundingClientRect().top-track.getBoundingClientRect().top;
}
function moveLyrics(track,y,ms){
 track.style.transition=ms&&!reduced.matches?'transform '+ms+'ms cubic-bezier(.28,.08,.22,1)':'none';
 track.style.transform='translate3d(0,'+(-y)+'px,0)';
}
function bindLyricGestures(view){
 let pan=null;
 const track=()=>view.classList.contains('timed')?view.firstElementChild:null;
 const move=(rail,y,ms=0)=>{
   const last=rail.lastElementChild;
   const end=Math.max(last.offsetTop,rail.offsetTop+rail.offsetHeight-view.clientHeight);
   moveLyrics(rail,Math.max(0,Math.min(end,y)),ms);
 };
 view.addEventListener('touchstart',e=>{
   pan=null;
   const rail=track();
   if(!rail||e.touches.length!==1)return;
   const y=e.touches[0].clientY;
   pan={rail,origin:y,y,start:lyricOffset(rail),time:e.timeStamp,speed:0,active:false};
 },{passive:true});
 view.addEventListener('touchmove',e=>{
   if(!pan||pan.rail!==track()||e.touches.length!==1)return;
   const y=e.touches[0].clientY,dy=pan.origin-y;
   if(!pan.active){
     // At the very beginning allow the existing pull-down return gesture.
     if(Math.abs(dy)<6||pan.start<=1&&dy<0)return;
     pan.active=true;
   }
   // Keep a recovery timer even when Android takes over a multi-touch gesture
   // or suspends the app without delivering touchend.
   browseLines();
   if(e.cancelable)e.preventDefault();
   pan.speed=.45*pan.speed+.55*(pan.y-y)/Math.max(6,e.timeStamp-pan.time);
   pan.y=y;pan.time=e.timeStamp;
   move(pan.rail,pan.start+dy);
 },{passive:false});
 const end=e=>{
   const p=pan;pan=null;
   if(!p?.active||p.rail!==track())return;
   if(e.type==='touchend'&&e.cancelable)e.preventDefault();
   if(e.type==='touchend'&&e.timeStamp-p.time<100)
     move(p.rail,p.start+p.origin-p.y+Math.max(-3,Math.min(3,p.speed))*135,420);
   browseLines();
 };
 view.addEventListener('touchend',end,{passive:false});
 view.addEventListener('touchcancel',end,{passive:true});
 view.addEventListener('wheel',e=>{
   const rail=track();if(!rail)return;
   e.preventDefault();browseLines();
   move(rail,lyricOffset(rail)+e.deltaY*(e.deltaMode===1?24:e.deltaMode===2?view.clientHeight:1));
 },{passive:false});
 view.addEventListener('keydown',e=>{
   const rail=track();if(!rail)return;
   const page=view.clientHeight*.75;
   const step={PageUp:-page,PageDown:page,ArrowUp:-48,ArrowDown:48,Home:-Infinity,End:Infinity}[e.key];
   if(step==null)return;
   e.preventDefault();browseLines();move(rail,lyricOffset(rail)+step);
 });
}
// Allow lyric scrolling and slider gestures. Only claim a downward pull
// when it starts outside those controls or at the top of the lyric scroller.
const stageSurface=document.getElementById('stage');
let pull=null;
stageSurface.addEventListener('touchstart',e=>{
 pull=null;
 if(e.touches.length!==1||focusState.exiting||stage.classList.contains('transitioning')||
    !$('menu').hidden||!$('drawer').hidden||$('dialog').open||e.target.closest('button,input,select,a'))return;
 if(e.target.closest('#verses')&&(verse.classList.contains('timed')?
     lyricOffset(verse.firstElementChild)>1:verse.scrollTop>1))return;
 const t=e.touches[0];
 pull={x:t.clientX,y:t.clientY,id:t.identifier};
},{passive:true});
stageSurface.addEventListener('touchmove',e=>{
 if(!pull)return;
 const t=e.touches[0];
 if(e.touches.length!==1||t.identifier!==pull.id){pull=null;return}
 const dx=Math.abs(t.clientX-pull.x),dy=t.clientY-pull.y;
 if(dy< -8||dx>Math.max(10,dy)){pull=null;return}
 if(dy>10&&dy>1.35*dx&&e.cancelable)e.preventDefault();
},{passive:false});
stageSurface.addEventListener('touchend',e=>{
 const origin=pull;pull=null;
 if(!origin||stage.hidden||focusState.exiting)return;
 const t=e.changedTouches[0],dy=t.clientY-origin.y;
 if(t.identifier!==origin.id||dy<Math.max(48,Math.min(95,innerHeight*.105))||dy<1.5*Math.abs(t.clientX-origin.x))return;
 if(e.cancelable)e.preventDefault();
 closeStage();
},{passive:false});
stageSurface.addEventListener('touchcancel',()=>{pull=null},{passive:true});
window.addEventListener('resize',()=>{pull=null});
let networkRequest=0,lyricTimer;
Object.assign(window.MusicHost,{
 networkPref(pref){
   return pref('联网检测','检查歌词服务和当前连接。若设备限制应用联网，请在系统的应用信息中允许无线网络和移动网络。',
     btn('networkTest','info','检查网络','secondary',16,'检查网络')+btn('networkSettings','','系统设置','secondary',0,'系统设置'));
 },
 networkMessage(key){
   return ({ok:'连接正常',local:'没有本地歌词',none:'没有匹配的歌词',instrumental:'纯音乐',
     offline:'当前网络不可用',blocked:'系统限制了联网，请查看应用设置',
     dns:'无法解析歌词服务地址',timeout:'歌词服务请求超时',tls:'无法验证服务器证书，请检查系统时间',
     format:'歌词服务返回了异常内容','HTTP 429':'请求过于频繁，请稍后重试',
     'HTTP 403':'歌词服务拒绝了请求'})[key]||(/^HTTP \d+$/.test(key)?'服务返回 '+key:'暂时无法连接歌词服务');
 },
 bindLyricGestures,
 centerLyric(row,smooth){
   if(!row||!row.isConnected)return;
   moveLyrics(row.parentElement,row.offsetTop,smooth?540:0);
 },
 watchLyrics(job){
   clearTimeout(lyricTimer);
   if(!job)return;
   lyricTimer=setTimeout(()=>{
     if(stage.hidden||focusState.job!==job||focusState.shownLyrics)return;
     focusState.status='timeout';
     emptyLyrics('查询耗时较长，可重试或检查连接',true);
   },10500);
 },
 checkNetwork(){
   const online=S.online!==false,request=++networkRequest;
   const row=(label,key)=>'<div class="netLine"><b>'+label+'</b><span data-network="'+key+'">检测中…</span></div>';
   dialog('联网检测',row('本机','link')+(online?row('网易云音乐','netease')+row('LRCLIB','lrclib'):
     '<p>已选择仅本地与缓存，请先在播放页设置中允许联网。</p>')+
     '<p>若系统限制了流量，请在应用信息的联网控制中允许无线网络和移动网络。具体入口因设备而异。</p>'+
     btn('networkSettings','','打开应用信息','secondary',0,'打开应用信息'));
   send('checkNetwork',{request,online});
   setTimeout(()=>{
      if(request!==networkRequest)return;
      for(const out of document.querySelectorAll('#dialog [data-network]'))if(out.textContent==='检测中…')out.textContent='检测超时';
   },9500);
 }
});
// Render an actual slice with normal-flow rows. The spacers keep long queues
// scrollable without a many-thousand-pixel positioned layer for each row.
window.MusicHost.queue=function(){
 const el=$('drawer'),queue=S.queue.filter(id=>db.has(id));
 let q=el.querySelector('.qlist');
 const at=queue.indexOf(S.current);
 const pos=q?q.scrollTop:Math.max(0,at-1)*49;
 if(!q){
   el.innerHTML='<header><h2>待播清单</h2><small></small>'+btn('emptyQ','','清空待播','',0,'清空')+
      btn('queue','close','关闭')+'</header><div class="qlist"></div>';
   q=el.querySelector('.qlist');
 }
 el.querySelector('header small').textContent=queue.length+' 首';
 if(!queue.length){q.onscroll=null;q.innerHTML='<p class="muted">待播清单为空</p>';return}
 const render=scroll=>{
    const start=Math.max(0,Math.min(Math.floor(scroll/49)-10,queue.length-28));
    const end=Math.min(queue.length,start+Math.max(32,Math.ceil(q.clientHeight/49)+22));
    if(q._start===start&&q._end===end)return;
    q._start=start;q._end=end;
    let s='<div style="height:'+start*49+'px"></div>';
    for(let i=start;i<end;i++){
       const id=queue[i],t=db.get(id),active=id===S.current;
       s+='<div class="qrow '+(active?'playing':'')+'" data-q="'+id+'" data-pos="'+i+'">'+cover(id)+
         '<div class="ell">'+esc(t.title)+'<small class="ell">'+esc(t.artist||'未知艺人')+'</small></div>'+
         (active?icon('music'):btn('dropQ:'+id,'close','移出队列','',15))+'</div>';
    }
    q.innerHTML=s+'<div style="height:'+(queue.length-end)*49+'px"></div>';
 };
 q._start=-1;
 render(pos);
 q.scrollTop=pos;
 q.onscroll=()=>render(q.scrollTop);
 render(q.scrollTop);
};
