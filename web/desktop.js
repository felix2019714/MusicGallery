'use strict';
const caption=$('caption'),edges=$('resizeEdges');
caption.addEventListener('click',e=>{
 const b=e.target.closest('[data-window]');
 if(b)send('window',{command:b.dataset.window});
});
for(const [i,side] of ['w','e','n','nw','ne','s','sw','se'].entries()){
 const edge=document.createElement('div');
 edge.className=side;
 edge.style.cursor=side+'-resize';
 edge.onpointerdown=e=>{
   if(e.button!==0)return;
   e.preventDefault();
   send('window',{command:String(10+i)});
 };
 edges.append(edge);
}
function windowState({full,max}){
 document.body.classList.toggle('fullscreen',full);
 document.body.classList.toggle('maximized',max&&!full);
 const b=caption.querySelector('[data-window=max]');
 b.setAttribute('aria-label',max?'还原':'最大化');
 b.querySelector('svg').innerHTML=max?'<rect x="2.5" y="5.5" width="8" height="8" rx="1"/><path d="M5 5V2.5h8.5V11H11"/>':'<rect x="3.5" y="3.5" width="9" height="9" rx="1.3"/>';
}
// Each overflowing line runs independently. Keep its phase across play/pause.
const miniName=$('name');
function refreshLabel(){
 for(const label of miniName.querySelectorAll('.crawl')){
   const line=label.firstElementChild;
   const overflow=line.scrollWidth-label.clientWidth;
   const travel=overflow>1&&label.clientWidth&&!reduced.matches?overflow:0;
   if(Number(line.dataset.travel)===travel)continue;
   line.dataset.travel=travel;
   line.getAnimations().forEach(a=>a.cancel());
   if(!travel)continue;
   const duration=travel/22*1000+3000,hold=1500/duration;
   line.animate([{transform:'none'},{transform:'none',offset:hold},
    {transform:'translateX(-'+travel+'px)',offset:1-hold},{transform:'translateX(-'+travel+'px)'}],
    {duration,iterations:Infinity,direction:'alternate',easing:'linear'});
 }
}
matchMedia('(prefers-reduced-motion:reduce)').addEventListener('change',refreshLabel);
const labelObserver=new ResizeObserver(refreshLabel);
function setMiniLabel(t){
 const template=t?'<span class="crawl"><span>'+esc(t.title)+'</span></span><small class="crawl"><span>'+esc(t.artist||'未知艺人')+'</span></small>':'<span class="muted">尚未播放</span>';
 if(template===miniName.dataset.template)return;
 miniName.dataset.template=template;miniName.innerHTML=template;
 labelObserver.disconnect();
 for(const node of miniName.children)labelObserver.observe(node);
}
