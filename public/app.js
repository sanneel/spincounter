"use strict";
(() => {
  const by = id => document.getElementById(id);
  const loginState = new URLSearchParams(location.search).get("login");
  // Entry presets in the Create table pop-up; the pencil next to them takes any whole amount the server allows.
  const STAKES = [10,15,20,50,100];
  // The three modes: SpinCounter (a 1v1 bracket on its own map), 1v1 (always aim_map) and 5v5 (the creator picks the map).
  const MODES = [["spin","1v1","SpinCounter"],["classic","1v1","1v1"],["classic","5v5","5v5"]];
  // Open matches: every mode first, then one filter per mode.
  const LOBBY_TABS = [["all","All"],["spin","SpinCounter"],["1v1","1v1"],["5v5","5v5"]];
  const MODE_TAB = ["spin","1v1","5v5"];
  const inTab = (t,tab) => tab==="all"||(tab==="spin"?t.kind==="spin":t.kind==="classic"&&t.format===tab);
  // Map photos shipped with the site, by map name. Other maps get a plain plate.
  const PHOTO = {"Dust II":"dust2","Mirage":"mirage","Inferno":"inferno","Nuke":"nuke","Ancient":"ancient","Anubis":"anubis"};
  const PHASE_TEXT = {open:"Waiting for players",waiting:"In queue, waiting for a server",provisioning:"Preparing the server…",playing:"Match in progress",complete:"Match finished",error:"Match stopped"};
  let state = null, busy = false, pollError = "", refreshing = false, kindFilter = "all";
  let actionError = loginState==="denied" ? "This account does not have access." : loginState==="failed" ? "Sign-in failed. Try again." : "";
  const pick = {kind:"spin", format:"1v1", stake:10, lvMin:"", lvMax:"", region:"", map:"", pay:"each"};
  // Quick FACEIT level limits in the create popup; the two lists below them set any range.
  const LEVEL_PRESETS = [["","Anyone"],["-3","Up to 3"],["-6","Up to 6"],["4-7","4–7"],["8-","8+"]];

  const set = (id,text) => { by(id).textContent = text; };
  const show = (id,visible) => { by(id).hidden = !visible; };
  function el(tag,content,className){
    const n=document.createElement(tag);
    if(className)n.className=className;
    if(content!==undefined&&content!==null)n.textContent=String(content);
    return n;
  }
  // Money is SD (SpinDollar), written "$10"; coin.js shows the "$" as the orange SD coin.
  // With a wallet switched on, 1 SD = 1 USD in USDC/USDT; in test mode SD have no cash value.
  const money = n => "$"+(Math.round(n*100)/100).toLocaleString("en-US");
  const levelText = l => "FACEIT "+(l.min===l.max?l.min:l.min+"–"+l.max);
  const regionName = code => state.regionNames?.[code]||code.toUpperCase();
  // Can this viewer sit at a table with this level limit?
  const levelOk = t => !t.levels||Boolean(state.me?.faceit&&state.me.faceit.level>=t.levels.min&&state.me.faceit.level<=t.levels.max);
  // FACEIT's own level steps: 1 grey, 2–3 green, 4–7 yellow, 8–9 orange, 10 red.
  const lvlStep = level => level>=10?"l10":level>=8?"l8":level>=4?"l4":level>=2?"l2":"l1";
  const lvlTag = level => el("span",level,"lvl "+lvlStep(level));
  const TAG_TEXT = {new:"New account"};
  // A name that opens the player's profile. Bots have no key and stay plain text.
  function nameNode(tag,text,key,className){
    const n=el(tag,key?undefined:text,className);
    if(key){const b=el("button",text,"pname");b.type="button";b.dataset.player=key;n.append(b);}
    return n;
  }
  // Bonus SD also pays for SpinCounter entries.
  // A finished match on screen does not stop the viewer from sitting down again.
  const seated = () => Boolean(state.table&&!["complete","error"].includes(state.table.phase));
  const funds = kind => state.me.balance+(kind==="spin"?Math.floor(state.me.bonus||0):0);
  const modeName = (kind,format) => kind==="spin"?"SpinCounter"+(format==="1v1"?"":" "+state.formats[format].label):state.formats[format]?.label||format;

  // A row of toggle buttons. Buttons are only rebuilt when the options change,
  // so the 2-second refresh does not steal keyboard focus.
  function choices(id,items,current,onPick){
    const box=by(id),key=JSON.stringify(items);
    if(box.dataset.key!==key){
      box.dataset.key=key;
      box.replaceChildren(...items.map(([,label,sub])=>{
        const b=el("button",undefined,"opt");b.type="button";
        b.append(el("span",label,"opt-name"));if(sub)b.append(el("span",sub,"opt-sub"));
        return b;
      }));
    }
    [...box.children].forEach((b,i)=>{
      b.setAttribute("aria-pressed",String(items[i][0]===current));
      b.onclick=()=>{onPick(items[i][0]);render();};
    });
  }
  function avatarNode(name,url){
    const a=el("span",undefined,"avatar");
    if(typeof url==="string"&&/^https:\/\/avatars\.[a-z.]*steamstatic\.com\//.test(url)){
      const img=document.createElement("img");img.alt="";img.src=url;img.referrerPolicy="no-referrer";a.append(img);
    }else a.textContent=name?String(name).trim().charAt(0).toUpperCase():"";
    return a;
  }

  /* ---------- the SpinCounter wheel ---------- */
  const times = n => n+"×";
  // The wheel's faces: one equal slice per multiple, small and big taking turns (3× 10× 4× 50× 5× 100×).
  // The slices are equal to the eye; the real chances are always listed next to it.
  function wheelFaces(segs){
    const list=(segs||[]).map(x=>x.times).sort((a,b)=>a-b),half=Math.ceil(list.length/2),faces=[];
    for(let i=0;i<half;i++){faces.push(list[i]);if(list[half+i]!==undefined)faces.push(list[half+i]);}
    return faces;
  }
  const SVG="http://www.w3.org/2000/svg";
  function svgEl(tag,attrs){const n=document.createElementNS(SVG,tag);for(const [k,v] of Object.entries(attrs||{}))n.setAttribute(k,v);return n;}
  // The wheel of the SpinCounter room: a metal rim, the faces, the mark in the hub and the pin on top.
  // Every multiple has its own colour, from cool (small prizes) to hot (big ones); the biggest is always SpinCounter orange.
  // [light, dark, dark text]
  const SLICE_COLORS=[["#4f8dff","#1d4ed8"],["#2dd4bf","#0f766e"],["#b47cff","#6d28d9"],["#ff5fa8","#be185d"],["#ffd23f","#c98a00",true],["#4ade80","#15803d",true],["#ff5a5a","#b91c1c"],["#38d5f0","#0e7490"],["#c0f055","#4d7c0f",true],["#f08cff","#a21caf"],["#7dd3fc","#0369a1",true]];
  const TOP_COLOR=["#ffa04d","#e2490b"];
  function sliceColors(segs){
    const list=segs.map(x=>x.times).sort((a,b)=>a-b),out=new Map();
    list.forEach((t,r)=>out.set(t,r===list.length-1?TOP_COLOR:SLICE_COLORS[r%SLICE_COLORS.length]));
    return out;
  }
  // The amount on a slice: "1,250", or "12.5K" from 10,000 up; the unit goes under it.
  const shortAmount = v => v>=10000?(Math.round(v/100)/10).toLocaleString("en-US")+"K":(Math.round(v*100)/100).toLocaleString("en-US");
  // The wheel of the SpinCounter room: a metal rim, a coloured slice for every prize with its amount, the mark in the hub and the pin on top.
  // `p` prefixes the gradient ids, so the banner's copy and the room's never share one.
  function drawWheel(svg,faces,colors,stake,p="wheel"){
    const n=faces.length,R=108,g=svgEl("g",{class:"wheel-rot"}),few=n<=8;
    const defs=svgEl("defs");
    const grad=(id,attrs,stops,tag="linearGradient")=>{const l=svgEl(tag,{id,...attrs});for(const [o,c,a] of stops)l.append(svgEl("stop",{offset:o,"stop-color":c,...(a!==undefined?{"stop-opacity":a}:{})}));defs.append(l);};
    grad(p+"Rim",{x2:".35",y2:"1"},[[0,"#e0ddd7"],[.18,"#80786e"],[.43,"#373633"],[.71,"#141313"],[1,"#71685f"]]);
    grad(p+"Gloss",{x1:"0",y1:"0",x2:"0",y2:"1"},[[0,"#fff",.2],[.45,"#fff",0],[1,"#000",.18]]);
    const ids=new Map();
    for(const [t,c] of colors){const id=p+"C"+t;ids.set(t,id);grad(id,{cx:0,cy:0,r:R,gradientUnits:"userSpaceOnUse"},[[0,c[1]],[.42,c[1]],[1,c[0]]],"radialGradient");}
    const big=few?(n<=4?27:24):14,small=few?9:7,ry=few?-74:-80;
    faces.forEach((t,i)=>{
      const a0=(i/n)*2*Math.PI-Math.PI/2,a1=((i+1)/n)*2*Math.PI-Math.PI/2,mid=(i+0.5)/n*360,c=colors.get(t);
      const face=svgEl("g",{class:"face"+(c[2]?" dark":"")});face.dataset.i=i;
      face.append(svgEl("path",{d:"M0 0L"+(R*Math.cos(a0)).toFixed(2)+" "+(R*Math.sin(a0)).toFixed(2)+"A"+R+" "+R+" 0 0 1 "+(R*Math.cos(a1)).toFixed(2)+" "+(R*Math.sin(a1)).toFixed(2)+"Z",class:"wslice",fill:"url(#"+ids.get(t)+")"}));
      const at="rotate("+mid.toFixed(2)+")";
      const label=shortAmount(stake*t),size=label.length>=5?Math.round(big*0.8):big;
      const amount=svgEl("text",{x:0,y:ry,transform:at,class:"wlab","font-size":size});amount.textContent=label;
      // the SD coin under the amount
      const cy=ry+size*0.72+2-small*0.35,u=svgEl("g",{transform:at,class:"wunit"});
      u.append(svgEl("circle",{cx:0,cy,r:small*0.85,fill:"#ff7029",stroke:"#a63a06","stroke-width":.6}));
      const d=svgEl("text",{x:0,y:cy+.3,"font-size":small,fill:"#fff","text-anchor":"middle","font-weight":900});d.textContent="$";u.append(d);
      for(const x of [amount,u]){x.dataset.mid=mid;x.dataset.pivot=ry+8;}
      face.append(amount,u,svgEl("circle",{cy:-101,r:1.3,transform:"rotate("+mid.toFixed(2)+")",class:"wstud"}));
      g.append(face);
    });
    const hub=svgEl("g",{class:"wheel-hub"});
    hub.append(svgEl("circle",{r:30,fill:"#090909",stroke:"url(#"+p+"Rim)","stroke-width":2.5}),svgEl("circle",{r:26,fill:"#191818",stroke:"#3c3834","stroke-width":.6}),
      svgEl("path",{fill:"#ff681e",d:"M1.5 -1.5V-15A15 15 0 0 1 15 -1.5Z"}),svgEl("path",{fill:"#fff3e7",d:"M-1.5 -1.5H-15A15 15 0 0 1 -1.5 -15ZM1.5 1.5H15A15 15 0 0 1 1.5 15ZM-1.5 1.5V15A15 15 0 0 1 -15 1.5Z"}));
    svg.replaceChildren(defs,
      svgEl("circle",{r:124,fill:"#090909",stroke:"#030303","stroke-width":4}),
      svgEl("circle",{r:121,fill:"#181817",stroke:"url(#"+p+"Rim)","stroke-width":3}),
      svgEl("circle",{r:115.5,fill:"none",stroke:"#b4aca2","stroke-width":2.4,pathLength:360,"stroke-dasharray":".5 3.5"}),
      svgEl("circle",{r:110,fill:"#101010",stroke:"#ff7627","stroke-width":1}),
      g,svgEl("circle",{r:R,fill:"url(#"+p+"Gloss)",class:"gloss"}),hub,
      svgEl("path",{class:"pin",d:"M-11 -124Q-12 -128 -8 -128H8Q12 -128 11 -124L0 -100Z"}));
    orientLabels(svg,0);
    return g;
  }
  // Labels that sit on the lower half of the wheel (after it turned by `turn` degrees) are flipped,
  // so they never read upside down; the winning slice, at the top, always reads upright.
  function orientLabels(svg,turn){
    for(const x of svg.querySelectorAll(".wlab,.wunit")){
      const mid=Number(x.dataset.mid),at=((mid+turn)%360+360)%360;
      x.setAttribute("transform","rotate("+mid.toFixed(2)+")"+(at>90&&at<270?" rotate(180 0 "+x.dataset.pivot+")":""));
    }
  }
  // Which face the wheel stops on: one of the faces with the result, the same one on every screen.
  function landing(faces,w){
    const at=faces.map((t,i)=>t===w.result.times?i:-1).filter(i=>i>=0);
    return at[parseInt(w.seedHash.slice(0,8),16)%at.length];
  }
  // "$30–500"
  const moneyRange = (a,b) => money(a)+"–"+money(b).slice(1);
  let wheelFor="",wheelSpun="";
  // The banner's wheel (promo.js leaves an empty svg): the room's wheel with the live prizes for a 10 SD entry.
  let bannerWheelFor="";
  function renderBannerWheel(){
    const segs=state?.wheel?.segments,svgs=[...document.querySelectorAll("svg.op-live-wheel")];
    if(!segs||!svgs.length)return;
    const key=JSON.stringify(segs)+svgs.length;
    if(bannerWheelFor===key)return;bannerWheelFor=key;
    svgs.forEach((svg,i)=>drawWheel(svg,wheelFaces(segs),sliceColors(segs),10,"bannerWheel"+i).classList.add("op-dial"));
  }
  // The wheel, the prize above it and the odds under it. Returns whether the wheel has stopped.
  function renderWheel(t){
    const w=t.wheel,stage=by("stage");
    const faces=wheelFaces(w.segments),list=w.segments.map(x=>x.times),top=Math.max(...list),svg=by("wheelSvg"),colors=sliceColors(w.segments);
    const key=t.id+JSON.stringify(w.segments)+t.stake+Boolean(state.wallet);
    if(wheelFor!==key){wheelFor=key;wheelSpun="";drawWheel(svg,faces,colors,t.stake);}
    const g=svg.querySelector(".wheel-rot");
    by("wheelOdds").replaceChildren(...w.segments.map(x=>{
      const li=el("li");li.style.setProperty("--c",colors.get(x.times)[0]);
      li.title=times(x.times)+" the entry";
      li.append(el("i",undefined,"dot"),el("b",money(t.stake*x.times)),el("small",x.chance+"%"));
      if(w.result&&stage.classList.contains("landed")&&x.times===w.result.times)li.classList.add("hit");
      return li;
    }));
    set("wheelHash",w.seedHash);
    show("wheelSeedRow",Boolean(w.result));if(w.result)set("wheelSeed",w.result.seed);
    if(!w.result){
      stage.classList.remove("landed");
      g.style.transition="none";g.style.transform="";svg.querySelectorAll(".hit").forEach(x=>x.classList.remove("hit"));orientLabels(svg,0);
      set("stPrizeLabel","Match prize");set("stPrize",moneyRange(t.stake*Math.min(...list),t.stake*top));
      return false;
    }
    const i=landing(faces,w),turn=-(i+0.5)*360/faces.length;
    if(wheelSpun!==t.id){
      wheelSpun=t.id;
      // a spin seen late (reload) is shown where it stopped
      const fresh=Date.now()-w.result.at<6000&&!matchMedia("(prefers-reduced-motion: reduce)").matches;
      g.style.transition="none";g.style.transform="rotate(0deg)";g.getBoundingClientRect();
      g.style.transition=fresh?"transform 5.2s cubic-bezier(.12,.72,.08,1)":"none";
      g.style.transform="rotate("+(turn-360*(fresh?6:0))+"deg)";
      stage.classList.toggle("landed",!fresh);
      if(fresh)setTimeout(()=>{if(wheelSpun!==t.id)return;stage.classList.add("landed");orientLabels(svg,turn);g.querySelector('[data-i="'+i+'"]')?.classList.add("hit");render();},5300);
      else{orientLabels(svg,turn);g.querySelector('[data-i="'+i+'"]')?.classList.add("hit");}
    }
    const landed=stage.classList.contains("landed");
    set("stPrizeLabel",landed?"The wheel landed on "+times(w.result.times):"The wheel is spinning");
    set("stPrize",landed?money(t.stake*w.result.times):"Spinning…");
    return landed;
  }
  let oddsKey="";
  function renderOdds(){
    const key=JSON.stringify(state.wheel);if(key===oddsKey)return;oddsKey=key;
    by("wheelLegend").replaceChildren(...state.wheel.segments.map(c=>{
      const li=el("li");li.append(el("b",times(c.times)),el("span",c.chance+"% of spins · "+money(c.times*10)+" on a "+money(10)+" entry"));
      return li;
    }));
  }

  /* ---------- game setup: mode cards, entry chips and the Play button ---------- */
  const isBracket = (kind,format) => (state.kinds[kind].bracket||[]).includes(format);
  const seatCount = (kind,format) => isBracket(kind,format)?4:state.formats[format].size*2;
  const isFive = () => pick.kind==="classic"&&pick.format==="5v5";
  const modeIndex = () => MODES.findIndex(([k,f])=>k===pick.kind&&f===pick.format);
  const modeOn = i => Boolean(MODES[i]&&state.kinds[MODES[i][0]]?.formats.includes(MODES[i][1]));
  const fiveMaps = () => (state.maps?.["5v5"]||[]).map(m=>m.name);
  let mapsKey="";
  function renderPlay(){
    if(!modeOn(modeIndex()))[pick.kind,pick.format]=MODES[MODES.findIndex((m,i)=>modeOn(i))];
    const mi=modeIndex();
    // the mode cards here and the mode links in the menu
    for(const b of document.querySelectorAll("[data-mode],[data-side-mode]")){
      const i=Number(b.dataset.mode??b.dataset.sideMode);
      b.hidden=!modeOn(i);b.setAttribute("aria-pressed",String(i===mi));
    }
    // only 5v5 has a map to choose: the host's map for a new match
    show("mapPick",isFive());
    if(isFive()){
      const names=fiveMaps(),box=by("mapPick");
      if(!names.includes(pick.map))pick.map=names[0]||"";
      if(mapsKey!==names.join("|")){
        mapsKey=names.join("|");box.style.setProperty("--maps",String(Math.max(names.length,1)));
        box.querySelectorAll("button").forEach(b=>b.remove());
        for(const n of names){
          const b=el("button",n);b.type="button";b.dataset.map=n;
          if(PHOTO[n]){
            b.style.setProperty("--photo","url(/assets/maps/"+PHOTO[n]+".jpg)");
            window.spinClips?.attach(b,"map-"+PHOTO[n]);
          }
          box.append(b);
        }
      }
      for(const b of box.querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.map===pick.map));
    }
  }

  function renderQuick(){
    const t=quickTable();
    set("quickNote",t?money(t.stake)+" entry · "+t.taken+"/"+t.total+" players":"Start one, bring a friend");
    by("quickPlay").disabled=busy;
  }

  /* ---------- review: what you put in and what you can win, before you sit down ---------- */
  const reviewBox=by("review");
  let review=null;
  // The prize from the server's own numbers: a SpinCounter colour pays its multiple; 1v1 and 5v5 pay the pot
  // less the house commission (whole SD, rounded down, as tables.mjs does), 5v5 in equal shares.
  const splitPot = (stake,size,rate) => {const pot=stake*size*2,rake=Math.floor(pot*(rate||0)/100);return {pot,rake,prize:pot-rake,each:Math.floor((pot-rake)/size)};};
  function prizeOf(kind,format,stake,rate){
    if(kind==="spin"){const segs=state.wheel.segments;return {label:"Prize (wheel)",text:money(stake*Math.min(...segs.map(x=>x.times)))+" – "+money(stake*Math.max(...segs.map(x=>x.times)))};}
    const size=state.formats[format].size,s=splitPot(stake,size,rate);
    return {label:size>1?"Prize per winner":"Winner takes",amount:s.each,rake:s.rake,rate:rate||0};
  }
  // Create table always opens a new match: the map is the host's pick in 5v5, the format's first map in 1v1.
  const newMap = () => isFive()?pick.map:pick.kind==="classic"?(state.maps?.[pick.format]?.[0]?.name||null):null;
  function renderReview(){
    if(!review||!state)return;
    const me=state.me,listed=review.table&&[...state.tables||[],...state.challenges||[]].find(x=>x.id===review.table.id),t=review.table&&(listed||review.table);
    const kind=t?t.kind:pick.kind,format=t?t.format:pick.format,stake=t?t.stake:pick.stake;
    const map=t?t.map:newMap();
    set("rvTitle",t?.private?"Challenge":t?cardTitle(t)+(t.no?" #"+t.no:""):"Create table");
    const seats=seatCount(kind,format);
    if(t?.private)set("rvSub",t.from.name+" challenges you to a 1v1. It starts when you are both ready.");
    else if(t)set("rvSub",t.taken+" of "+t.total+" seats taken. The match starts when every seat is taken and everyone is ready.");
    else set("rvSub",modeName(kind,format)+": it starts when all "+seats+" players are in and ready.");
    set("rvEntry",money(stake));set("rvLoss",money(stake));
    const prize=prizeOf(kind,format,stake,t?t.commission:state.commission);
    set("rvPrizeLabel",prize.label);set("rvPrize",prize.text??money(prize.amount));
    show("rvFeeRow",kind!=="spin");if(kind!=="spin")set("rvFee",prize.rate+"% of the pot · "+money(prize.rake));
    show("rvMapRow",Boolean(map));set("rvMap",map||"");
    set("rvSeats",t?t.taken+" of "+t.total:isBracket(kind,format)?"4 · 2 semifinals and a final":seats+" · "+state.formats[format].size+" per team");
    // mode, entry, map, level rule and region only matter to a table you open
    show("rvModeField",!t);show("stakeField",!t);show("rvMapField",!t&&isFive()&&fiveMaps().length>1);
    if(!t){
      choices("rvModePick",MODES.map((m,i)=>[i,m[2]]).filter(([i])=>modeOn(i)),modeIndex(),i=>{[pick.kind,pick.format]=MODES[i];});
      renderStakePick();
      if(isFive()){if(!fiveMaps().includes(pick.map))pick.map=fiveMaps()[0]||"";choices("rvMapPick",fiveMaps().map(n=>[n,n]),pick.map,v=>{pick.map=v;});}
    }
    show("levelField",!t&&Boolean(me&&state.faceit));show("regionField",!t&&Boolean(me)&&state.regions.length>1);
    show("rvLevelsRow",Boolean(t?.levels));if(t?.levels)set("rvLevels",levelText(t.levels));
    if(!t&&me){
      renderLevelPick();
      if(pick.region&&!state.regions.includes(pick.region))pick.region="";
      choices("regionPick",[["","Any region"],...state.regions.map(code=>[code,regionName(code)])],pick.region,v=>{pick.region=v;});
    }
    // 5v5 with a party: the leader's whole party sits on one team. The leader picks who pays:
    // each member their own entry, or the leader all of them. When a member cannot pay their own, only the leader can.
    const party=state.party,squad=Boolean(me&&party&&party.members.length>1&&kind==="classic"&&format==="5v5");
    const leading=squad&&party.leader,n=squad?party.members.length:1;
    const eachOk=!leading||party.eachUpTo==null||party.eachUpTo>=stake;
    if(leading&&!eachOk)pick.pay="leader";
    const leaderPays=leading&&pick.pay==="leader";
    show("rvPartyField",squad);show("rvPayPick",leading);
    if(squad){
      set("rvPartyCount",party.members.length+" of "+party.max);
      by("rvParty").replaceChildren(...party.members.map(m=>{const li=el("li",undefined,m.me?"me":undefined);li.append(avatarNode(m.label,m.avatar),el("span",m.label));if(m.leader)li.append(el("small","Leader"));return li;}));
      if(leading){
        choices("rvPayPick",[["each","Each pays",money(stake)+" each"],["leader","I pay for all",money(stake*n)]],pick.pay,v=>{pick.pay=v;});
        by("rvPayPick").children[0].disabled=!eachOk;
      }
      set("rvPartyNote",!leading?"Only "+party.leaderName+" can pick the party's 5v5 table and who pays."
        :leaderPays?"You pay all "+n+" entries from your balance. Refunds and winnings for those seats come back to you."+(eachOk?"":" Not everyone in the party can pay "+money(stake)+" alone. Only you can pay.")
        :"All "+n+" sit on one team. Each pays "+money(stake)+" from their own balance.");
      if(leaderPays)set("rvLoss",money(stake*n));
    }
    show("rvGo",Boolean(me));show("rvLogin",!me);
    if(!me)return;
    const range=t?t.levels:pickedLevels(),outside=Boolean(range&&!levelOk({levels:range}));
    const cost=leaderPays?stake*n:stake;
    const poor=(leaderPays?me.balance:funds(kind))<cost,full=Boolean(t&&t.taken>=t.total),banned=Boolean(me.banned);
    const badStake=!t&&ownStake.bad;
    const notLeader=squad&&!party.leader,need=squad?party.members.length:1;
    const noRoom=Boolean(squad&&t&&t.teams&&!t.teams.some(x=>t.size-x.length>=need));
    review.next=Boolean(review.quick&&(!listed||full));
    if(review.next){by("rvGo").disabled=busy;set("rvGo","This table is taken. Find another");return;}
    by("rvGo").disabled=busy||seated()||Boolean(t?.reserved)||poor||outside||full||banned||badStake||notLeader||noRoom;
    set("rvGo",banned?"Your account is banned":seated()?"Finish your current match first":t?.reserved?"This challenge is for another player":notLeader?"Your party leader picks the table":badStake?"Entry: "+state.stake.min+" to "+state.stake.max.toLocaleString("en-US")+" SD":poor?(leaderPays?"Not enough balance for "+n+" entries":"Not enough balance"):full?"This match is full":noRoom?"No team has "+need+" free seats":outside?(me.faceit?"Your FACEIT level is "+me.faceit.level:"No FACEIT profile found"):squad?(leaderPays?(t?"Join":"Create table")+" · you pay "+money(cost):t?"Join with your party · "+money(stake):"Create table with your party"):(t?(t.private?"Accept · ":"Join · ")+money(stake):"Create table"));
  }
  // Entry: a preset, or (pencil) any whole amount from state.stake.min to .max.
  const ownStake={on:false,bad:false};
  function renderStakePick(){
    const lim=state.stake||{min:1,max:1000};
    choices("stakePick",STAKES.filter(v=>v>=lim.min&&v<=lim.max).map(v=>[v,money(v)]),ownStake.on?null:pick.stake,v=>{pick.stake=v;ownStake.on=false;ownStake.bad=false;});
    by("stakeOwn").setAttribute("aria-pressed",String(ownStake.on));
    show("stakeInputBox",ownStake.on);
    const input=by("stakeInput");input.min=lim.min;input.max=lim.max;
    if(ownStake.on&&document.activeElement!==input&&!ownStake.bad)input.value=pick.stake;
    show("stakeNote",ownStake.on);
    set("stakeNote",(ownStake.bad?"Enter a whole amount from ":"Any whole amount from ")+lim.min+" to "+lim.max.toLocaleString("en-US")+" SD.");
    by("stakeNote").classList.toggle("bad",ownStake.bad);
  }
  by("stakeOwn").addEventListener("click",()=>{
    ownStake.on=!ownStake.on;ownStake.bad=false;
    if(!ownStake.on&&!STAKES.includes(pick.stake))pick.stake=STAKES[0];
    renderReview();if(ownStake.on){const i=by("stakeInput");i.value=pick.stake;i.focus();i.select();}
  });
  by("stakeInput").addEventListener("input",e=>{
    const lim=state.stake||{min:1,max:1000},v=Number(e.target.value);
    ownStake.bad=!(e.target.value!==""&&Number.isInteger(v)&&v>=lim.min&&v<=lim.max);
    if(!ownStake.bad)pick.stake=v;
    renderReview();
  });
  // FACEIT level range for a new match: a quick choice, or any lowest and highest level.
  function renderLevelPick(){
    const preset=(pick.lvMin||"")+"-"+(pick.lvMax||""),cur=LEVEL_PRESETS.find(([v])=>v===preset||(v===""&&preset==="-"))?.[0];
    choices("levelPick",LEVEL_PRESETS,cur===undefined?null:cur,v=>{const [lo,hi]=v.split("-");pick.lvMin=lo||"";pick.lvMax=hi||"";});
    for(const [id,key] of [["lvMin","lvMin"],["lvMax","lvMax"]]){
      const box=by(id);
      if(!box.options.length)box.append(new Option("Any",""),...Array.from({length:10},(_,i)=>new Option("Level "+(i+1),String(i+1))));
      if(box.value!==pick[key])box.value=pick[key];
    }
    const r=pickedLevels(),me=state.me;
    let note="Anyone can join, with or without FACEIT.";
    if(r){
      note="Only FACEIT level "+(r.min===r.max?r.min:r.min+"–"+r.max)+" can join.";
      if(r.min>r.max)note="The lowest level is above the highest.";
      else if(!levelOk({levels:r}))note+=" You are outside this range, so you cannot open it.";
    }
    set("levelNote",note);by("levelNote").classList.toggle("bad",Boolean(r&&(r.min>r.max||!levelOk({levels:r}))));
    if(me&&!me.faceit)set("levelNote",r?"You need a FACEIT profile to open a match with a level limit.":note);
  }
  for(const id of ["lvMin","lvMax"])by(id).addEventListener("change",e=>{pick[id]=e.target.value;renderReview();});
  function openReview(r){
    if(!state)return;
    review=r;set("rvError","");show("rvError",false);
    if(!r.table){ownStake.on=!STAKES.includes(pick.stake);ownStake.bad=false;}
    renderReview();
    if(!reviewBox.open)reviewBox.showModal();
  }
  // Quick Play: the table in the chosen mode that needs the fewest players, the cheaper one first,
  // among those the viewer can pay for and is allowed to join.
  function quickTable(skip){
    const me=state.me,squad=me&&isFive()&&state.party?.leader?state.party.members.length:1;
    return (state.tables||[]).filter(t=>t.kind===pick.kind&&t.format===pick.format&&t.taken<t.total&&!t.mine&&!skip?.has(t.id)
      &&(!me||(funds(t.kind)>=t.stake&&levelOk(t)))&&(squad<2||!t.teams||t.teams.some(x=>t.size-x.length>=squad)))
      .sort((a,b)=>(a.total-a.taken)-(b.total-b.taken)||a.stake-b.stake)[0]||null;
  }
  function openQuick(skip=new Set(),why=""){
    const t=quickTable(skip);
    openReview(t?{table:t,quick:true,skip}:{play:true});
    const note=t?why&&why+" Here is another table.":why?why+" No other table is open, so you can create one.":"";
    if(note){set("rvError",note);show("rvError",true);}
  }
  reviewBox.addEventListener("close",()=>{review=null;});
  reviewBox.addEventListener("click",e=>{if(e.target===reviewBox)reviewBox.close();});
  by("rvGo").addEventListener("click",async()=>{
    if(!review||!state)return;
    const t=review.table,{quick,skip}=review;
    if(review.next){openQuick(skip.add(t.id));return;}
    // who pays for a party at 5v5; the server ignores it anywhere else
    const pay=state.party?.leader&&state.party.members.length>1?pick.pay:undefined;
    if(t)await act("join",{tableId:t.id,pay});
    else{
      const range=pickedLevels();
      await act("tables",{kind:pick.kind,format:pick.format,stake:pick.stake,map:isFive()&&pick.map?pick.map:undefined,minLevel:range?.min,maxLevel:range?.max,region:pick.region||undefined,pay});
    }
    if(state&&seated()){if(reviewBox.open)reviewBox.close();if(routeName()!=="play")location.hash="#/";}
    else if(actionError&&quick&&review){const why=actionError.replace(/\.?$/,".");actionError="";render();openQuick(skip.add(t.id),why);}
    else if(actionError){set("rvError",actionError);show("rvError",true);}
  });

  /* ---------- party: up to 5 friends who sit on one 5v5 team ---------- */
  const partyBox=by("partyBox");
  // partyInvite: an invite link being looked at, {code, data}; data undefined while it loads, null if gone
  let partyInvite=null,partyKey="",pendingParty=null;
  function partyRow(m,canKick){
    const li=el("li",undefined,"pt-row"+(m.me?" me":""));
    const nm=el("strong",m.label);if(m.me)nm.append(el("span","YOU","you"));
    li.append(avatarNode(m.label,m.avatar),nm);
    const tags=el("span",undefined,"pt-tags");
    if(m.level)tags.append(lvlTag(m.level));
    if(m.leader)tags.append(el("small","Leader","pt-lead"));
    if(m.atTable)tags.append(el("small","At a table","pt-busy"));
    li.append(tags);
    if(canKick&&!m.me){
      const x=el("button","Remove","pt-kick");x.type="button";x.disabled=busy;x.setAttribute("aria-label","Remove "+m.label+" from the party");
      x.addEventListener("click",()=>partyAct("party/kick",{member:m.key}));li.append(x);
    }
    return li;
  }
  function renderParty(){
    if(!partyBox.open||!state)return;
    const me=state.me,party=state.party,inv=partyInvite;
    const inviting=Boolean(inv&&(!party||party.code!==inv.code));
    show("ptLogin",!me);show("ptIn",Boolean(me&&party)&&!inviting);show("ptOut",Boolean(me&&!party)&&!inviting);show("ptInvite",inviting);
    set("ptTitle",inviting?"Party invite":"Party");
    if(inviting){
      const d=inv.data;
      show("ptJoinInvite",Boolean(me&&d));
      if(d===undefined){set("ptSub","Loading the party…");by("ptInviteList").replaceChildren();return;}
      if(!d){set("ptSub","This party no longer exists. Ask your friend for a new link.");by("ptInviteList").replaceChildren();return;}
      set("ptSub",d.leaderName+"'s party · "+d.size+" of "+d.max+". In 5v5 the whole party sits on one team; each player pays their own entry.");
      by("ptInviteList").replaceChildren(...d.members.map(m=>partyRow(m,false)));
      const full=d.size>=d.max;
      by("ptJoinInvite").disabled=busy||full||Boolean(party);
      set("ptJoinInvite",full?"This party is full":party?"Leave your party first":"Join party");
      return;
    }
    if(!me){set("ptSub","Sign in with Steam to play 5v5 with friends.");return;}
    if(!party){
      set("ptSub","Up to "+(state.formats["5v5"]?.size||5)+" players. When the leader creates or joins a 5v5 table, the whole party sits on one team and each player pays their own entry.");
      by("ptCreate").disabled=busy;by("ptJoin").disabled=busy;return;
    }
    set("ptSub",party.leader?"You lead. Create or join a 5v5 table and the whole party sits on your team.":party.leaderName+" leads and picks the 5v5 table. You sit on their team and your entry comes from your balance.");
    set("ptCode",party.code);set("ptCount",party.members.length+" of "+party.max);
    // rebuilt only when something changed, so the refresh does not take keyboard focus
    const key=JSON.stringify(party)+busy;
    if(key!==partyKey){partyKey=key;by("ptList").replaceChildren(...party.members.map(m=>partyRow(m,party.leader)));}
    by("ptLeave").disabled=busy;
  }
  async function loadPartyInvite(code){
    let data=null;
    try{const r=await fetch("/api/party/"+encodeURIComponent(code),{credentials:"same-origin",cache:"no-store"});if(r.ok)data=(await r.json()).party;}catch{}
    if(partyInvite?.code===code){partyInvite.data=data;renderParty();}
  }
  function openParty(code){
    if(!state)return;
    partyInvite=code?{code,data:undefined}:null;partyKey="";
    set("ptError","");show("ptError",false);set("ptCopied","");
    if(code)loadPartyInvite(code);
    if(!partyBox.open)partyBox.showModal();
    renderParty();
  }
  async function partyAct(route,payload){
    set("ptError","");show("ptError",false);
    await act(route,payload);
    if(actionError){set("ptError",actionError);show("ptError",true);}
    else if(route==="party/join")partyInvite=null;
    renderParty();
  }
  partyBox.addEventListener("close",()=>{partyInvite=null;});
  partyBox.addEventListener("click",e=>{if(e.target===partyBox)partyBox.close();});
  by("partyBtn").addEventListener("click",()=>openParty(null));
  by("ptCreate").addEventListener("click",()=>partyAct("party/create"));
  by("ptJoin").addEventListener("click",()=>{const c=by("ptCodeInput").value.trim().toUpperCase();if(!c){by("ptCodeInput").focus();return;}partyAct("party/join",{code:c});});
  by("ptCodeInput").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();by("ptJoin").click();}});
  by("ptJoinInvite").addEventListener("click",()=>{if(partyInvite)partyAct("party/join",{code:partyInvite.code});});
  by("ptLeave").addEventListener("click",()=>partyAct("party/leave"));
  by("ptCopy").addEventListener("click",async()=>{
    const c=state?.party?.code;if(!c)return;
    const link=location.origin+"/#/party/"+c;
    try{await navigator.clipboard.writeText(link);set("ptCopied","Link copied. Friends who open it can join.");}catch{set("ptCopied",link);}
  });
  // An invite link, #/party/CODE: the code is kept for an hour so it survives the Steam sign-in, then shown once.
  function takePartyHash(){
    const m=location.hash.match(/^#\/party\/([A-Za-z0-9]{4,8})$/);
    if(!m)return false;
    pendingParty=m[1].toUpperCase();
    try{localStorage.setItem("partyInvite",JSON.stringify({code:pendingParty,at:Date.now()}));}catch{}
    history.replaceState(null,"","#/");return true;
  }
  if(!takePartyHash()){
    try{const x=JSON.parse(localStorage.getItem("partyInvite")||"null");if(x&&Date.now()-x.at<3600e3)pendingParty=String(x.code);else localStorage.removeItem("partyInvite");}catch{}
  }

  /* ---------- friends and challenges ---------- */
  const friendsBox=by("friendsBox");
  let friends=null,friendsKey="",stakeOf=10;
  const badStake=()=>{const lim=state.stake;return !Number.isInteger(stakeOf)||stakeOf<lim.min||stakeOf>lim.max;};
  async function loadFriends(){
    if(!state?.me)return;
    try{const r=await fetch("/api/friends",{credentials:"same-origin",cache:"no-store"});if(r.ok)friends=await r.json();}catch{}
    renderFriends();
  }
  function openFriends(){
    if(!state)return;
    friendsKey="";set("frError","");show("frError",false);set("frCopied","");
    by("frAmount").value=stakeOf;
    if(!friendsBox.open)friendsBox.showModal();
    renderFriends();loadFriends();
  }
  const rowButton=(text,label,run)=>{const b=el("button",text,"fr-go");b.type="button";b.disabled=busy;b.setAttribute("aria-label",label);b.addEventListener("click",run);return b;};
  function renderFriends(){
    if(!friendsBox.open||!state)return;
    const me=state.me,lim=state.stake;
    show("frIn",Boolean(me));show("frLogin",!me);if(!me)return;
    choices("frStake",STAKES.filter(v=>v>=lim.min&&v<=lim.max).map(v=>[v,money(v)]),stakeOf,v=>{stakeOf=v;by("frAmount").value=v;renderFriends();});
    const bad=badStake(),poor=!bad&&me.balance<stakeOf,no=bad||poor||seated()||Boolean(me.banned);
    set("frNote",me.banned?"Your account is banned from matches.":seated()?"Finish your current match first.":bad?"Enter a whole amount from "+lim.min+" to "+lim.max.toLocaleString("en-US")+" SD.":poor?"Not enough balance for this entry.":"Entry "+money(stakeOf)+" · winner takes "+money(splitPot(stakeOf,1,state.commission).prize));
    by("frNote").classList.toggle("bad",no);
    by("frLink").disabled=busy||no;
    const key=JSON.stringify([friends,busy,no,stakeOf]);
    if(key===friendsKey)return;friendsKey=key;
    const list=friends?.friends||[],asks=friends?.asks||[];
    const row=(p,...more)=>{const li=el("li",undefined,"pt-row");li.append(avatarNode(p.name,p.avatar),nameNode("strong",p.name,p.key),...more);return li;};
    show("frAsksBox",asks.length>0);
    by("frAsks").replaceChildren(...asks.map(p=>row(p,rowButton("Accept","Accept "+p.name,()=>friendAct(p.key,"add")),Object.assign(rowButton("Decline","Decline "+p.name,()=>friendAct(p.key,"decline")),{className:"pt-kick"}))));
    set("frCount",list.length||"");
    by("frList").replaceChildren(...(list.length?list.map(p=>{
      const go=rowButton("Challenge","Challenge "+p.name,()=>sendChallenge(p.key));go.disabled=go.disabled||no||p.status==="playing";
      return row(p,el("small",{online:"Online",playing:"At a table",offline:"Offline"}[p.status],"fr-status "+p.status),go);
    }):[el("li",friends?"No friends yet. Send your friend link, or click a player's name and add them.":"Loading…","lv-note")]));
  }
  // Runs an action without leaving its error at the top of the page.
  async function quietAct(route,payload){await act(route,payload);const err=actionError;if(err){actionError="";render();}return err;}
  async function friendAct(player,action){
    const err=await quietAct("friend",{player,action});
    set("frError",err);show("frError",Boolean(err));
    await loadFriends();return err;
  }
  async function sendChallenge(player){
    const err=await quietAct("challenge",{stake:stakeOf,player});
    if(!err&&state&&seated()){friendsBox.close();if(playerBox.open)playerBox.close();if(routeName()!=="play")location.hash="#/";return;}
    set("frError",err);show("frError",Boolean(err));friendsKey="";loadFriends();
  }
  by("friendsBtn").addEventListener("click",openFriends);
  by("friendsMenu").addEventListener("click",()=>{closeMenu();openFriends();});
  by("frLink").addEventListener("click",()=>sendChallenge());
  by("frAmount").addEventListener("input",e=>{stakeOf=e.target.value===""?NaN:Number(e.target.value);renderFriends();});
  by("frAmount").addEventListener("keydown",e=>{if(e.key==="Enter")e.preventDefault();});
  by("frCopy").addEventListener("click",async()=>{
    const link=location.origin+"/#/player/"+state.me.key;
    try{await navigator.clipboard.writeText(link);set("frCopied","Link copied. Friends who open it can add you.");}catch{set("frCopied",link);}
  });
  friendsBox.addEventListener("click",e=>{if(e.target===friendsBox)friendsBox.close();});
  // Challenges waiting for an answer, on every page.
  function renderChallenges(){
    const list=state.challenges||[],box=by("challenges");
    show("challenges",list.length>0);
    fill(box,[list,busy],()=>list.map(t=>{
      const li=el("li"),text=el("p"),see=el("button","See challenge","btn primary"),no=el("button","Decline","btn");
      text.append(el("b",t.from.name)," challenges you to a 1v1 for "+money(t.stake));
      see.type=no.type="button";see.disabled=no.disabled=busy;
      see.addEventListener("click",()=>openReview({table:t}));
      no.addEventListener("click",()=>act("challenge/decline",{tableId:t.id}));
      li.append(avatarNode(t.from.name,t.from.avatar),text,see,no);return li;
    }));
  }
  // Steam sends a visitor back to the front page: remember the link they came with for an hour.
  document.addEventListener("click",e=>{
    if(!e.target.closest('a[href="/auth/steam"]'))return;
    const to=playerBox.open&&player?"#/player/"+player.key:hashTable()?"#/table/"+hashTable():"";
    try{if(to)localStorage.setItem("returnTo",JSON.stringify({to,at:Date.now()}));else localStorage.removeItem("returnTo");}catch{}
  });
  function takeReturn(){
    try{
      const x=JSON.parse(localStorage.getItem("returnTo")||"null");if(!x||!state?.me)return;
      localStorage.removeItem("returnTo");
      if(Date.now()-x.at<3600e3&&!location.hash.slice(2)&&/^#\/(player|table)\/[\w-]+$/.test(x.to)){history.replaceState(null,"",x.to);takePlayerHash();render();}
    }catch{}
  }
  // A friend link, #/player/KEY, opens that player's profile.
  function takePlayerHash(){
    const m=location.hash.match(/^#\/player\/([\w-]{22})$/);if(!m)return false;
    history.replaceState(null,"","#/");openPlayer(m[1]);return true;
  }

  /* ---------- recent results ---------- */
  function ago(at){
    const s=Math.max(0,(Date.now()-at)/1000);
    return s<60?"just now":s<3600?Math.floor(s/60)+" min ago":s<86400?Math.floor(s/3600)+" h ago":Math.floor(s/86400)+" d ago";
  }
  let feedKey="";
  // Recent results run as a one-line reel that never stops: the cards twice in a row, moved left by
  // one set's width and round again. Only a new result rebuilds it; the "4 min ago" times update in place.
  function renderFeed(){
    const list=state.recent||[],feed=by("feed");
    show("recentSec",list.length>0);
    const key=JSON.stringify(list);
    if(key===feedKey){feed.querySelectorAll(".win-time[data-at]").forEach(x=>{const at=Number(x.dataset.at);x.textContent=ago(at);x.classList.toggle("fresh",Date.now()-at<600000);});return;}
    feedKey=key;
    const card=(r,copy)=>{
      const li=el("li",undefined,"win-card");
      if(copy)li.setAttribute("aria-hidden","true");
      const captain=r.winners[0]||{name:"Player"};
      const faces=el("span",undefined,"faces");
      for(const w of r.winners.slice(0,r.winners.length>2?1:2))faces.append(avatarNode(w.name,w.avatar));
      const body=el("div",undefined,"win-body");
      // a 5v5 team goes by its captain: Team_name
      const label=r.format==="5v5"?"Team_"+captain.name:r.winners.map(w=>w.name).join(" & ")||captain.name;
      body.append(copy?el("strong",label,"win-name"):nameNode("strong",label,captain.key,"win-name"));
      const meta=el("span",undefined,"win-meta");
      const time=el("span",ago(r.at),"win-time"+(Date.now()-r.at<600000?" fresh":""));time.dataset.at=r.at;
      meta.append(el("span",modeName(r.kind,r.format),"chip"),time);
      body.append(meta);
      const amount=el("div",undefined,"win-amt");
      if(r.kind==="spin")amount.append(el("b","+"+money(r.each)),el("small",r.times?times(r.times)+" on the wheel":money(r.stake)+" entry"));
      else amount.append(el("b","+"+money(r.each)),el("small",money(r.stake)+" entry"+(r.winners.length>1?", each":"")));
      li.append(faces,body,amount);
      return li;
    };
    feed.style.setProperty("--reel-time",Math.max(20,list.length*6)+"s");
    feed.replaceChildren(...list.map(r=>card(r,false)),...list.map(r=>card(r,true)));
  }

  /* ---------- X Leaderboard ---------- */
  // Today's ten biggest wheel wins. Read again every minute, and at once when a new result arrives.
  let xbAt=0,xbFeed="",xbKey="";
  async function loadXBoard(){
    if(xbFeed===feedKey&&Date.now()-xbAt<60000)return;
    xbFeed=feedKey;xbAt=Date.now();
    let rows;
    try{const r=await fetch("/api/x-leaderboard",{credentials:"same-origin",cache:"no-store"});if(!r.ok)return;({rows}=await r.json());}catch{return;}
    const key=JSON.stringify(rows);if(key===xbKey)return;xbKey=key;
    const list=rows.map(x=>{
      const li=el("li",undefined,"xb-row"+(x.me?" me":"")),who=el("span",undefined,"xb-who");
      who.append(nameNode("b",x.name+(x.me?" (you)":""),x.key),el("small","+"+money(x.won)));
      li.append(el("span",x.rank,"xb-rank"),avatarNode(x.name,x.avatar),who,el("strong",times(x.times),"xb-x"));
      return li;
    });
    if(!rows.length)list.push(el("li","No wheel wins yet today.","xb-none"));
    // the first places still open, shown only next to the open matches
    for(let i=rows.length+1;i<=5;i++){const li=el("li",undefined,"xb-row xb-open");li.setAttribute("aria-hidden","true");li.append(el("span",i,"xb-rank"),el("i"),el("em"));list.push(li);}
    by("xbRows").replaceChildren(...list);
  }

  /* ---------- profile and matches ---------- */
  const routeName=()=>location.hash.startsWith("#/promotions")?"promotions":location.hash.startsWith("#/packs/")?"packs":({"#/leaderboard":"leaderboard","#/matches":"matches","#/profile":"profile","#/wallet":"wallet","#/skins":"skins"})[location.hash]||"play";
  // A table has its own link, #/table/<id>, so it can be shared and the back button means "back to tables".
  const hashTable=()=>location.hash.match(/^#\/table\/([\w-]{8,64})$/)?.[1]||null;
  let seatedIn=null;
  function syncTableHash(t,route){
    if(route!=="play"||busy)return;
    const h=hashTable();
    if(t){
      // a new seat during this visit adds a history step; a reload or a shared link only rewrites the address
      if(h!==t.id)history[seatedIn===null&&!firstRender&&!h?"pushState":"replaceState"](null,"","#/table/"+t.id);
      seatedIn=t.id;
    }else{
      if(seatedIn&&h===seatedIn)history.replaceState(null,"","#/");
      seatedIn=null;
    }
  }
  let invite={id:null,at:0,data:undefined,loading:false};
  async function loadInvite(id){
    if(invite.loading||(invite.id===id&&Date.now()-invite.at<4000))return;
    invite={id,at:Date.now(),data:invite.id===id?invite.data:undefined,loading:true};
    const fresh=invite.data===undefined;
    try{const r=await fetch("/api/table/"+encodeURIComponent(id),{credentials:"same-origin",cache:"no-store"});invite.data=r.ok?(await r.json()).table:null;}
    catch{invite.data=invite.data??null;}
    finally{
      invite.loading=false;render();
      // a challenge link goes straight to the offer
      if(fresh&&invite.data?.private&&!seated()&&hashTable()===id&&!document.querySelector("dialog[open]"))openReview({table:invite.data});
    }
  }
  function renderInvite(t){
    const id=!t&&hashTable();
    show("invite",Boolean(id));
    if(!id)return;
    loadInvite(id);
    const box=by("inviteRows");
    if(invite.id!==id||invite.data===undefined){box.replaceChildren(el("li","Loading the match…","empty"));return;}
    if(!invite.data){
      const li=el("li",undefined,"empty");li.append(el("span","This match has started or no longer exists. "));
      const go=el("a","See open matches","link");go.href="#/";li.append(go);
      box.replaceChildren(li);return;
    }
    box.replaceChildren(tableRow(invite.data));
  }
  let profile=null,profileAt=0,profileLoading=false;
  async function loadProfile(force){
    if(!state?.me||profileLoading||(!force&&Date.now()-profileAt<20000))return;
    // stamped before the request, so a failure waits 20 s like a success instead of retrying at once
    profileLoading=true;profileAt=Date.now();
    try{const r=await fetch("/api/profile",{credentials:"same-origin",cache:"no-store"});if(r.ok)profile=await r.json();}
    catch{}finally{profileLoading=false;render();}
  }
  /* ---------- leaderboard ---------- */
  // Fetched when the page is open, at most every 30 s per period and mode; anyone can see it.
  const lb={period:"week",mode:"all"},lbData={},lbAt={};let lbLoading=false,lbKey="";
  async function loadLeaderboard(){
    const key=lb.period+"|"+lb.mode;
    if(lbLoading||Date.now()-(lbAt[key]||0)<30000)return;
    lbLoading=true;lbAt[key]=Date.now();
    try{const r=await fetch("/api/leaderboard?period="+lb.period+"&mode="+lb.mode,{credentials:"same-origin",cache:"no-store"});if(r.ok)lbData[key]=await r.json();}
    catch{}finally{lbLoading=false;render();}
  }
  function lbName(x){
    const who=el("span",undefined,"lb-who");
    who.append(avatarNode(x.name,x.avatar),nameNode("b",x.name+(x.me?" (you)":""),x.key));
    return who;
  }
  function renderLeaderboard(){
    choices("lbPeriod",[["week","This week"],["all","All time"]],lb.period,v=>{lb.period=v;});
    choices("lbMode",[["all","All"],["spin","SpinCounter"],["1v1","1v1"],["5v5","5v5"]],lb.mode,v=>{lb.mode=v;});
    const data=lbData[lb.period+"|"+lb.mode],key=JSON.stringify([lb,data]);
    if(key===lbKey)return;lbKey=key;
    set("lbNote",(lb.period==="week"?"The last 7 days":"All time")+" · ranked by SD won in finished matches");
    if(!data){by("lbPodium").replaceChildren();by("lbList").replaceChildren(el("li","Loading…","empty"));return;}
    const rows=data.rows;
    by("lbPodium").replaceChildren(...rows.slice(0,3).map(x=>{
      const li=el("li",undefined,"podium-card"+(x.me?" me":""));
      li.append(el("span",x.rank,"podium-rank"),lbName(x),el("strong",signed(x.net),"lb-net"+(x.net>0?" pos":x.net<0?" neg":"")),el("small",x.wins+" wins · "+x.played+" matches"));
      return li;
    }));
    const rest=rows.slice(3);
    by("lbList").replaceChildren(...(!rows.length?[el("li",lb.period==="week"?"No finished matches this week yet.":"No finished matches yet.","empty")]:rest.length?[(()=>{const head=el("li",undefined,"lb-row lb-headrow");head.append(el("span","#"),el("span","Player"),el("span","Matches"),el("span","Wins"),el("span","Win rate"),el("span","SD won"));return head;})(),...rest.map(x=>{
      const li=el("li",undefined,"lb-row"+(x.me?" me":""));
      li.append(el("span",x.rank,"lb-rank"),lbName(x),el("span",x.played),el("span",x.wins),el("span",Math.round(100*x.wins/x.played)+"%"),el("span",signed(x.net),"lb-net"+(x.net>0?" pos":x.net<0?" neg":"")));
      return li;
    })]:[]));
    show("lbList",rows.length===0||rest.length>0);
  }
  const signed=n=>(n>0?"+":n<0?"−":"")+money(Math.abs(n));
  const when=at=>new Date(at).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
  function historyRow(m){
    const li=el("li",undefined,"hist");
    li.append(el("span",m.won?"Won":"Lost","badge "+(m.won?"ok":"")));
    const mid=el("div",undefined,"hist-mid");
    mid.append(el("strong",modeName(m.kind,m.format)),el("small",[when(m.at),m.score&&"Score "+m.score].filter(Boolean).join(", ")));
    li.append(mid,el("span",money(m.stake)+" entry","hist-entry"),el("b",signed(m.delta),"delta "+(m.delta>0?"pos":m.delta<0?"neg":"")));
    return li;
  }
  function historyList(id,matches,emptyText){
    const box=by(id);
    if(!matches.length){
      const li=el("li",undefined,"empty");li.append(el("span",emptyText+" "));
      const go=el("a","Find a match","link");go.href="#/";li.append(go);
      box.replaceChildren(li);return;
    }
    box.replaceChildren(...matches.map(historyRow));
  }
  function renderAccount(route){
    const me=state.me;
    if(route==="matches"){
      const list=profile?.matches||[];
      set("matchesSummary",profile?profile.stats.played+(profile.stats.played===1?" match, ":" matches, ")+profile.stats.wins+" won":"Loading…");
      if(profile)historyList("historyList",list,"No finished matches yet.");
      return;
    }
    by("pfAvatar").replaceWith(Object.assign(avatarNode(me.name||"Player",me.avatar),{id:"pfAvatar",className:"avatar xl"}));
    set("pfName",me.name||"Player");
    show("pfLevel",Boolean(me.faceit));if(me.faceit)set("pfLevel","FACEIT level "+me.faceit.level);
    renderFaceitCard(me);
    by("pfSteam").href="https://steamcommunity.com/profiles/"+me.id;
    set("pfBalance",money(me.balance));
    const st=profile?.stats;
    set("pfPlayed",st?st.played:"—");
    set("pfWins",st?st.wins+(st.played?" ("+Math.round(st.wins/st.played*100)+"%)":""):"—");
    set("pfNet",st?signed(st.net):"—");
    by("pfNet").className=st&&st.net>0?"pos":st&&st.net<0?"neg":"";
    if(profile)historyList("pfHistory",profile.matches.slice(0,5),"No finished matches yet.");
  }

  // The player's own FACEIT numbers on the profile page.
  function renderFaceitCard(me){
    show("pfFaceit",Boolean(state.faceit));if(!state.faceit)return;
    const f=me.faceit,st=f?.stats;
    set("pfFaceitSub",f?(f.nickname?f.nickname+" · ":"")+(f.elo?f.elo+" ELO":"")+(st?" · "+st.matches+" matches":""):me.faceitStatus==="none"?"No CS2 FACEIT profile is linked to this Steam account.":"Checking FACEIT…");
    const link=by("pfFaceitLink");show("pfFaceitLink",Boolean(f?.url));if(f?.url)link.href=f.url;
    const big=by("pfFaceitLevel");big.className="lvl-big "+(f?lvlStep(f.level):"l1");set("pfFaceitLevel",f?f.level:"–");
    by("pfFaceitStats").replaceChildren(...[["K/D",st?.kd?.toFixed(2)],["Win rate",st?.winRate!=null?st.winRate+"%":null],["Headshots",st?.hs!=null?st.hs+"%":null],["ADR",st?.adr!=null?Math.round(st.adr):null]].map(([k,v])=>{const d=el("div");d.append(el("small",k),el("b",v??"—"));return d;}));
  }
  // A warning, a tag or a ban, told to the player it is about.
  function renderFlag(me){
    const box=by("flagNote");
    if(!me||!(me.banned||me.warning||me.tag)){show("flagNote",false);return;}
    show("flagNote",true);box.className="flag-note"+(me.banned?" bad":"");
    if(me.banned){set("flagTitle","Your account is banned from matches");set("flagText",me.banned);return;}
    set("flagTitle",me.warning?"Your stats are high for your FACEIT level":"New account");
    set("flagText",(me.warning?me.warning.join(" · ")+". ":"Few matches on FACEIT and Leetify. ")+"Playing below your real level is smurfing: a flagged account that keeps winning here is banned.");
  }

  /* ---------- another player's profile ---------- */
  const playerBox=by("playerBox");let player=null;
  async function openPlayer(key){
    player={key,data:null};renderPlayer("Loading…");
    if(!playerBox.open)playerBox.showModal();
    let data=null;
    try{const r=await fetch("/api/player/"+encodeURIComponent(key),{credentials:"same-origin",cache:"no-store"});if(r.ok)data=await r.json();}catch{}
    if(player?.key!==key)return;
    player.data=data;renderPlayer(data?"":"Could not load this player. Try again.");
  }
  function renderPlayer(sub){
    const p=player.data;
    set("plName",p?p.name:"Player");set("plSub",sub);show("plBody",Boolean(p));show("plForm",false);set("plNoteText","");
    by("plAvatar").replaceWith(Object.assign(avatarNode(p?.name,p?.avatar),{id:"plAvatar"}));
    if(!p)return;
    const f=p.friend;
    show("plAdd",Boolean(f)&&f!=="friends");set("plAdd",{none:"Add friend",asked:"Accept friend request",sent:"Request sent"}[f]||"");by("plAdd").disabled=f==="sent";
    show("plChallenge",f==="friends"&&!seated());show("plRemove",f==="friends");show("plLogin",!state.me);
    by("plTags").replaceChildren(...[p.level&&lvlTag(p.level),p.level&&el("span","FACEIT level "+p.level),p.tag&&el("span",TAG_TEXT[p.tag]||p.tag,"ptag")].filter(Boolean));
    set("plPlayed",p.played);set("plWins",p.wins);set("plRate",p.played?Math.round(100*p.wins/p.played)+"%":"—");
    by("plList").replaceChildren(...(p.matches.length?p.matches.map(m=>{
      const li=el("li");
      li.append(el("span",m.won?"Won":"Lost","badge "+(m.won?"ok":"")),el("b",modeName(m.kind,m.format)),el("span",m.score||""),el("small",ago(m.at)));
      return li;
    }):[el("li","No finished matches yet.","muted")]));
    const r=p.report;
    show("plReport",Boolean(r?.allowed&&!r.done&&!r.full));
    if(r)set("plNoteText",r.done?"You reported this player today.":!r.allowed?"You can report players you shared a match with.":r.full?"You have sent all your reports for today.":"");
  }
  async function plFriend(action,next){
    if(!player?.data||busy)return;
    const now=player,err=await friendAct(now.key,action);
    if(player!==now)return;
    if(!err)now.data.friend=next;
    renderPlayer("");if(err)set("plNoteText",err);
  }
  by("plAdd").addEventListener("click",()=>{const asked=player?.data?.friend==="asked";plFriend("add",asked?"friends":"sent");});
  by("plRemove").addEventListener("click",()=>{if(confirm("Remove "+player.data.name+" from your friends?"))plFriend("remove","none");});
  by("plChallenge").addEventListener("click",()=>{playerBox.close();openFriends();});
  by("plReport").addEventListener("click",()=>{
    by("plReason").replaceChildren(...player.data.report.reasons.map(x=>new Option(x,x)));
    by("plNote").value="";show("plReport",false);show("plForm",true);by("plReason").focus();
  });
  by("plSend").addEventListener("click",async()=>{
    if(!player?.data||busy)return;
    const now=player;
    by("plSend").disabled=true;
    await act("report",{player:now.key,reason:by("plReason").value,note:by("plNote").value});
    by("plSend").disabled=false;
    const err=actionError;actionError="";render();
    if(player!==now)return;
    if(!err){now.data.report.done=true;renderPlayer("");}
    set("plNoteText",err||"Report sent. Thank you, we will look at it.");
  });
  playerBox.addEventListener("close",()=>{player=null;});
  playerBox.addEventListener("click",e=>{if(e.target===playerBox)playerBox.close();});

  /* ---------- open matches: cards ---------- */
  const cardTitle = t => t.kind==="spin"?modeName(t.kind,t.format):state.formats[t.format].label+(t.map?" · "+t.map:"");
  function joinButton(t){
    const b=el("button","Join");b.type="button";
    if(state.me){
      const poor=funds(t.kind)<t.stake,outside=!levelOk(t);
      b.disabled=busy||Boolean(state.table)||t.taken>=t.total||poor||outside;
      if(poor)b.textContent="Low balance";
      else if(outside)b.textContent="Level "+(t.levels.min===t.levels.max?t.levels.min:t.levels.min+"–"+t.levels.max);
    }
    if(t.reserved){b.disabled=true;b.textContent="For another player";}
    b.setAttribute("aria-label",b.textContent+": "+cardTitle(t)+", "+money(t.stake));
    // signed out too: the review then offers Steam sign-in
    b.addEventListener("click",()=>openReview({table:t}));
    return b;
  }
  // The picture on top of a match card: the map photo; for SpinCounter the mark and its colour; for 1v1 the two players' initials.
  function ticketArt(t){
    const spin=t.kind==="spin",photo=!spin&&PHOTO[t.map],duel=!spin&&!photo&&t.format==="1v1";
    const art=el("div",undefined,"art "+(spin?"spin":duel?"duel":"map"));
    art.setAttribute("aria-hidden","true");
    if(photo)art.style.backgroundImage="url(/assets/maps/"+photo+".jpg)";
    if(t.no)art.append(el("b","#"+t.no));
    if(spin){art.append(el("i",undefined,"mark"));if(t.top)art.append(el("span","Up to "+times(t.top),"x-tag"));}
    else if(duel){
      const seated=(t.teams||[]).map(team=>team[0]?.label||"");
      const initials=n=>String(n).trim().split(/[\s._-]+/).filter(Boolean).slice(0,2).map(w=>w[0]).join("").toUpperCase()||"?";
      const [a,b]=seated.length===2?seated.map(initials):["1","1"];
      art.append(el("span",a),el("span",b));
    }
    return art;
  }
  // Which hover clip a card plays (CLIPS.md): one per SpinCounter, one for 1v1 on aim_map, one per 5v5 map.
  const mapSlug = name => String(name||"").toLowerCase().replace(/ ii$/,"2").replace(/[^a-z0-9]+/g,"");
  const clipFor = t => t.kind==="spin"?"card-spincounter":t.format==="1v1"?"card-1v1":t.map?"map-"+mapSlug(t.map):"";
  function tableRow(t){
    const li=el("li",undefined,"mcard"+(t.mine?" mine":""));
    const body=el("div",undefined,"cardbody"),line=el("div",undefined,"line");
    line.append(el("h3",cardTitle(t)),el("span",money(t.stake),"price"));
    if(t.private&&!t.mine)body.append(el("p",t.from.name+" challenges you","card-from"));
    if(t.levels){const lv=el("div",undefined,"card-lv");lv.append(el("span",levelText(t.levels),"lv-range"+(state.me&&!levelOk(t)?" out":"")));body.append(lv);}
    const progress=el("div",undefined,"progress"),bar=el("div"),fill=el("i");
    fill.style.width=Math.round(100*t.taken/t.total)+"%";bar.append(fill);
    progress.append(t.taken+"/"+t.total+" seats",bar);
    body.append(line,progress,joinButton(t));
    const art=ticketArt(t);
    li.append(art,body);
    window.spinClips?.attach(art,clipFor(t),li);
    return li;
  }
  const searchTerm = () => by("search").value.toLowerCase().trim();
  const matchesSearch = (t,term) => !term||["#"+t.no,cardTitle(t),money(t.stake),t.levels?levelText(t.levels):""].join(" ").toLowerCase().includes(term);
  let rowsKey="",filtersBuilt=false;
  function renderLists(){
    const all=state.tables||[],term=searchTerm();
    const box=by("kindFilter");
    if(!filtersBuilt){filtersBuilt=true;box.replaceChildren(...LOBBY_TABS.map(([v,label])=>{const b=el("button",label);b.type="button";b.dataset.filter=v;return b;}));}
    for(const b of box.children)b.setAttribute("aria-pressed",String(b.dataset.filter===kindFilter));
    const total=state.lobby.tables;
    set("tablesCount",total);show("tablesCount",total>0);
    // closest to starting first
    const list=all.filter(t=>inTab(t,kindFilter)&&matchesSearch(t,term)).sort((a,b)=>(a.total-a.taken)-(b.total-b.taken));
    const key=JSON.stringify([kindFilter,term,list,all.length,total,state.me&&[state.me.balance,state.me.bonus,state.me.faceit?.level],Boolean(state.table),busy]);
    if(key===rowsKey)return;rowsKey=key;
    if(list.length){by("rows").replaceChildren(...list.map(tableRow));}
    else{
      const li=el("li",undefined,"noresults");
      if(term||kindFilter!=="all"){
        li.append(term?"No matches found for “"+by("search").value.trim()+"”.":"No "+LOBBY_TABS.find(([v])=>v===kindFilter)[1]+" matches are open right now.");
        const clear=el("button","Clear filters");clear.type="button";clear.dataset.action="reset";li.append(clear);
      }else li.append("No one is waiting right now. Press Create table to open a match.");
      by("rows").replaceChildren(li);
    }
    if(total>all.length)by("rows").append(el("li","Showing the "+all.length+" matches closest to starting, out of "+total+".","noresults"));
  }
  function pickedLevels(){
    if(!state.faceit||(!pick.lvMin&&!pick.lvMax))return null;
    return {min:Number(pick.lvMin||1),max:Number(pick.lvMax||10)};
  }

  /* ---------- the SpinCounter room: semifinal 01 | prize and wheel | semifinal 02 ---------- */
  // A player without a Steam picture gets an agent, always the same one for the same name.
  const AGENTS=["darryl_royale","ava","ksk","chemhaz","blueberries","gendarm_b","sas_g"];
  function stageFace(s){
    const f=el("span",undefined,"face"),img=document.createElement("img");img.alt="";
    if(typeof s.avatar==="string"&&/^https:\/\/avatars\.[a-z.]*steamstatic\.com\//.test(s.avatar)){img.src=s.avatar;img.referrerPolicy="no-referrer";}
    else{img.src="/assets/agents/"+AGENTS[[...String(s.label)].reduce((a,c)=>a*31+c.charCodeAt(0)>>>0,7)%AGENTS.length]+".png";f.classList.add("agent");}
    f.append(img);return f;
  }
  const check=()=>{const n=svgEl("svg",{viewBox:"0 0 24 24",class:"ic","aria-hidden":"true"});n.append(svgEl("path",{d:"M5 12l5 5 10-11"}));return n;};
  function stageSeat(s,t,result){
    if(!s){
      const row=el("div",undefined,"player open");row.append(el("span","+","face"),el("b","Open seat"));
      if(t.canAddBot){const add=el("button","Add bot","add-bot");add.type="button";add.disabled=busy;add.addEventListener("click",()=>act("add-bot"));row.append(add);}
      return row;
    }
    const row=el("div",undefined,"player"+(s.me?" me":"")+(result?" "+result:""));
    row.append(stageFace(s));
    const who=el("div",undefined,"who"),name=nameNode("b",s.me?"You":s.label,s.key);if(s.me)name.title=s.label;
    who.append(name);
    if(s.level||s.tag){const tags=el("span",undefined,"tags");if(s.level)tags.append(lvlTag(s.level));if(s.tag)tags.append(el("span",TAG_TEXT[s.tag]||s.tag,"ptag"));who.append(tags);}
    row.append(who);
    let st;
    if(result==="won")st=el("em","Won","ok");
    else if(result==="lost")st=el("em","Out","out");
    else if(t.phase==="open"){st=el("em",s.ready?" Ready":"Waiting",s.ready?"ok":"wait");if(s.ready)st.prepend(check());}
    if(st)row.append(st);
    if(s.bot&&t.canRemoveBot){const x=el("button","×","bot-remove");x.type="button";x.disabled=busy;x.setAttribute("aria-label","Remove "+s.label);x.addEventListener("click",()=>act("remove-bot",{botId:s.bot}));row.append(x);}
    return row;
  }
  // Rebuild a part of the room only when it changed, so the refresh does not take keyboard focus.
  function fill(box,data,build){const key=JSON.stringify(data);if(box.dataset.key!==key){box.dataset.key=key;box.replaceChildren(...build());}}
  const seatRights=t=>[t.phase,busy,t.canAddBot,t.canRemoveBot];
  const MATCH_CHIP={queued:"In queue",waiting:"Waiting",starting:"Starting",live:"Live"};
  const scoreNow=m=>m.state==="live"&&m.live?" "+m.live.join(" : "):"";
  function renderSemi(id,side,t){
    const m=t.matches?.find(x=>x.label==="Semifinal "+"AB"[side]),done=m?.state==="done"&&m.winnerTeam!==null&&m.winnerTeam!==undefined;
    const head=el("div",undefined,"semi-head");head.append(el("p","Semifinal 0"+(side+1),"stage-label"));
    if(m&&(done||MATCH_CHIP[m.state]))head.append(el("span",done?(m.score||"Done"):MATCH_CHIP[m.state]+scoreNow(m),"st-chip"+(m.state==="live"?" live":"")));
    const seats=t.teams[side],row=i=>stageSeat(seats[i],t,done?(i===m.winnerTeam?"won":"lost"):"");
    fill(by(id),[seats,m,seatRights(t)],()=>[head,row(0),el("i","VS","vs"),row(1)]);
  }
  function renderFinal(t){
    const m=t.matches?.find(x=>x.label==="Final"),box=by("stFinal");
    const side=(k)=>{
      if(!m){
        // a semifinal already decided sends its winner to the final
        const semi=t.matches?.find(x=>x.label==="Semifinal "+"AB"[k]);
        const p=semi?.state==="done"?semi.teams[semi.winnerTeam]?.[0]:null;
        return p?el("b",p.me?"You":p.label,p.me?"me":""):el("span","Winner of semifinal 0"+(k+1),"tbd");
      }
      const names=m.teams[k].map(p=>p.me?"You":p.label).join(" + ");
      return el("b",names,m.state==="done"&&m.winnerTeam===k?"won":m.teams[k].some(p=>p.me)?"me":"");
    };
    box.replaceChildren(el("p","Final","stage-label"),side(0),el("i","VS","vs"),side(1));
    if(m&&(m.state==="done"||MATCH_CHIP[m.state]))box.append(el("span",m.state==="done"?(m.score||"Done"):MATCH_CHIP[m.state]+scoreNow(m),"st-chip"+(m.state==="live"?" live":"")));
  }
  function renderStage(t){
    const landed=renderWheel(t),open=t.phase==="open";
    // after the spin the odds step aside, so the game server panel sits right under the room
    by("stage").classList.toggle("open",open);
    set("stNo","Match #"+(t.no||t.id.slice(0,6).toUpperCase()));
    show("stCopy",open);if(!open)set("stCopied","");
    show("stLeave",open);by("stLeave").disabled=busy;
    by("stMeta").replaceChildren(...[t.map||"aim_map",t.total+" players",money(t.stake)+" entry",t.levels&&levelText(t.levels),t.region&&state.regions.length>1&&regionName(t.region)].filter(Boolean).map((x,i)=>{
      const n=el("span",x);
      if(!i){const ic=svgEl("svg",{viewBox:"0 0 24 24",class:"ic","aria-hidden":"true"});ic.append(svgEl("path",{d:"M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16M15 5v16"}));n.prepend(ic);}
      return n;
    }));
    renderSemi("semiA",0,t);renderSemi("semiB",1,t);
    const seated=t.teams.flat(),seat=seated.find(s=>s.me),readyN=seated.filter(s=>s.ready).length,missing=t.total-t.taken;
    show("stGo",open);show("stFinal",!open);
    if(open){
      by("stPills").replaceChildren(...Array.from({length:t.total},(_,i)=>el("i",undefined,i<readyN?"on":i<t.taken?"in":"")));
      set("stCount",missing?t.taken+"/"+t.total+" players":readyN+"/"+t.total+" ready");
      const can=Boolean(seat&&!seat.ready);
      by("stReady").disabled=busy||!can;by("stReady").classList.toggle("done",Boolean(seat?.ready));
      set("stReadyText",seat?.ready?"You're ready":"Ready");
      by("stLoss").replaceChildren("Max loss ",el("b",money(t.stake)));
    }else renderFinal(t);
    let note;
    if(open){
      const left=t.readyLeft!==null&&t.readyLeft!==undefined;
      note=t.notice||(left?(seat&&!seat.ready?"Press Ready within "+t.readyLeft+" s or you lose your seat.":"Players not ready in "+t.readyLeft+" s lose their seat.")
        :missing?missing+(missing===1?" more player":" more players")+" needed. The wheel spins when all "+t.total+" are ready."
        :"The wheel spins when all "+t.total+" players are ready. The winner of the final takes the prize it lands on.");
      by("wheelNote").classList.toggle("warn",Boolean(left&&seat&&!seat.ready));
    }else{
      by("wheelNote").classList.remove("warn");
      note=landed?"Prize "+times(t.wheel.result.times)+" the entry. The winner of the final takes "+money(t.stake*t.wheel.result.times)+".":"Every player is ready. The wheel decides the prize.";
    }
    set("wheelNote",note);
  }

  /* ---------- table view ---------- */
  function rosterSeat(s,t){
    if(!s){
      if(!t?.canAddBot)return el("div","Open seat","rseat open");
      const add=el("button","+ Add bot","rseat open add-bot");add.type="button";add.disabled=busy;
      add.addEventListener("click",()=>act("add-bot"));return add;
    }
    const n=el("div",undefined,"rseat"+(s.me?" me":"")+(s.bot?" bot":""));
    if(s.bot&&t?.canRemoveBot){
      const x=el("button","×","bot-remove");x.type="button";x.disabled=busy;x.setAttribute("aria-label","Remove "+s.label);
      x.addEventListener("click",()=>act("remove-bot",{botId:s.bot}));
      n.append(avatarNode(s.label,null),el("strong",s.label,"rname"),x);return n;
    }
    n.append(avatarNode(s.label,s.avatar));
    const name=nameNode("strong",s.label,s.key,"rname");if(s.me)name.append(el("span","YOU","you"));
    if(s.level)n.append(lvlTag(s.level));
    if(s.tag)name.append(el("span",TAG_TEXT[s.tag]||s.tag,"ptag"));
    n.append(name,el("span",s.ready?"Ready":"Waiting","rstate"+(s.ready?" ready":"")));
    return n;
  }
  function renderTable(t){
    const spin=Boolean(t.wheel);
    by("tableView").classList.toggle("spin",spin);show("stage",spin);
    if(spin)renderStage(t);
    set("tvLabel",modeName(t.kind,t.format)+(t.private?" challenge":""));
    show("shareTable",t.phase==="open"&&!t.private);if(t.phase!=="open")set("shareFeedback","");
    by("tvMeta").replaceChildren(...[money(t.stake)+" entry",t.taken+" of "+t.total+" players",t.map&&"Map: "+t.map,t.levels&&levelText(t.levels),t.region&&state.regions.length>1&&regionName(t.region)].filter(Boolean).map(x=>el("li",x)));
    const cur=t.current;
    let status=PHASE_TEXT[t.phase]||"";
    if(["waiting","playing"].includes(t.phase)){
      const forfeit=cur&&cur.joinLeft!==null?" A player who is not on the server in "+Math.floor(cur.joinLeft/60)+":"+String(cur.joinLeft%60).padStart(2,"0")+" forfeits.":"";
      if(t.out)status="You are out. You can follow the final here.";
      else if(cur?.on)status=cur.label+": the match is on."+(cur.address?" If you lose the connection, use the address below to come back.":"");
      else if(cur?.state==="queued")status=cur.label+": in queue ("+cur.queuePos+"). Starts when the server is free.";
      else if(cur?.state==="starting")status=cur.label+": "+(state.servers?.warm||state.servers?.busy?"loading the match on the server…":"server is starting, 1–2 minutes…");
      else if(cur?.state==="live")status=cur.label+": connect to the server."+forfeit;
      else if(cur?.state==="waiting"&&t.server){
        const sv=t.server;
        status=sv.state==="queued"?"Waiting for a server (queue position "+sv.queuePos+").":sv.state==="starting"?"server is starting, 1–2 minutes…":"Join the server and wait: "+cur.label+" starts once both players are in."+forfeit;
      }
      else if(t.bracket)status="Waiting for the other semifinal.";
    }
    if(t.phase==="error")status=t.error||status;
    // the waiting panel and the result card say it themselves
    if(t.phase==="open"||t.phase==="complete")status="";
    set("rosterTitleA",t.bracket?"Semifinal A":"Team A");set("rosterTitleB",t.bracket?"Semifinal B":"Team B");
    renderBracket(t);
    set("tvStatus",status);by("tvStatus").classList.toggle("bad",t.phase==="error");
    for(const side of [0,1])fill(by(side?"rosterB":"rosterA"),[t.teams[side],t.size,seatRights(t)],()=>Array.from({length:t.size},(_,i)=>rosterSeat(t.teams[side][i],t)));
    if(t.kind==="spin"){
      set("potLabel","Prize");
      if(t.wheel?.result&&by("stage").classList.contains("landed")){set("potValue",money(t.prize));set("potNote",times(t.wheel.result.times)+" the entry. The winner of the final takes it.");}
      else{set("potValue",t.wheel?.result?"…":"Up to "+money(t.stake*t.top));set("potNote",t.wheel?.result?"The wheel is spinning.":"Decided by the wheel when everyone is ready.");}
    }else{
      // the pot less the house commission, fixed when the table opened
      const s=splitPot(t.stake,t.size,t.commission),fee=t.commission?t.commission+"% commission taken. ":"";
      set("potLabel","Prize");set("potValue",money(s.prize));
      set("potNote",t.size>1?fee+money(s.each)+" to each winner":fee+"The winner takes it");
    }
    const seat=t.teams.flat().find(s=>s.me),seated=t.teams.flat(),readyN=seated.filter(s=>s.ready).length;
    show("waitPanel",t.phase==="open");
    if(t.phase==="open"){
      const missing=t.total-t.taken;
      const calling=Boolean(t.private&&missing);
      set("waitTitle",calling?(t.invited?"Waiting for "+t.invited:"Send this link to your friend"):missing?"Waiting for players":"Waiting for everyone to be ready");
      show("inviteLink",calling);
      if(calling){set("inviteUrl",location.origin+"/#/table/"+t.id);show("inviteShare",Boolean(navigator.share));}else set("inviteNote","");
      if(calling)set("readyCount",t.invited?"They see your challenge on the site. You can also send them this link, which only works for them.":"The first player who opens it and accepts plays against you.");
      else set("readyCount",(missing?t.taken+" of "+t.total+" seats taken. "+missing+(missing===1?" more player":" more players")+" needed. ":"")+readyN+" of "+t.total+" ready.");
      // once every seat is taken, the ready check counts down
      show("readyTimer",t.readyLeft!==null&&t.readyLeft!==undefined);
      if(t.readyLeft!==null&&t.readyLeft!==undefined)set("readyTimer",(seat&&!seat.ready?"Press Ready within ":"Players not ready in ")+t.readyLeft+" s"+(seat&&!seat.ready?" or you lose your seat.":" lose their seat."));
      show("tvNotice",Boolean(t.notice));if(t.notice)set("tvNotice",t.notice);
    }else show("tvNotice",false);
    show("ready",t.phase==="open"&&seat&&!seat.ready);
    show("leave",t.phase==="open");
    // where the match is, for the step bar and the badge
    const step=t.phase==="open"?"lobby":["complete","error"].includes(t.phase)?"result":"match";
    const order=["lobby","match","result"];
    for(const li of [...by("steps").children,...by("stSteps").children]){
      const s=li.dataset.step;
      li.classList.toggle("current",s===step);li.classList.toggle("done",order.indexOf(s)<order.indexOf(step)||(step==="result"&&s==="result"&&t.phase==="complete"));
    }
    const badge={open:["Waiting",""],waiting:["In queue",""],playing:["Live","live"],complete:["Finished","ok"],error:["Stopped","bad"]}[t.phase]||["",""];
    // while seats fill, the step bar and the panel heading already say "waiting"
    const only=t.matches?.length===1?t.matches[0]:null;
    set("tvBadge",badge[0]+(only?scoreNow(only):""));by("tvBadge").className="badge "+badge[1];show("tvBadge",t.phase!=="open");
    by("ready").disabled=by("leave").disabled=busy;
    const active=["waiting","playing","complete","error"].includes(t.phase);
    show("matchBox",active);
    // in a one-server bracket everyone joins the same server right away (spectators watch until their match)
    const address=cur?.address||t.server?.address,connectable=t.phase==="playing"&&validAddress(address);
    show("connection",connectable);
    // time to join is short, so the server goes above the wheel once it has landed
    by("tableView").classList.toggle("join",connectable&&spin&&!t.out&&by("stage").classList.contains("landed"));
    if(connectable){
      set("ip","connect "+address);
      if(state.mode==="mock"){by("connect").href="#";set("connect","Connect (demo)");}
      else{by("connect").href="steam://connect/"+address;set("connect","Connect with Steam");}
    }else set("copyFeedback","");
    show("resultBox",t.phase==="complete"&&Boolean(t.result));
    if(t.phase==="complete"&&t.result){
      const r=t.result,won=r.won;
      by("resultBox").className="card panel result"+(won?" win":"");
      set("resultBadge",won?"You won":"Match finished");by("resultBadge").className="badge "+(won?"ok":"");
      set("resultTitle",won?"You won the "+(t.bracket?"tournament":"match"):r.split?"Nobody joined the server":r.winners.join(", ")+" won");
      set("resultAmount",r.split?(r.paid?"The prize was split. +"+money(r.each)+" added to your balance":"The prize was split between the finalists"):won?"+"+money(r.each)+" added to your balance"+(t.kind==="spin"&&t.wheel?.result?" ("+times(t.wheel.result.times)+" on the wheel)":""):seat?"Your "+money(t.stake)+" entry went to the winner":"");
      set("resultScore",r.score||"—");
      set("resultFormat",modeName(t.kind,t.format));
      set("resultRef",t.id.slice(0,8).toUpperCase());
    }
    show("dismiss",["complete","error"].includes(t.phase));
    show("cancel",Boolean(t.canCancel));
    by("dismiss").disabled=by("cancel").disabled=busy;
    show("sim",state.mode==="mock"&&cur?.state==="live");
    by("sim").querySelectorAll("button").forEach(b=>{
      b.disabled=busy;
      const side=cur?.teams?.[Number(b.dataset.team)];
      b.textContent=(side?side.map(p=>p.label).join(" + "):"Side")+" wins";
    });
  }
  const MATCH_STATE={queued:"In queue",waiting:"Waiting",starting:"Starting",live:"Live",done:"Finished"};
  function renderBracket(t){
    const list=t.matches||[];
    show("bracketCard",t.bracket&&list.length>0);
    if(!t.bracket)return;
    const rows=list.map(m=>{
      const li=el("li",undefined,"bm"+(m.mine?" mine":"")+" "+m.state);
      li.append(el("span",m.label,"bm-label"));
      const vs=el("span",undefined,"bm-vs");
      m.teams.forEach((side,i)=>{
        if(i)vs.append(el("span","vs","bm-x"));
        vs.append(el("span",side.map(p=>p.label).join(" + "),"bm-side"+(m.winnerTeam===i?" won":"")+(side.some(p=>p.me)?" me":"")));
      });
      li.append(vs,el("span",(m.state==="queued"&&m.queuePos?"Queue "+m.queuePos:MATCH_STATE[m.state])+scoreNow(m)+(m.nobody?", no show":m.forfeit?", forfeit":m.score?", "+m.score:""),"bm-state"));
      return li;
    });
    if(!list.some(m=>m.label==="Final")){
      const li=el("li",undefined,"bm pending");li.append(el("span","Final","bm-label"),el("span","Semifinal winners","bm-vs muted"),el("span","Waiting","bm-state"));rows.push(li);
    }
    by("bracket").replaceChildren(...rows);
  }
  function validAddress(a){
    return typeof a==="string"&&/^(?:[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?|\[[a-fA-F0-9:]+\]):\d{1,5}$/.test(a);
  }

  /* ---------- render ---------- */
  let firstRender=true,lastPhase=null;
  // the viewer's last click that changes their seat, so its result is not announced as news
  let ownUntil=0;
  function render(){
    if(!state){set("error",pollError);show("error",Boolean(pollError));return;}
    const me=state.me;
    set("mode",state.wallet?(state.wallet.testnet?"Testnet SD":"SD"):state.mode==="mock"?"Simulation":"Test SD");show("account",Boolean(me));
    show("walletLink",Boolean(me&&state.wallet));by("walletLink").href=state.wallet?.own?"/wallet":"#/wallet";const testSd=!state.wallet||state.wallet.testnet;for(const n of document.querySelectorAll(".sd-test,.sd-live"))n.hidden=n.className==="sd-test"?!testSd:testSd;show("withdrawLink",Boolean(me&&state.wallet?.withdraw));show("adminLink",Boolean(me?.host));show("deposit",Boolean(me));
    show("faceitBox",Boolean(me&&state.faceit&&me.faceitStatus));
    if(me&&state.faceit)set("faceitValue",me.faceit?"Level "+me.faceit.level+(me.faceit.elo?" · "+me.faceit.elo+" ELO":""):"Not linked");
    // the FACEIT level next to the balance, for everyone signed in
    const lvTop=by("lvTop");show("lvTop",Boolean(me?.faceit));
    if(me?.faceit){lvTop.className="lvl-top "+lvlStep(me.faceit.level);set("lvTopN",me.faceit.level);lvTop.title="FACEIT level "+me.faceit.level+(me.faceit.elo?", "+me.faceit.elo+" ELO":"");}
    renderFlag(me);
    show("balanceBox",Boolean(me));show("loginTop",!me);if(!me)closeMenu();
    if(me){set("balance",money(me.balance));show("balanceBonus",me.bonus>0);set("balanceBonus","+"+money(me.bonus||0).slice(1)+" bonus");set("meName",me.name||"Player");by("meAvatar").replaceWith(Object.assign(avatarNode(me.name||"S",me.avatar),{id:"meAvatar"}));}
    set("partyBtnText",me&&state.party?"Party · "+state.party.members.length+"/"+state.party.max:"Party");
    if(pendingParty){const code=pendingParty;pendingParty=null;if(me)try{localStorage.removeItem("partyInvite");}catch{}openParty(code);}
    if(partyBox.open)renderParty();
    renderChallenges();renderFriends();
    show("friendsCount",Boolean(me?.friendAsks));set("friendsCount",me?.friendAsks||"");set("friendsMenu","Friends"+(me?.friendAsks?" ("+me.friendAsks+")":""));
    if(reviewBox.open)renderReview();
    const t=state.table,route=routeName();
    syncTableHash(t,route);
    for(const link of document.querySelectorAll("[data-route]")){
      if(link.dataset.route===route)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");
      if(link.closest("#menu"))link.classList.toggle("selected",link.dataset.route===route);
    }
    const play=route==="play";
    show("home",play&&!t);show("tableView",play&&Boolean(t));
    show("matchesView",Boolean(me)&&route==="matches");show("profileView",Boolean(me)&&route==="profile");show("signinView",!me&&!play&&!["leaderboard","promotions","packs"].includes(route));show("packView",route==="packs");show("skinsView",Boolean(me)&&route==="skins");show("walletView",Boolean(me)&&route==="wallet");show("leaderboardView",route==="leaderboard");show("promotionsView",route==="promotions");
    if(play){
      renderOdds();
      if(t)renderTable(t);else{renderInvite(t);renderPlay();renderQuick();renderLists();renderFeed();loadXBoard();renderBannerWheel();}
    }else if(route==="leaderboard"){renderLeaderboard();loadLeaderboard();
    }else if(route==="promotions"){window.spinPromos?.show(Boolean(me));
    }else if(me&&["profile","matches"].includes(route)){renderAccount(route);loadProfile();}
    window.spinDeposit?.follow(Boolean(me&&state.wallet));
    window.spinWallet?.show(route==="wallet"?me:null,Boolean(state.wallet?.withdraw)&&!state.wallet.own);
    window.spinPacks?.show(route,me?.key);
    // a match that just ended changes the profile
    if(t?.phase==="complete"&&lastPhase!=="complete")profileAt=0;
    lastPhase=t?.phase;
    firstRender=false;
    const err=actionError||pollError;show("error",Boolean(err));if(err)set("error",err);
  }
  // The server answers "304 Not Modified" while nothing has changed.
  let etag="",failures=0;
  window.spinRefresh=()=>read();
  async function read(){
    if(refreshing)return;refreshing=true;
    try{
      const r=await fetch("/api/state",{credentials:"same-origin",cache:"no-store",headers:etag?{"If-None-Match":etag}:{}});
      if(r.status===304){pollError="";failures=0;return;}
      if(!r.ok)throw new Error();
      const data=await r.json();if(!data||!Array.isArray(data.tables))throw new Error();
      state=data;pollError="";failures=0;
      const lost=window.spinAlerts?.update(state,Date.now()<ownUntil);if(lost)actionError=lost;
      etag=r.headers.get("ETag")||"";
      window.spinClips?.set(state.clips);
      if(friendsBox.open)loadFriends();
    }catch{failures++;pollError=state?"Connection interrupted. Retrying…":"Cannot reach the server. Retrying…";}
    finally{refreshing=false;render();}
  }
  async function act(route,payload){
    if(busy)return;busy=true;actionError="";ownUntil=Date.now()+5000;render();
    try{
      const options={method:"POST",credentials:"same-origin",headers:{"X-Spin-Action":"1"}};
      if(payload!==undefined){options.headers["Content-Type"]="application/json";options.body=JSON.stringify(payload);}
      const r=await fetch("/api/"+route,options);
      if(!r.ok){
        const data=await r.json().catch(()=>null);
        if(r.status===401)throw new Error("Please sign in with Steam again.");
        throw new Error(typeof data?.error==="string"&&data.error.length<200?data.error:"That did not work. Try again.");
      }
      if(["tables","join","play"].includes(route))window.scrollTo({top:0,behavior:"smooth"});
    }catch(e){actionError=e.message;}
    finally{busy=false;await read();}
  }

  by("ready").addEventListener("click",()=>act("ready"));
  by("leave").addEventListener("click",()=>act("leave"));
  function backToTables(){
    const t=state?.table;if(!t)return;
    if(t.phase==="open")act("leave");
    else if(["complete","error"].includes(t.phase))act("dismiss");
    else{
      // a running match cannot be left: put the table back in the address bar
      if(hashTable()!==t.id)history.pushState(null,"","#/table/"+t.id);
      actionError="The match is in progress. You can return to the list when it ends.";render();
    }
  }
  by("back").addEventListener("click",backToTables);
  by("stBack").addEventListener("click",backToTables);
  async function copyTableLink(out,done){
    const t=state?.table;if(!t)return;
    const link=location.origin+"/#/table/"+t.id;
    try{await navigator.clipboard.writeText(link);set(out,done);}
    catch{set(out,link);}
  }
  by("shareTable").addEventListener("click",()=>copyTableLink("shareFeedback","Link copied. Anyone with it can join this match."));
  by("inviteCopy").addEventListener("click",()=>copyTableLink("inviteNote","Link copied."));
  by("inviteShare").addEventListener("click",()=>{const t=state?.table;if(t)navigator.share({title:"SpinCounter",text:"1v1 me for "+t.stake+" SD on SpinCounter",url:location.origin+"/#/table/"+t.id}).catch(()=>{});});
  by("stCopy").addEventListener("click",()=>copyTableLink("stCopied","Copied"));
  by("stReady").addEventListener("click",()=>act("ready"));
  by("stLeave").addEventListener("click",()=>act("leave"));
  by("dismiss").addEventListener("click",()=>act("dismiss"));
  by("cancel").addEventListener("click",()=>{if(confirm("Cancel the match? The server stops and everyone gets their entry back."))act("cancel");});
  by("logout").addEventListener("click",()=>act("logout"));
  by("sim").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>act("mock-result",{team:Number(b.dataset.team)})));
  by("connect").addEventListener("click",e=>{if(state?.mode!=="mock")return;e.preventDefault();set("copyFeedback","Simulation: Steam was not opened.");});
  by("copy").addEventListener("click",async()=>{
    const a=state?.table?.current?.address||state?.table?.server?.address;if(!validAddress(a))return;
    try{await navigator.clipboard.writeText("connect "+a);set("copyFeedback","Copied: connect "+a+". Open the console (~) in CS2 and paste it.");}catch{set("copyFeedback","Could not copy. Select the text and copy it yourself.");}
  });
  by("pfLogout").addEventListener("click",async()=>{await act("logout");profile=null;location.hash="#/";});
  window.addEventListener("hashchange",e=>{
    if(takePartyHash()){render();return;}
    if(takePlayerHash())return;
    // Back (or Play) from a table returns to the tables. A seat is only given up after a yes.
    const t=state?.table,from=new URL(e.oldURL).hash;
    if(t&&routeName()==="play"&&hashTable()!==t.id&&from==="#/table/"+t.id){
      if(t.phase==="open"&&!confirm("Leave this match? Your entry comes back."))history.pushState(null,"","#/table/"+t.id);
      else backToTables();
      return;
    }
    actionError="";window.scrollTo(0,0);render();
  });
  /* ---------- the shell: menu, account bar, search and short notes ---------- */
  const body=document.body,phone=matchMedia("(max-width:900px)"),laptop=matchMedia("(max-width:1200px)");
  const ICONS={
    tables:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    skin:"M3 8h15l3 3-3 2h-7l-2 6H5l1-6H3z",
    promo:"M3 10l17-6v16L3 14z M6 15l2 6h4l-2-5 M15 6v12",
    cup:"M6 3h12v6a6 6 0 01-12 0z M6 5H2v2q0 5 5 5 M18 5h4v2q0 5-5 5 M12 15v5 M7 21h10",
    gift:"M4 12v9h16v-9 M2 8h20v4H2z M12 8v13 M12 8Q11 2 7 2C3 2 4 8 9 8 M12 8q1-6 5-6c4 0 3 6-2 6",
    spin:"M12 3a9 9 0 110 18 9 9 0 010-18z M12 0v7m0 10v7M0 12h7m10 0h7M11 12h2",
    duel:"M3 3l4 1 12 12-3 3L4 7z M14 21l7-7m-3 4 4 4 M14 8l4-4 4-1-1 4-4 4 M3 14l7 7m-4-3-4 4m4-6 3-3",
    team:"M12 5a3 3 0 110 6 3 3 0 010-6M6 20v-2a6 4 0 0112 0v2 M5 5a3 3 0 000 6m14-6a3 3 0 010 6 M5 14q-4 0-4 5m18-5q4 0 4 5",
    help:"M12 2a10 10 0 110 20 10 10 0 010-20 M9 9a3 3 0 116 0c0 3-3 2-3 5 M12 17v.3",
    shield:"M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8 11l3 3 5-5",
    fold:"M3 4h18v16H3z M9 4v16 M16 9l-3 3 3 3",hamb:"M3 5h18M3 12h18M3 19h18",plus:"M4 12h16M12 4v16"
  };
  for(const n of document.querySelectorAll("[data-icon]"))n.insertAdjacentHTML("afterbegin",'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+ICONS[n.dataset.icon]+'"/></svg>');
  // A note that needs no page of its own.
  const infoBox=by("info");
  function info(title,text){set("infoTitle",title);set("infoText",text);infoBox.showModal();}
  by("infoClose").addEventListener("click",()=>infoBox.close());
  infoBox.addEventListener("click",e=>{if(e.target===infoBox)infoBox.close();});
  // Phones and tablets: the menu slides in over the page.
  function drawer(on){
    body.classList.toggle("drawer",on);show("shade",on);
    by("canvas").inert=on;
    window.spinClips?.refresh();
    by("tabMenu").setAttribute("aria-expanded",String(on));
    if(on)document.querySelector("#menu .fold").focus();
  }
  // Desktop: the menu folds to icons, and stays folded on the next visit.
  // Small laptops start folded every time: opening it there is for this visit only.
  function startFold(){
    let saved="";try{saved=localStorage.getItem("menu");}catch{}
    body.classList.toggle("compact",laptop.matches||saved==="compact");
    updateFold();
  }
  function updateFold(){
    const label=phone.matches?"Close menu":body.classList.contains("compact")?"Expand menu":"Collapse menu";
    const fold=document.querySelector("#menu .fold");
    fold.querySelector("span").textContent=phone.matches?"Close menu":"Collapse menu";
    fold.setAttribute("aria-label",label);fold.title=label;
    // folded, the icons have no names next to them
    for(const n of document.querySelectorAll("#menu nav>*"))if(n.dataset.icon)n.title=!phone.matches&&body.classList.contains("compact")?n.firstElementChild.nextSibling.data.trim():"";
  }
  startFold();
  document.querySelector("#menu .fold").addEventListener("click",()=>{
    if(phone.matches){drawer(false);by("tabMenu").focus();return;}
    const compact=body.classList.toggle("compact");
    if(!laptop.matches)try{localStorage.setItem("menu",compact?"compact":"open");}catch{}
    updateFold();
  });
  by("tabMenu").addEventListener("click",()=>drawer(!body.classList.contains("drawer")));
  by("shade").addEventListener("click",()=>drawer(false));
  // Phones: the bottom bar slides away while you scroll down and comes back
  // as soon as you scroll up or stop scrolling.
  let lastY=scrollY,barTimer=0;
  addEventListener("scroll",()=>{
    if(!phone.matches)return;
    const y=Math.max(0,scrollY),bar=by("tabbar");
    if(y>lastY+6){if(y>60)bar.classList.add("away");lastY=y;}
    else if(y<lastY-6){bar.classList.remove("away");lastY=y;}
    clearTimeout(barTimer);barTimer=setTimeout(()=>bar.classList.remove("away"),350);
  },{passive:true});
  phone.addEventListener("change",()=>{drawer(false);updateFold();});
  laptop.addEventListener("change",startFold);
  // The account menu under the avatar.
  function closeMenu(){if(by("meMenu").hidden)return;show("meMenu",false);by("meBtn").setAttribute("aria-expanded","false");}
  by("meBtn").addEventListener("click",e=>{e.stopPropagation();const open=by("meMenu").hidden;show("meMenu",open);by("meBtn").setAttribute("aria-expanded",String(open));});
  document.addEventListener("keydown",e=>{
    if(e.key!=="Escape")return;
    if(!by("meMenu").hidden){closeMenu();by("meBtn").focus();}
    if(body.classList.contains("drawer")){drawer(false);by("tabMenu").focus();}
  });
  by("logout").addEventListener("click",()=>{closeMenu();act("logout");});
  // Deposits open with the wallet; until then the button says so.
  by("deposit").addEventListener("click",e=>{
    if(state?.wallet)return;
    e.preventDefault();
    info("Top Up","Top ups are not open yet. SpinCounter runs on test SD (SpinDollar) for now, and they have no cash value.");
  });
  // Go to the lobby (from any page), then do something there once it is drawn.
  function toLobby(then){
    if(routeName()!=="play"||hashTable()){location.hash="#/";setTimeout(then,60);}else then();
  }
  const ACTIONS={
    daily(){window.spinDaily?.open();},
    help(){toLobby(()=>by("faq").scrollIntoView({behavior:"smooth"}));},
    safer(){info("Responsible play","18+ only. Set a time and a spending limit before you play, and never chase losses."+(!state?.wallet||state.wallet.testnet?"\n\nSpinCounter runs on test SD (SpinDollar), which have no cash value.":""));},
    reset(){by("search").value="";kindFilter="all";render();}
  };
  document.addEventListener("click",e=>{
    if(!by("meMenu").hidden&&!e.target.closest("#meMenu"))closeMenu();
    const n=e.target.closest("button,a");if(!n)return;
    const d=n.dataset;
    if(n.closest("#menu")&&!n.matches(".fold")&&phone.matches)drawer(false);
    if(n.closest("#meMenu"))closeMenu();
    if(d.player){openPlayer(d.player);return;}
    if(d.action&&ACTIONS[d.action]){ACTIONS[d.action]();return;}
    if(!state)return;
    if(d.mode!==undefined&&n.closest("#config")){const i=Number(d.mode);if(modeOn(i)){[pick.kind,pick.format]=MODES[i];render();}return;}
    if(d.sideMode!==undefined){
      // a mode in the menu: choose it and show only its matches
      const i=Number(d.sideMode);if(!modeOn(i))return;
      [pick.kind,pick.format]=MODES[i];kindFilter=MODE_TAB[i];
      toLobby(()=>{render();by("config").scrollIntoView({block:"nearest",behavior:"smooth"});});
      return;
    }
    if(d.map!==undefined&&n.closest("#mapPick")){pick.map=d.map;render();return;}
    if(d.filter!==undefined){kindFilter=d.filter;render();}
  });
  by("qPlay").addEventListener("click",()=>openReview({play:true}));
  by("quickPlay").addEventListener("click",()=>{if(state)openQuick();});
  // the mode cards play their clip on hover too
  document.querySelectorAll("#config .modes [data-mode]").forEach(b=>window.spinClips?.attach(b,["mode-spincounter","mode-1v1","mode-5v5"][Number(b.dataset.mode)]));
  // Search narrows the open matches; Enter jumps to them.
  by("search").addEventListener("input",()=>{if(routeName()==="play"&&!state?.table)renderLists();});
  by("search").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();toLobby(()=>{render();by("matches").scrollIntoView({behavior:"smooth"});});}});

  // A hidden tab is only refreshed for alerts: while the viewer sits at a table that is not over, and every 15s for a
  // challenge when the viewer has friends. A seated player is
  // refreshed every 2s, the list every 4s, with jitter so browsers do not arrive together, and backing off on errors.
  let nextRead=0;
  function poll(){
    if(Date.now()<nextRead)return;
    const sits=Boolean(state)&&seated();
    const wait=Math.min(30000,(state?.table?2000:document.hidden?15000:4000)*2**Math.min(failures,4));
    nextRead=Date.now()+wait*(0.85+Math.random()*0.3);
    if(!document.hidden||((sits||state?.me?.friends)&&window.spinAlerts?.wanted()))read();
  }
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){nextRead=0;poll();}});
  read().then(()=>{if(state){takeReturn();takePlayerHash();}nextRead=Date.now()+2000;if(window.spinAlerts)window.spinAlerts.ticker(poll);else setInterval(poll,500);});
})();
