// SD (SpinDollar), SpinCounter's virtual money, is shown as the number and an orange $ coin after it (100 ●).
// Pages write amounts as plain text ("$10"); this turns every "$" in front of a number into
// the coin icon, in what the page has now and in whatever it adds later. Real US dollars
// are written as "USD" so they never get the icon. Load it before the page's own scripts.
(()=>{
 "use strict";
 const RX=/\$(?=\d)/;
 // coins("Win $5") → the text with each amount followed by the coin icon
 window.coins=text=>{
  const frag=document.createDocumentFragment(),parts=String(text).split(/\$(?=\d)/);
  parts.forEach((part,i)=>{
   if(i===0){if(part)frag.append(part);return;}
   const m=part.match(/^\d+(?:,\d{3})*(?:\.\d+)?/),num=document.createElement("span");num.className="amt";
   const ic=document.createElement("i");ic.className="coin-ic";ic.textContent="$";ic.title="SD (SpinDollar)";
   num.append(m[0],ic);frag.append(num,part.slice(m[0].length));
  });
  return frag;
 };
 const SKIP=new Set(["SCRIPT","STYLE","TEXTAREA","OPTION","TITLE","NOSCRIPT"]);
 const skip=t=>{const p=t.parentElement;return !p||SKIP.has(p.tagName)||p.isContentEditable||Boolean(p.closest("svg,.amt"));};
 function fix(t){if(t.nodeType===3&&RX.test(t.data)&&!skip(t))t.replaceWith(window.coins(t.data));}
 function iconify(root){
  if(root.nodeType===3){fix(root);return;}
  if(root.nodeType!==1&&root.nodeType!==11)return;
  const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),found=[];
  while(w.nextNode())if(RX.test(w.currentNode.data))found.push(w.currentNode);
  found.forEach(fix);
 }
 window.iconify=iconify;
 function start(){
  iconify(document.body);
  new MutationObserver(list=>{for(const m of list){
   if(m.type==="characterData")fix(m.target);
   else m.addedNodes.forEach(iconify);
  }}).observe(document.body,{childList:true,characterData:true,subtree:true});
 }
 if(document.body)start();else document.addEventListener("DOMContentLoaded",start);
})();
