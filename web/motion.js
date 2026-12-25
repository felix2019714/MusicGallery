'use strict';
const portrait=matchMedia('(max-aspect-ratio:26/25)');
const reduced=matchMedia('(prefers-reduced-motion:reduce)');
const sleeve=$('sleeve'),panel=$('versePanel');
let coverMotion,wordsMotion,metaMotion;
function syncSleeve(){
 if(portrait.matches){
   sleeve.setAttribute('role','button');
   sleeve.tabIndex=0;
   sleeve.dataset.act='stageLyrics';
   sleeve.setAttribute('aria-label',stage.classList.contains('artOnly')?'显示歌词':'显示专辑封面');
 }else{
   for(const key of ['role','tabindex','data-act','aria-label'])sleeve.removeAttribute(key);
 }
}
sleeve.onkeydown=e=>{
 if(!portrait.matches||!['Enter',' '].includes(e.key))return;
 e.preventDefault();e.stopPropagation();
 if(!e.repeat)sleeve.click();
};
function syncWordsButton(){
 const button=document.querySelector('.wordsButton');
 if(!button)return;
 const on=!stage.classList.contains('artOnly');
 button.classList.toggle('on',on);
 button.setAttribute('aria-pressed',String(on));
 button.setAttribute('aria-label',on?'显示封面':'显示歌词');
 if(mobile&&button.firstElementChild){
   const paths=button.querySelectorAll('path');
   paths[0].setAttribute('fill',on?'currentColor':'none');
   paths[1].setAttribute('fill',on?'#302d34':'currentColor');
   return;
 }
 button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.2 3.7h13.6a3.5 3.5 0 0 1 3.5 3.5v7.2a3.5 3.5 0 0 1-3.5 3.5h-8L6 22v-4.1h-.8a3.5 3.5 0 0 1-3.5-3.5V7.2a3.5 3.5 0 0 1 3.5-3.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="'+(on?'currentColor':'none')+'"/><path fill="'+(on?'#302d34':'currentColor')+'" d="M7 9a1.9 1.9 0 1 1 3.8 0q0 3.3-3.4 4.5l-.4-1Q9 11.6 9 10.7A1.8 1.8 0 0 1 7 9m6 0a1.9 1.9 0 1 1 3.8 0q0 3.3-3.4 4.5l-.4-1q2-.9 2-1.8A1.8 1.8 0 0 1 13 9"/></svg>';
}
function cancelMorph(){
 coverMotion?.cancel();wordsMotion?.cancel();metaMotion?.cancel();
 stage.classList.remove('changing');
 panel.style.cssText='';
}
portrait.onchange=()=>{
 cancelMorph();syncSleeve();closeMenu();document.body.classList.remove('navOpen');
};
function coverFrames(from,to,radius,steps){
 const endRadius=parseFloat(getComputedStyle(sleeve).borderTopLeftRadius);
 return steps.map(t=>{
   const k=1+(from.width/to.width-1)*(1-t);
   const x=(from.x-to.x)*(1-t),y=(from.y-to.y)*(1-t);
   return {transform:'translate('+x+'px,'+y+'px) scale('+k+')',borderRadius:((radius*(1-t)+endRadius*t)/k)+'px'};
 });
}
function switchSleeve(){
 if(stage.classList.contains('transitioning'))return;
 if(mobile)return musicHost.switchArt();
 const from=sleeve.getBoundingClientRect();
 const radius=parseFloat(getComputedStyle(sleeve).borderTopLeftRadius);
 const meta=$('meta'),old=meta.getBoundingClientRect();
 const before=panel.getBoundingClientRect(),area=panel.parentElement.getBoundingClientRect();
 cancelMorph();
 const large=stage.classList.toggle('artOnly');
 stageHeader();
 if(!large){
   stageClock();
   const f=focusState;
   const at=f.running?Math.max(f.lastFrame??0,estimateTime(performance.now())):seconds;
   syncLine(f.drag?+$('scrub').value:at);
   centerLine(false);
 }
 if(!portrait.matches||reduced.matches)return;
 const to=sleeve.getBoundingClientRect();
 if(!from.width||!to.width)return;
 stage.classList.add('changing');
 // The lyrics leave with the expanding sleeve, keeping their previous scroll offset.
 if(large){
   Object.assign(panel.style,{top:before.top-area.top+'px',height:before.height+'px'});
 }
 const steps=[0,.062,.288,.55,.738,.854,.918,.957,.981,.994,1];
 coverMotion=sleeve.animate(coverFrames(from,to,radius,steps),{duration:360,easing:'linear'});
 const dest=meta.getBoundingClientRect();
 const shift=old.y-dest.y,dx=old.x-dest.x;
 const tr=(x,y)=>'translate('+x+'px,'+y+'px)';
 metaMotion=meta.animate([
   {transform:tr(dx,shift),width:old.width+'px',opacity:1},
   {transform:tr(dx,shift*.54),width:old.width+'px',opacity:0,offset:.33},
   {transform:tr(0,shift*.07),width:dest.width+'px',opacity:0,offset:large?.42:.55},
   {transform:'none',width:dest.width+'px',opacity:1}
 ],{duration:390,easing:'ease-out'});
 const down=Math.min(innerHeight*.37,Math.abs(from.width-to.width)*.96);
 wordsMotion=panel.animate(large?[
  {opacity:1,transform:'none',filter:'blur(0)'},
  {opacity:.63,transform:tr(0,down*.25),filter:'blur(1px)',offset:.27},
  {opacity:0,transform:tr(0,down),filter:'blur(5px)'}
 ]:[
  {opacity:0,transform:tr(0,down*.78),filter:'blur(6px)'},
  {opacity:0,transform:tr(0,down*.23),filter:'blur(5px)',offset:.38},
  {opacity:.42,transform:tr(0,down*.038),filter:'blur(2px)',offset:.63},
  {opacity:1,transform:'none',filter:'blur(0)'}
 ],{duration:large?235:490,fill:'both'});
 const current=wordsMotion;
 Promise.all([wordsMotion.finished,metaMotion.finished,coverMotion.finished]).then(()=>{
   if(current===wordsMotion)cancelMorph();
 }).catch(()=>{});
}
// The mini player and full-screen player share one moving cover. Animate the
// glass perimeter independently of the contents, keeping all type at 1:1.
let flight;
async function pageTransition(open){
 flight?.finish();
 cancelMorph();
 if(mobile)return musicHost.transition(open);
 if(reduced.matches)return;
 const mini=$('player'),pill=mini.getBoundingClientRect(),thumb=$('art').getBoundingClientRect();
 const target=sleeve.getBoundingClientRect();
 const sheet=portrait.matches&&pill.width&&target.width&&thumb.width;
 const animations=[],duration=sheet?420:380;
 const animate=(el,frames)=>animations.push(el.animate(frames,{duration,fill:'both'}));
 stage.classList.add('transitioning');
 let ghost;
 if(sheet){
   const steps=open?[0,.105,.32,.525,.713,.824,.895,.938,.965,.982,.993,.998,1]:
                    [1,.924,.78,.56,.36,.205,.105,.048,.02,.006,0,0,0];
   const box=stage.getBoundingClientRect();
   const bottom=box.bottom-pill.bottom;
   const at=t=>1-t;
   const clamp=x=>Math.min(1,Math.max(0,x));
   // The left and right edges reach the sides just ahead of the top edge.
   animate(stage,steps.map(t=>{
     const k=at(t),l=pill.x*k*k,r=(box.right-pill.right)*k*k;
     const rad=pill.height*.5*Math.pow(k,.44);
     return {clipPath:'inset('+pill.top*k+'px '+r+'px '+bottom*k+'px '+l+'px round '+rad+'px)'};
   }));
   animate($('backdrop'),steps.map(t=>({opacity:clamp((t-.08)*1.15)})));
   animate(sleeve,coverFrames(thumb,target,7,steps));
   for(const el of document.querySelectorAll('#stageBar,#meta,.stageTime,#stageControls,.level,#versePanel')){
     animate(el,steps.map(t=>({transform:'translateY('+pill.top*at(t)+'px)',opacity:clamp((t-.34)*1.75)})));
   }
   ghost=document.createElement('div');
   ghost.className='pillGhost';
   ghost.setAttribute('aria-hidden','true');
   ghost.innerHTML='<div>'+miniName.innerHTML+'</div>'+Array.from($('controls').querySelectorAll('[data-act=pause] svg,[data-act=next] .skipPair'),el=>el.outerHTML).join('');
   Object.assign(ghost.style,{left:miniName.getBoundingClientRect().left+'px',right:innerWidth-pill.right+17+'px',height:pill.height+'px'});
   stage.append(ghost);
   animate(ghost,steps.map(t=>({transform:'translateY('+pill.top*at(t)+'px)',opacity:clamp(1-t*2.2)})));
   mini.style.visibility='hidden';
 }else{
   const views=[{opacity:0,transform:'scale(.98)'},{opacity:1,transform:'none'}];
   animations.push(stage.animate(open?views:views.reverse(),{duration,easing:open?'ease-out':'ease-in',fill:'both'}));
 }
 const active={finish(){for(const a of animations)a.finish()}};
 flight=active;
 try{await animations[0].finished}catch{}finally{
   for(const a of animations)a.cancel();
   ghost?.remove();
   if(flight===active){
     flight=null;mini.style.visibility='';stage.classList.remove('transitioning');
   }
 }
}

