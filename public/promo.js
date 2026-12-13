"use strict";
// The deposit-bonus banner. Edit the offer and the shared copy below; a blank href opens the details dialog.
// More banners can be added to the list; the arrows and dots appear once there are two.
(() => {
const offers=[
 {name:'Royale',style:'royale',art:'/assets/maps/dust2.jpg',color:'#ff771e',code:'',
  cast:[['darryl_skullhead',82,205,-11],['safecracker',37,215,-13],['darryl_royale',60,251,-8]]}
]
const defaults={
 tag:'Welcome offer',lead:'Make your first deposit and receive a',
 emphasis:'20%',headline:'deposit bonus',action:'View offer',terms:'Terms apply',
 details:'The first-deposit bonus is 20% of the deposit amount. This is a design preview. Eligibility, limits and full terms have not been provided. Deposits are disabled.',href:''
}


function mountSlider(root, records, {start=0,auto=true,staticImage=false}={}){
 const slides=records.map(record=>({...defaults,...record}))
 if (!slides.length) return
 root.classList.add('sc-slider')
 root.setAttribute('role','region')
 root.setAttribute('aria-label','SpinCounter promotions')
 root.setAttribute('aria-roledescription','carousel')
 const icon=path=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'" stroke="currentColor" stroke-width="2.6" fill="none"/></svg>'
 root.innerHTML='<div class="sc-stage"></div>'
 const stage=root.firstChild
 const panes=slides.map((item,i)=>{
   const pane=document.createElement('div')
   pane.className='sc-slide '+item.style
   pane.setAttribute('role','group')
   pane.setAttribute('aria-label',(i+1)+' of '+slides.length+' · '+item.name)
   pane.style.setProperty('--art','url("'+new URL(item.art,document.baseURI).href+'")')
   pane.style.setProperty('--tone',item.color)
   
   
   pane.innerHTML='<div class="sc-image" aria-hidden="true"><div class="scene"></div><div class="stripe"></div><div class="code"></div><div class="cast"></div><div class="signal"></div></div><div class="sc-copy"><div class="sc-tag"></div><div class="sc-lead"></div><div class="sc-title"><strong></strong> </div><div class="sc-bottom"><button class="sc-cta"></button><button class="sc-terms"></button></div></div>'
   const get=sel=>pane.querySelector(sel)
   get('.code').textContent=item.code
   for(const [name,x,scale,y,offset=0] of item.cast){
     const img=document.createElement('img')
     img.src='/assets/agents/'+name+'.png'
     img.alt=''
     img.draggable=false
     img.style.cssText='--x:'+x+'%;--height:'+scale+'%;--y:'+y+'%;--adjust:'+offset+'%'
     get('.cast').append(img)
   }
   get('.sc-tag').textContent=item.tag
   get('.sc-lead').textContent=item.lead
   get('strong').textContent=item.emphasis
   get('.sc-title').append(item.headline)
   get('.sc-cta').textContent=item.action+'  ↗'
   get('.sc-terms').textContent=item.terms
   get('.sc-terms').onclick=()=>showDetails(item)
   get('.sc-cta').onclick=()=>item.href?location.assign(item.href):showDetails(item)
   stage.append(pane)
   return pane
 })
 let current=0, timer, hovered=false,manual=false
 const reduce=matchMedia('(prefers-reduced-motion: reduce)')
 let paused=!auto||reduce.matches||staticImage||panes.length===1
 const ui=document.createElement('div')
 ui.className='sc-ui'
 const control=(label,markup,fn,cls='')=>{
   const btn=document.createElement('button')
   btn.type='button';btn.setAttribute('aria-label',label);btn.className=cls
   btn.innerHTML=markup;btn.onclick=fn;ui.append(btn);return btn
 }
 control('Previous banner',icon('M15 4l-8 8 8 8'),()=>show(current-1,true))
 const dots=slides.map((item,i)=>control('Show '+item.name,'',()=>show(i,true),'sc-dot'))
 control('Next banner',icon('M9 4l8 8-8 8'),()=>show(current+1,true))
 const toggle=control('Pause','',()=>{paused=!paused;manual=!paused;schedule()})
 if(!staticImage&&panes.length>1)root.append(ui)
 const dialog=document.createElement('dialog')
 dialog.innerHTML='<strong></strong><p></p><button>Close</button>'
 root.append(dialog)
 dialog.querySelector('button').onclick=()=>dialog.close()
 function showDetails(item){
   dialog.querySelector('strong').textContent=item.emphasis+' '+item.headline
   dialog.querySelector('p').textContent=item.details
   dialog.showModal();schedule()
 }
 function schedule(){
   clearTimeout(timer)
   toggle.setAttribute('aria-label',paused?'Start slideshow':'Pause slideshow')
   toggle.innerHTML=icon(paused?'M7 4L19 12L7 20Z':'M8 4V20M16 4V20')
   stage.setAttribute('aria-live',paused?'polite':'off')
   if(!paused&&!document.hidden&&!dialog.open&&(!hovered||manual))timer=setTimeout(()=>show(current+1),7000)
 }
 function show(i,fromUser=false){
   if(fromUser){paused=true;manual=false}
   current=(i+panes.length)%panes.length
   panes.forEach((pane,j)=>{
     pane.classList.toggle('active',j===current)
     pane.inert=j!==current
     pane.setAttribute('aria-hidden',String(j!==current))
     dots[j].setAttribute('aria-current',String(j===current))
   })
   schedule()
 }
 if(!staticImage){
   dialog.onclose=schedule
   root.onmouseenter=()=>{hovered=true;manual=false;schedule()}
   root.onmouseleave=()=>{hovered=false;schedule()}
   root.onfocusin=e=>{if(e.target!==toggle){paused=true;schedule()}}
   root.onkeydown=e=>{
     if(dialog.open||!['ArrowLeft','ArrowRight'].includes(e.key))return
     e.preventDefault();show(current+(e.key==='ArrowLeft'?-1:1),true);dots[current].focus()
   }
   let down
   root.onpointerdown=e=>{down=[e.clientX,e.clientY];clearTimeout(timer)}
   root.onpointercancel=()=>{down=null;schedule()}
   root.onpointerup=e=>{
     if(!down)return
     const dx=e.clientX-down[0],dy=e.clientY-down[1]
     down=null
     if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)*1.4)show(current+(dx<0?1:-1),true)
     else schedule()
   }
   document.addEventListener('visibilitychange',schedule)
   reduce.addEventListener('change',()=>{if(reduce.matches){paused=true;schedule()}})
 }
 show(start)
 return {show,get index(){return current}}
}



const box=document.getElementById("promo");
if(box)mountSlider(box,offers);
})();
