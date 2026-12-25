const paths={
 music:'M9 18V6l12-3v12M9 10l12-3 M9 18a3.6 2.8 -16 1 1-7 2 3.6 2.8 -16 1 1 7-2M21 15a3.6 2.8 -16 1 1-7 2 3.6 2.8 -16 1 1 7-2',
 heart:'M12 21 3.5 12.5C-2 5 6 0 12 6c6-6 14-1 8.5 6.5Z',
 disc:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M5 11q.8-5 6-6m2 14q5-.7 6-6',
 person:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 20v-2c0-7 16-7 16 0v2Z',
 clock:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M12 6v6l4 2',
 plus:'M5 12h14M12 5v14', close:'M6 6l12 12M6 18 18 6', more:'M5 12h.1M12 12h.1M19 12h.1',
 folder:'M2 7V5Q2 4 4 4h5l2 2h9q2 0 2 2v10q0 2-2 2H4q-2 0-2-2ZM2 9h20',
 refresh:'M21 10a9 9 0 0 0-16-4L3 9m0-6v6h6m-6 5a9 9 0 0 0 16 4l2-3m0 6v-6h-6',
 gear:'M10 2h4l.6 2.3 2.5 1.3 2.3-.6 2 3.6-1.7 1.8v3.2l1.7 1.8-2 3.6-2.3-.6-2.5 1.3L14 22h-4l-.6-2.3-2.5-1.3-2.3.6-2-3.6 1.7-1.8v-3.2L2.6 8.6l2-3.6 2.3.6 2.5-1.3ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
 list:'M3 5h18M3 11h12M3 17h7m9-6v8a3 2 0 1 1-3-2h3',
 queue:'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',
 shuffle:'M3 6h2c6 0 8 12 13 12h3l-3-3m3 3-3 3M3 18h2q3 0 5-4M14 9q2-3 4-3h3l-3-3m3 3-3 3',
 repeat:'M3 11V9q0-4 4-4h13l-3-3m3 3-3 3M21 13v2q0 4-4 4H4l3-3m-3 3 3 3',
 prev:'M4 5h2v14H4zM19 5 7 12l12 7z',next:'M20 5h-2v14h2zM5 5l12 7-12 7z',
 play:'M6 4Q6 2 8 3l13 8q2 1 0 2L8 21q-2 1-2-1Z',pause:'M5 4h5v16H5zM15 4h5v16h-5z',
 speaker:'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8m3-11q7 7 0 14', mute:'M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5',
 panel:'M5 3h14q3 0 3 3v12q0 3-3 3H5q-3 0-3-3V6q0-3 3-3M9 4v16M5 8h1m-1 4h1',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',sort:'M3 6h18M6 12h12M9 18h6',
 check:'M4 12l5 5L20 6', down:'M6 9l6 6 6-6',back:'M15 5l-7 7 7 7',
 drive:'M3 14l2-9h14l2 9v5H3zM3 14h18M7 16.5h1',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 11v6m0-10v.5',
 star:'M12 2l3.2 6.5 7.1 1-5.1 5 1.2 7L12 18l-6.4 3.5 1.2-7-5.1-5 7.1-1Z',
 addlist:'M3 5h17M3 11h9M3 17h7m8-5v10m-5-5h10',
};
function icon(k,size=18,fill=false){
 const solid=['prev','next','play','pause'].includes(k);
 return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[k]}" fill="${solid||fill?'currentColor':'none'}" stroke="currentColor" stroke-width="${solid?1.1:k=='more'?3.6:1.85}" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
const sleeves=[
 ['#162668','#8266d5','#fea6a3','#432d86','#26195a','#16123e'],
 ['#005382','#45cace','#f8ffbf','#268d99','#14647e','#063c5c'],
 ['#323485','#ef7972','#ffe594','#c44766','#70245c','#35194b'],
 ['#07134a','#146fda','#78ffe6','#2257a7','#152975','#061343'],
 ['#401f72','#de4d98','#ffc388','#c34383','#751758','#430e50'],
 ['#113571','#7c85c7','#ffffff','#736aa1','#384982','#152956']
];
let artSerial=0;
function albumArt(i){
 const c=sleeves[i],g='sky'+(++artSerial);
 const designs=[
   '',
   '<circle cx="60" cy="60" r="40" fill="#e8ffee" opacity=".78"/><path fill="'+c[3]+'" d="M0 70Q46 39 73 66T120 70V120H0Z"/><path fill="'+c[4]+'" d="M0 87Q28 100 79 73T120 66V120H0Z"/>',
   '<circle cx="60" cy="60" r="47" fill="'+c[2]+'"/>'+Array.from({length:6},(_,n)=>'<path d="M0 '+(54+n*10)+'h120" stroke="'+c[3]+'" stroke-width="'+(n+1)+'"/>').join('')+'<path fill="'+c[5]+'" d="M0 93L35 66l15 18 14-10 20 16 36-32v62H0Z"/>',
   '<circle cx="60" cy="62" r="39" fill="'+c[0]+'"/><ellipse cx="60" cy="62" rx="76" ry="12" fill="none" stroke="'+c[2]+'" stroke-width="5" transform="rotate(-28 60 62)"/>',
   '<path d="M10 120V62A50 50 0 0 1 110 62V120" fill="'+c[3]+'"/><path d="M25 120V62A35 35 0 0 1 95 62V120" fill="'+c[4]+'"/><path d="M40 120V62A20 20 0 0 1 80 62V120" fill="'+c[5]+'"/><circle cx="60" cy="64" r="11" fill="'+c[2]+'"/>',
   '<path d="M0 98L49 29l12 20L80 21l40 66v33H0Z" fill="'+c[2]+'"/><path fill="'+c[3]+'" d="M0 101L49 29 29 87 80 21 69 91 120 64V120H0Z"/><path fill="'+c[5]+'" d="M0 90L29 69 76 88 120 59V120H0Z"/>'
 ];
 if(i!==0)return `<svg viewBox="0 0 120 120"><defs><linearGradient id="${g}" x2="0" y2="1"><stop stop-color="${c[0]}"/><stop offset="1" stop-color="${c[1]}"/></linearGradient></defs><path fill="url(#${g})" d="M0 0h120v120H0z"/>${designs[i]}</svg>`;
 return `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
 <defs><linearGradient id="${g}" x1=".2" y1="0" x2=".45" y2=".82"><stop stop-color="${c[0]}"/><stop offset=".57" stop-color="${c[1]}"/><stop offset="1" stop-color="${c[2]}"/></linearGradient></defs>
 <path fill="url(#${g})" d="M0 0h120v120H0z"/>
 ${Array.from({length:30},(_,n)=>`<circle cx="${(n*39+n*n*11)%119}" cy="${(n*n+19*n)%53}" r="${n%3?.42:.7}" opacity=".62" fill="white"/>`).join('')}
 <circle cx="77" cy="51" r="23" fill="#fff" opacity=".08"/><circle cx="77" cy="51" r="16" fill="#fffce3"/>
 <path d="M0 52Q18 68 36 69T73 61Q97 50 120 53V120H0" fill="${c[3]}" opacity=".8"/>
 <path d="M0 66Q19 57 42 69T83 74T120 56V120H0" fill="${c[4]}"/>
 <path d="M0 108C42 91 74 98 120 70V120H0" fill="${c[5]}"/>
 <path d="M0 77Q45 96 89 85Q36 102 0 94Z" fill="${c[2]}" opacity=".7"/>
 <path d="M0 84Q39 93 53 91L0 105Z" fill="${c[5]}"/></svg>`;
}
function sleevesFan(){return `<div class="fan"><div class="sleeve left">${albumArt(1)}</div><div class="vinyl"></div><div class="sleeve center">${albumArt(0)}<div class="note">${icon('music',53)}</div></div></div>`;}
