"use strict";
// The promotions banner at the top of the lobby (Casino Chips handoff).
// For a new picture use a wide 2:1 file, set half to "full" and give a local path.
// The first of `matches` is also written in index.html, with its wheel and picture, so it shows before this script runs: change both.
(()=>{
 const matches=[
  {name:'SpinCounter', title:'SpinCounter', operator:true, color:'#ff681d', mode:0,
   tag:'SpinCounter', lead:'Four players, one winner', emphasis:'Spin', headline:'counter', action:'Play now', terms:'How it works',
   details:'Four players on a CS2 server: two 1v1 semifinals and a final. The wheel sets the prize, and the chance of every prize is listed next to it. The winner of the final takes it. The entry is shown before you join.'},
  {name:'Teams', art:'/assets/promo/cup.avif', small:'/assets/promo/cup-800.avif', half:'full', color:'#ffbf48', mode:2,
   tag:'5v5', lead:'Bring your squad and play', emphasis:'5v5', headline:'team matches', action:'Play 5v5', terms:'How it works',
   details:'Two teams of five on a CS2 server. The player who opens the match picks the map and the entry. The winning team shares the prize equally. The entry, the prize and the commission are shown before you join.'},
 ];
 const svg=(path,width)=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'" stroke="currentColor" stroke-width="'+(width||2.6)+'" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

 function mountSlider(root,records,{start=0,auto=true}={}){
  const slides=[...records];
  if(!slides.length)return;
  root.classList.add('sc-slider');
  root.setAttribute('role','region');
  root.setAttribute('aria-label','SpinCounter promotions');
  root.setAttribute('aria-roledescription','carousel');
  const ready=root.querySelector('.sc-slide'),stage=root.querySelector('.sc-stage')||document.createElement('div');stage.className='sc-stage';root.replaceChildren(stage);
  const makePane=(item,i)=>{
   const kept=i===0&&ready,pane=kept||document.createElement('div');
   pane.className='sc-slide'+(item.operator?' sc-operator':'')+(kept?' active':''); // still shown, so it does not fade in again
   pane.setAttribute('role','group');
   pane.setAttribute('aria-roledescription','slide');
   pane.setAttribute('aria-label',item.name);
   pane.style.setProperty('--tone',item.color);
   pane.style.setProperty('--side',item.half==='bottom'?'100%':'0%');
   pane.style.setProperty('--size',item.half==='full'?'100%':'200.5%');
   if(!kept)pane.innerHTML='<div class="sc-image"></div><div class="sc-copy"><div class="sc-tag"></div><div class="sc-lead"></div><div class="sc-title"><strong></strong><span></span></div><div class="sc-bottom"><button type="button" class="sc-cta"></button><button type="button" class="sc-terms"></button></div></div>';
   const get=sel=>pane.querySelector(sel);
   get('.sc-tag').textContent=item.tag;
   get('.sc-lead').textContent=item.lead;
   get('strong').textContent=item.emphasis;
   // "deposit bonus" sets on two lines on wide screens
   get('.sc-title span').replaceChildren();
   item.headline.split(' ').forEach((word,j)=>{if(j)get('.sc-title span').append(' ',document.createElement('br'));get('.sc-title span').append(word);});
   get('.sc-cta').textContent=item.action+' ';get('.sc-cta').insertAdjacentHTML('beforeend',svg('M9 6l6 6-6 6',2.2));
   get('.sc-terms').textContent=item.terms;
   get('.sc-terms').onclick=()=>showDetails(item);
   get('.sc-cta').onclick=()=>item.mode!==undefined?document.querySelector('#menu [data-side-mode="'+item.mode+'"]').click():showDetails(item);
   // The visible banner loops automatically: banner-<offer name> (CLIPS.md)
   if(!item.operator)window.spinClips?.attach(get('.sc-image'),'banner-'+item.name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),pane);
   stage.append(pane);
   return pane;
  };
  const panes=slides.map(makePane);
  // the pictures are large: a slide's picture loads when it or its neighbour is shown
  const loaded=new Set();
  function loadArt(i){
   i=(i+panes.length)%panes.length;if(loaded.has(i))return;loaded.add(i);
   const art=slides[i].small&&innerWidth<=640?slides[i].small:slides[i].art;if(!art)return;
   panes[i].style.setProperty('--art','url("'+new URL(art,document.baseURI).href+'")');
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
  const dot=(item,i)=>control('Show '+(item.tag||item.name),'',()=>show(i,true),'sc-dot');
  const dots=slides.map(dot);
  const next=control('Next banner',svg('M9 4l8 8-8 8'),()=>show(current+1,true));
  const toggle=control('Start slideshow','',()=>{paused=!paused;manual=!paused;schedule();});
  if(panes.length>1)root.append(ui);
  const dialog=document.createElement('dialog');
  dialog.innerHTML='<strong></strong><p></p><button type="button">Close</button>';
  root.append(dialog);
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
  function showDetails(item){
   dialog.querySelector('strong').textContent=item.title||item.emphasis+' '+item.headline;
   dialog.querySelector('p').replaceChildren(window.coins(item.details));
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
   loadArt(current);loadArt(current+1);if(fromUser)loadArt(current-1);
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
 }

 const root=document.getElementById('banner');
 if(root)mountSlider(root,matches,{auto:false});
})();
