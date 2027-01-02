"use strict";
// The promotions banner at the top of the lobby (Casino Chips handoff).
// A new picture is a wide 2:1 file with a local path; phone says which part of its width stays in view there.
// The first of `matches` is also written in index.html, with its wheel and picture, so it shows before this script runs: change both.
(()=>{
 // The top-up wheel and, while this player can still get it, the first top-up bonus join the slider. The numbers on them are the live ones.
 function offers(p){
  if(!p.realMoney)return [];
  const f=p.firstDeposit,w=p.depositWheel,list=[];
  if(w?.on)list.push({name:'Deposit bonus', tag:'Deposit bonus', art:'/assets/promo/topup-mask.avif', small:'/assets/promo/topup-mask-800.avif', phone:'0%', color:'#ff7a1c', lead:'Top up, play it once, spin',
   emphasis:Math.max(...w.prizes.map(x=>x.percent))+'%', headline:'top prize', action:'Deposit bonus', terms:'Terms apply', title:'Deposit bonus', href:'#/promotions/wheel',
   details:window.promoTerms(p,n=>'$'+Number(n).toLocaleString('en-US')).wheel.slice(0,-1).join(' ')});
  if(!f?.on||!f.available)return list;
  const bonus={emphasis:'+'+f.percent+'%', action:'First top-up bonus', terms:'Terms apply', title:'First top-up bonus', href:'#/promotions/welcome',
   details:window.promoTerms(p,n=>'$'+Number(n).toLocaleString('en-US')).bonus.join(' ')};
  return [...list,{...bonus, name:'Top-up bonus', tag:'Top-up bonus', art:'/assets/promo/topup-mask.avif', small:'/assets/promo/topup-mask-800.avif', phone:'0%', color:'#ff7a1c', lead:'On your first top-up', headline:'top-up bonus'},
   {...bonus, name:'First top-up', tag:'First top-up', art:'/assets/promo/topup-docks.avif', small:'/assets/promo/topup-docks-800.avif', color:'#ff8a26', lead:'Bonus of up to '+Number(f.cap).toLocaleString('en-US')+' SD', headline:'first top-up'}];
 }
 const matches=[
  {name:'SpinCounter', operator:true, color:'#ff681d', mode:0,
   tag:'SpinCounter', lead:'Four players, one winner', emphasis:'Spin', headline:'counter', action:'Play SpinCounter'},
  {name:'Teams', art:'/assets/promo/cup.avif', small:'/assets/promo/cup-800.avif', color:'#ffbf48', mode:2,
   tag:'5v5', lead:'Bring your squad and play', emphasis:'5v5', headline:'team matches', action:'Play 5v5'},
 ];
 const svg=(path,width)=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'" stroke="currentColor" stroke-width="'+(width||2.6)+'" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

 function mountSlider(root,records,{start=0,auto=true}={}){
  const slides=[...records];let swiped=false;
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
   if(item.phone)pane.style.setProperty('--phone',item.phone);
   if(!kept)pane.innerHTML='<div class="sc-image"></div><button type="button" class="sc-hit"></button><div class="sc-copy"><div class="sc-tag"></div><div class="sc-lead"></div><div class="sc-title"><strong></strong><span></span></div></div>';
   const get=sel=>pane.querySelector(sel);
   get('.sc-tag').textContent=item.tag;
   get('.sc-lead').textContent=item.lead;
   get('strong').textContent=item.emphasis;
   // "deposit bonus" sets on two lines on wide screens
   get('.sc-title span').replaceChildren();
   item.headline.split(' ').forEach((word,j)=>{if(j)get('.sc-title span').append(' ',document.createElement('br'));get('.sc-title span').append(word);});
   get('.sc-hit').setAttribute('aria-label',item.action);
   // a swipe that ends on the slide is not a click on it
   get('.sc-hit').onclick=()=>{if(swiped)return;if(item.href)location.assign(item.href);else document.querySelector('#menu [data-side-mode="'+item.mode+'"]').click();};
   if(item.terms){const terms=document.createElement('button');terms.type='button';terms.className='sc-terms';terms.textContent=item.terms;terms.onclick=()=>showDetails(item);get('.sc-copy').append(terms);}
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
   dialog.querySelector('strong').textContent=item.title;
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
  // The slides pass sideways, the way the player went; the picture comes from a little further, so it settles last.
  const moves=[];
  function slide(from,to,way){
   moves.splice(0).forEach(m=>m.finish());
   if(from===to||reduce.matches)return;
   const go=(node,a,b,duration=520)=>{const m=node.animate([{transform:'translateX('+a+'%)'},{transform:'translateX('+b+'%)'}],{duration,easing:'cubic-bezier(.22,.8,.24,1)'});moves.push(m);return m;};
   from.classList.add('leaving');
   go(from,0,-100*way).onfinish=()=>from.classList.remove('leaving');
   go(to,100*way,0);go(to.querySelector('.sc-image,.op-scene'),22*way,0,760);
  }
  function show(i,fromUser=false){
   if(fromUser){paused=true;manual=false;}
   const before=current;
   current=(i+panes.length)%panes.length;
   slide(panes[before],panes[current],i<before?-1:1);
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
  root.onpointerdown=e=>{swiped=false;down=[e.clientX,e.clientY];clearTimeout(timer);};
  root.onpointercancel=()=>{down=null;schedule();};
  root.onpointerup=e=>{
   if(!down)return;
   const dx=e.clientX-down[0],dy=e.clientY-down[1];
   down=null;
   if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)*1.4){swiped=true;show(current+(dx<0?1:-1),true);}
   else schedule();
  };
  document.addEventListener('visibilitychange',schedule);
  reduce.addEventListener('change',()=>{if(reduce.matches){paused=true;schedule();}});
  show(start);
  // more slides after the last one; the one on screen stays
  return more=>{
   for(const item of more){const i=slides.push(item)-1;panes.push(makePane(item,i));dots.push(dot(item,i));next.before(dots[i]);}
   show(current);
  };
 }

 const root=document.getElementById('banner');
 if(root){
  const add=mountSlider(root,matches,{auto:false});
  // daily-bonus.js, loaded after this file, shares its copy of /api/promo
  document.addEventListener('DOMContentLoaded',async()=>{const p=await window.spinPromoData?.(30e3);if(p)add(offers(p));});
 }

})();
