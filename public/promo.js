"use strict";
// The promotions banner at the top of the lobby (Casino Chips handoff).
// Keep just the offers you want to show; the first slide opens by default.
// For a new picture use a wide 2:1 file, set half to "full" and give a local path.
(()=>{
 const offers=[
  {name:'Ignition', operator:true, duration:7000, color:'#ff681d'},
  {name:'Tiger',    art:'/assets/banners/duo1.png', half:'top',    color:'#ff8a26'},
  {name:'Frost',    art:'/assets/banners/duo1.png', half:'bottom', color:'#6caaff'},
  {name:'Phantom',  art:'/assets/banners/duo2.png', half:'top',    color:'#c999ff'},
  {name:'Champion', art:'/assets/banners/duo2.png', half:'bottom', color:'#ffbf48'},
  {name:'Inferno',  art:'/assets/banners/duo3.png', half:'top',    color:'#ff5636'},
  {name:'Arctic',   art:'/assets/banners/duo3.png', half:'bottom', color:'#ff9c4a'}
 ];
 const defaults={
  tag:'Welcome offer',
  lead:'Make your first deposit and receive a',
  emphasis:'20%',
  headline:'deposit bonus',
  action:'View offer',
  terms:'Terms apply',
  // the same short terms as the wallet (wallet.js TERMS.bonus), with the default numbers
  details:'Opt in on the Wallet page before your first deposit: 20% of it as a bonus, up to $100. The bonus pays for SpinCounter wheel entries only. Play 10× the bonus within 30 days and it becomes cash, up to 10× the bonus. One per person.',
  href:''
 };
 const svg=(path,width)=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'" stroke="currentColor" stroke-width="'+(width||2.6)+'" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

 // Artwork is decorative. The offer, CTA and terms remain real HTML.
 function operatorArt(){
  const sectors=[3,4,5,10,40,3,4,5,10].map((value,i)=>{
   const hot=value===40;
   return `<g transform="rotate(${40*(i-4)})">
    <path d="M0 0L-67.72 -186.06A198 198 0 0 1 67.72 -186.06Z" fill="url(#op-${hot?'jackpot':i%2?'carbon':'steel'})" stroke="#100e0d" stroke-width="3"/>
    <g transform="translate(0 -129) rotate(${(4-i)*40})"><text class="op-number" y="14" fill="${hot?'#291100':'#fff4e6'}" font-size="42" font-weight="900" text-anchor="middle">${value}×</text></g>
    <circle cy="-180" r="3" fill="${hot?'#fff9ce':'#ff9342'}"/>
   </g>`;
  }).join('');
  const inserts=Array.from({length:8},(_,i)=>`<path d="M-8 -74H8L6 -55H-6Z" transform="rotate(${45*i})" fill="#fff0d4"/>`).join('');
  return `<div class="op-scene" aria-hidden="true">
   <div class="op-panel"></div>
   <div class="op-wheel">
    <svg viewBox="-245 -250 490 490" width="100%" height="100%">
     <defs>
      <linearGradient id="op-rim" x2=".8" y2="1">
       <stop stop-color="#ff7433"/><stop offset=".16" stop-color="#ffe0a3"/><stop offset=".36" stop-color="#a33b09"/><stop offset=".57" stop-color="#49200a"/><stop offset=".77" stop-color="#ff8b30"/><stop offset=".95" stop-color="#ffddae"/><stop offset="1" stop-color="#7b2600"/>
      </linearGradient>
      <linearGradient id="op-carbon" x2="0" y2="1"><stop stop-color="#323233"/><stop offset="1" stop-color="#070708"/></linearGradient>
      <linearGradient id="op-steel" x2="0" y2="1"><stop stop-color="#4d4947"/><stop offset="1" stop-color="#0b0909"/></linearGradient>
      <linearGradient id="op-jackpot" x2=".18" y2="1"><stop stop-color="#ffb94c"/><stop offset=".5" stop-color="#ff7216"/><stop offset="1" stop-color="#bc3102"/></linearGradient>
     </defs>
     <circle r="230" cy="6" fill="#2e170e"/>
     <circle r="230" fill="#161310" stroke="url(#op-rim)" stroke-width="7"/>
     <circle r="217" fill="none" stroke="#ffcd96" stroke-width="6" stroke-linecap="round" pathLength="360" stroke-dasharray=".4 9.6"/>
     <circle r="203" stroke="url(#op-rim)" stroke-width="7"/>
     <g class="op-dial">${sectors}</g>
     <circle r="56" fill="#141213" stroke="url(#op-rim)" stroke-width="6"/>
     <path fill="#ff7122" d="M3 -3V-34A34 34 0 0 1 34 -3Z"/>
     <path fill="#fff6ec" d="M-3 -3H-34A34 34 0 0 1 -3 -34ZM3 3H34A34 34 0 0 1 3 34ZM-3 3V34A34 34 0 0 1 -34 3Z"/>
     <path d="M-30 -236 Q-34 -245 -24 -245H24Q34 -245 30 -236L0 -187Z" fill="url(#op-jackpot)" stroke="#ffebbf" stroke-width="3"/>
    </svg>
   </div>
   <img class="op-portrait" alt="" fetchpriority="high" src="/assets/banners/operator-ember.webp">
   <div class="op-token">
    <svg viewBox="-80 -80 160 169" width="100%" height="100%">
     <defs><linearGradient id="op-chip" x2=".25" y2="1"><stop stop-color="#ffd181"/><stop offset=".52" stop-color="#ff9136"/><stop offset="1" stop-color="#ff6517"/></linearGradient></defs>
     <circle r="76" cy="9" fill="#ac3707"/>
     <circle r="75" cy="6" fill="#d84e08" stroke="#802201" stroke-width="2"/>
     <circle r="75" fill="#ff670a" stroke="#ffce8e" stroke-width="3"/>${inserts}
     <circle r="56" fill="url(#op-chip)" stroke="#bf3a00" stroke-width="2"/>
     <circle r="52" fill="none" stroke="#ffd693" stroke-width="2"/>
     <text y="17" text-anchor="middle" fill="#1d110b" font-size="50" font-weight="900" letter-spacing="-2">$10</text>
    </svg>
   </div>
   <div class="op-badge">+20%</div>
  </div>`;
 }


 function mountSlider(root,records,{start=0,auto=true}={}){
  const slides=records.map(record=>({...defaults,...record}));
  if(!slides.length)return null;
  root.classList.add('sc-slider');
  root.setAttribute('role','region');
  root.setAttribute('aria-label','SpinCounter promotions');
  root.setAttribute('aria-roledescription','carousel');
  root.replaceChildren();
  const stage=document.createElement('div');stage.className='sc-stage';root.append(stage);
  const panes=slides.map((item,i)=>{
   const pane=document.createElement('div');
   pane.className=item.operator?'sc-slide sc-operator':'sc-slide';
   pane.setAttribute('role','group');
   pane.setAttribute('aria-roledescription','slide');
   pane.setAttribute('aria-label',(i+1)+' of '+slides.length+' · '+item.name);
   pane.style.setProperty('--tone',item.color);
   pane.style.setProperty('--side',item.half==='bottom'?'100%':'0%');
   pane.style.setProperty('--size',item.half==='full'?'100%':'200.5%');
   pane.innerHTML='<div class="sc-image"></div><div class="sc-copy"><div class="sc-tag"></div><div class="sc-lead"></div><div class="sc-title"><strong></strong><span></span></div><div class="sc-bottom"><button type="button" class="sc-cta"></button><button type="button" class="sc-terms"></button></div></div>';
   const get=sel=>pane.querySelector(sel);
   if(item.operator)get('.sc-image').outerHTML=operatorArt();
   get('.sc-tag').textContent=item.tag;
   get('.sc-lead').textContent=item.lead;
   get('strong').textContent=item.emphasis;
   // "deposit bonus" sets on two lines on wide screens
   item.headline.split(' ').forEach((word,j)=>{if(j)get('.sc-title span').append(' ',document.createElement('br'));get('.sc-title span').append(word);});
   get('.sc-cta').append(item.action+' ');get('.sc-cta').insertAdjacentHTML('beforeend',svg('M9 6l6 6-6 6',2.2));
   get('.sc-terms').textContent=item.terms;
   get('.sc-terms').onclick=()=>showDetails(item);
   get('.sc-cta').onclick=()=>item.href?location.assign(item.href):showDetails(item);
   // The visible banner loops automatically: banner-<offer name> (CLIPS.md)
   if(!item.operator)window.spinClips?.attach(get('.sc-image'),'banner-'+item.name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),pane);
   stage.append(pane);
   return pane;
  });
  // the pictures are large: a slide's picture loads when it or its neighbour is shown
  const loaded=new Set();
  function loadArt(i){
   i=(i+panes.length)%panes.length;if(loaded.has(i))return;loaded.add(i);
   if(!slides[i].art)return;
   panes[i].style.setProperty('--art','url("'+new URL(slides[i].art,document.baseURI).href+'")');
  }
  let current=0,timer,hovered=false,manual=false;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  let paused=!auto||reduce.matches||panes.length===1;
  const ui=document.createElement('div');
  ui.className='sc-ui';
  const control=(label,markup,fn,cls='')=>{
   const btn=document.createElement('button');
   btn.type='button';btn.setAttribute('aria-label',label);btn.className=cls;
   btn.innerHTML=markup;btn.onclick=fn;ui.append(btn);return btn;
  };
  control('Previous banner',svg('M15 4l-8 8 8 8'),()=>show(current-1,true));
  const dots=slides.map((item,i)=>control('Show '+item.name,'',()=>show(i,true),'sc-dot'));
  control('Next banner',svg('M9 4l8 8-8 8'),()=>show(current+1,true));
  const toggle=control('Start slideshow','',()=>{paused=!paused;manual=!paused;schedule();});
  if(panes.length>1)root.append(ui);
  const dialog=document.createElement('dialog');
  dialog.innerHTML='<strong></strong><p></p><button type="button">Close</button>';
  root.append(dialog);
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
  function showDetails(item){
   dialog.querySelector('strong').textContent=item.emphasis+' '+item.headline;
   dialog.querySelector('p').textContent=item.details;
   dialog.showModal();schedule();
  }
  function schedule(){
   clearTimeout(timer);
   toggle.setAttribute('aria-label',paused?'Start slideshow':'Pause slideshow');
   toggle.innerHTML=paused?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4L19 12L7 20Z" fill="currentColor"/></svg>':svg('M8 4V20M16 4V20');
   stage.setAttribute('aria-live',paused?'polite':'off');
   if(!paused&&!document.hidden&&!dialog.open&&(!hovered||manual))timer=setTimeout(()=>show(current+1),slides[current].duration||7000);
  }
  function show(i,fromUser=false){
   if(fromUser){paused=true;manual=false;}
   current=(i+panes.length)%panes.length;
   loadArt(current);loadArt(current+1);loadArt(current-1);
   panes.forEach((pane,j)=>{
    pane.classList.toggle('active',j===current);
    pane.inert=j!==current;
    pane.setAttribute('aria-hidden',String(j!==current));
    dots[j].setAttribute('aria-current',String(j===current));
    if(j!==current&&!slides[j].operator)window.spinClips?.stop(pane.querySelector('.sc-image'));
   });
   window.spinClips?.recheck(panes[current]);
   schedule();
  }
  dialog.onclose=schedule;
  root.onmouseenter=()=>{hovered=true;manual=false;schedule();};
  root.onmouseleave=()=>{hovered=false;schedule();};
  root.onfocusin=e=>{if(e.target!==toggle){paused=true;schedule();}};
  root.onkeydown=e=>{
   if(dialog.open||!['ArrowLeft','ArrowRight'].includes(e.key))return;
   e.preventDefault();show(current+(e.key==='ArrowLeft'?-1:1),true);dots[current].focus();
  };
  let down;
  root.onpointerdown=e=>{down=[e.clientX,e.clientY];clearTimeout(timer);};
  root.onpointercancel=()=>{down=null;schedule();};
  root.onpointerup=e=>{
   if(!down)return;
   const dx=e.clientX-down[0],dy=e.clientY-down[1];
   down=null;
   if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)*1.4)show(current+(dx<0?1:-1),true);
   else schedule();
  };
  document.addEventListener('visibilitychange',schedule);
  reduce.addEventListener('change',()=>{if(reduce.matches){paused=true;schedule();}});
  show(start);
  return {show,get index(){return current;},details:()=>showDetails(slides[current])};
 }

 const root=document.getElementById('banner');
 // The sidebar's Promotions entry opens the offer on screen (app.js calls this).
 if(root)window.spinPromo=mountSlider(root,offers,{auto:false});
})();
