import {net,CHECK,SETUP} from './parts.mjs';

export default {
 name:'English',
 ui:{
  play:'Play',packs:'Skin packs',learn:'Learn',language:'Language',menu:'Pages',trail:'You are here',home:'Home',open:'Open the lobby',
  chance:'chance',otherPacks:'Other packs',wheelCols:['The wheel lands on','Chance','Prize with a 10 SD entry'],
  testing:'SpinCounter is in testing: SD have no cash value and no payments are processed.',
  legal:'18+. Set a limit before you play. SpinCounter is not affiliated with Valve, Steam or FACEIT.',
 },
 packNav:name=>name+' pack',
 packAlt:name=>name+' skin pack for CS2',
 wear:{},rarity:{},
 packAbout:{
  tiger:'Tiger stripes on everything, from a cheap rifle to a Flip Knife with the Tiger Tooth finish. It is one of the two cheapest packs and the only one at this price with a knife inside.',
  breach:'Seven AK-47 skins and nothing else. If you only ever buy one rifle, this is the pack for it: Vulcan and Asiimov at the top, Redline in the middle and Slate and Safety Net below.',
  blaze:'Flames, embers and heat. The classic Desert Eagle Blaze shares the pack with two fiery AWP skins, a Galil AR Amber Fade and more.',
  dragon:'Dragons across seven weapons, from the SSG 08 Dragonfire to a Zeus x27. It also holds the M4A4 Dragon King and the Glock-18 Dragon Tattoo.',
  phantom:'The glove pack. Five of the seven items are gloves: Sport, Driver and Hydra. The other two are an AK-47 Phantom Disruptor and an SG 553 Ultraviolet.',
  eagle:'Gold and old patterns. The AK-47 Gold Arabesque shares the pack with four knives in the Lore finish and the Desert Eagle Golden Koi. It is the most expensive pack on the site.',
 },
 pack:(f,about,k)=>({
  title:`${f.name} Pack: CS2 Skins, Prices and Chances | SpinCounter`,
  desc:`What is inside the ${f.name} pack: ${f.count} CS2 skins led by the ${f.first.gun} ${f.first.skin}, with the price and the real chance of each one. ${f.price} SD to open.`,
  h1:`${f.name} pack`,lead:about,cta:'Open this pack',inside:`What is inside the ${f.name} pack`,
  html:`<h2>Is the ${f.name} pack worth opening?</h2>
<p>It costs ${f.price} SD and gives back ${f.back}% of that on average, like every pack on SpinCounter. ${f.above?`The best skin is worth ${f.best} SD right now, and the chance to get a skin worth at least the price of the pack is ${f.above}. So most openings give less than they cost, and a few give a lot more.`:'Prices are being updated, so the chances are shown again in a few minutes.'}</p>
<p>Prices come from the CSBoard market and move during the day. The chances move with them, which keeps the average the same. If either one changes while you are looking at the pack, the opening is refused and you pay nothing.</p>
<h2>What can you do with the skin?</h2>
<p>Sell it for SD at once, at the value it had when you got it, or keep it in My skins. ${k.a('packs','See how packs work')} or ${k.a('fair','check that an opening was fair')}.</p>`,
 }),
 pages:{
  home:{
   nav:'Home',alt:'CS2 agent in tactical gear',
   title:'SpinCounter: CS2 1v1, 5v5 and Bracket Matches',
   desc:'Play CS2 for a prize: 1v1 duels, 5v5 matches and four player brackets with a prize wheel. Sign in with Steam, choose an entry and join the server.',
   about:['CS2 matches with an entry and a prize','SpinCounter is a lobby for Counter-Strike 2. Players pay the same entry, meet on a game server and the winner takes the prize. Choose a 1v1 duel, a 5v5 with your team or a four player bracket where a wheel sets the prize.','The server starts by itself, the result comes straight from it, and every spin and every pack can be checked afterwards.'],
  },
  duel:{
   nav:'CS2 1v1',card:'2 players, one duel, the winner takes the prize',alt:'CS2 agent ready for a 1v1 duel',
   title:'CS2 1v1 Duels: Play Online for a Prize | SpinCounter',
   desc:'Play CS2 1v1 against another player or a friend. Both pay the same entry, the server starts by itself and the winner takes the prize. See rules and examples.',
   h1:'CS2 1v1 duels',
   lead:'Two players, one aim map, the same rifle. Both pay the same entry and the winner takes the prize. You need no server, no commands and no admin.',
   html:({a,faq,table,d})=>`<h2>How a 1v1 works</h2>
<ol><li>Sign in with Steam and open a 1v1 table, or join one that is waiting.</li><li>Choose the entry, from ${d.min} to ${d.max} SD. It is held as soon as you sit down.</li><li>When both seats are taken, press Ready. A CS2 server is prepared for you.</li><li>Press Connect with Steam and play. The result comes from the server, so nobody has to report a score.</li></ol>
<h2>Rules on the server</h2>
<ul><li>Both players start every round with an AK-47, kevlar and a helmet.</li><li>Freeze time is 2 seconds, so rounds follow each other fast.</li><li>A match is up to 16 rounds. The first player to win 9 takes it, and a tie goes to overtime.</li><li>1v1 has its own map. There are no guns lying on the floor.</li></ul>
<h2>What the winner gets</h2>
<p>The two entries make the pot. SpinCounter keeps ${d.cut}% and the winner takes the rest.</p>
${table(['Entry each','Pot','Winner takes'],[10,20,50,100].map(n=>[n+' SD',n*2+' SD',net(n*2,d)+' SD']))}
<h2>Fair opponents</h2>
<p>Whoever opens a table can let in only some FACEIT levels, for example 4 to 7. SpinCounter also compares each player's FACEIT stats with the average of their level, so strong players on fresh accounts stand out. If you are not sure what your level means, read ${a('faceit','FACEIT levels in CS2')}.</p>
<h2>Play 1v1 against a friend</h2>
<p>Press Challenge a friend, choose the entry, then pick a friend or send a link on Discord or Steam. The match is private: a friend you pick is the only one who can join, and with a link it is the first player who opens it. If you want to play on your own server without an entry, here is ${a('friend','how to set up a 1v1 in CS2')}.</p>
<h2>Questions</h2>
${faq([
 ['What if my opponent never joins?','You each have 5 minutes to join the server. A player who does not come forfeits and the other one wins. If neither comes, both entries go back.'],
 ['Can I leave before the match starts?','Yes. If you leave the table before the match starts, your entry comes back.'],
 ['Do I need to install anything?','No. You only need CS2 and a Steam account. The server address opens the game by itself.'],
 ['Can I choose the map?',`Not in 1v1. It always plays on its own map with its own rules. In ${a('team','5v5')} the player who opens the match chooses the map.`],
])}`,
  },
  team:{
   nav:'CS2 5v5',card:'10 players, two teams, the host picks the map',alt:'CS2 agent from a 5v5 team',
   title:'CS2 5v5 Matches: Play With Your Team | SpinCounter',
   desc:'Open a CS2 5v5 match, choose the map and the FACEIT level range, and bring a party of up to five. The winning team shares the prize. See rules and examples.',
   h1:'CS2 5v5 matches',
   lead:'Ten players, two teams and a map chosen by the player who opens the match. Come alone or bring a party of up to five.',
   html:({a,faq,table,d})=>`<h2>How a 5v5 works</h2>
<ol><li>Open a table, pick the map and set the entry from ${d.min} to ${d.max} SD.</li><li>Invite your party. A party is up to five players and sits on the same team.</li><li>When all ten seats are taken, everyone presses Ready and the server is prepared.</li><li>Join with one click. The winning team shares the prize.</li></ol>
<h2>Maps and rules</h2>
<p>You can choose from official maps such as Dust II, Mirage, Inferno, Nuke, Ancient and Anubis. A match is up to 24 rounds, so the first team to win 13 takes it.</p>
<h2>What each winner gets</h2>
<p>Ten entries make the pot. SpinCounter keeps ${d.cut}% and the five winners share the rest equally.</p>
${table(['Entry each','Pot','Each winner takes'],[10,20,50].map(n=>[n+' SD',n*10+' SD',Math.floor(net(n*10,d)/5)+' SD']))}
<h2>Who pays the entry</h2>
<p>In a party each player can pay their own entry, or the leader can pay for everyone.</p>
<h2>Questions</h2>
${faq([
 ['Can I play 5v5 alone?','Yes. Take any free seat and you play with the others on that side.'],
 ['Can I limit who joins?',`Yes. The player who opens the match can set a range of FACEIT levels. See ${a('faceit','what each FACEIT level means')}.`],
 ['What if someone does not show up?','The player who opened the match can cancel it until the first round starts, and every entry goes back.'],
 ['Is there something smaller than 5v5?',`Yes: a ${a('duel','1v1 duel')} for two players and a ${a('bracket','bracket')} for four.`],
])}`,
  },
  bracket:{
   nav:'4 player bracket',card:'4 players, two semifinals, a final and a prize wheel',alt:'CS2 agent of the SpinCounter bracket',
   title:'CS2 Bracket for 4 With a Prize Wheel | SpinCounter',
   desc:'Four players, two 1v1 semifinals and a final in CS2. A wheel sets the prize before the first round, and every chance is listed. See how it works.',
   h1:'Four player CS2 bracket with a prize wheel',
   lead:'This is the mode SpinCounter is named after. Four players, two semifinals and a final, and a wheel that decides what they play for.',
   html:({a,faq,wheel,d})=>`<h2>How it works</h2>
<ol><li>Four players pay the same entry and press Ready.</li><li>The wheel spins once. It lands on a multiple of the entry, and that is the prize.</li><li>Two semifinals are played 1v1, then the two winners meet in the final.</li><li>The winner of the final takes the whole prize.</li></ol>
<p>Every match is first to ${d.first} rounds, without halftime or overtime, on SpinCounter's own map.</p>
<h2>The wheel and its chances</h2>
${wheel}
<p>The four entries together are worth 4x. On average the wheel pays back ${d.back}% of them, and the rest is SpinCounter's share. The odds you see when you sit down stay the same for that match.</p>
<h2>Can the wheel be rigged?</h2>
<p>The result is fixed before anyone sits down. When the match opens, you see the fingerprint of a secret seed. After the spin you see the seed itself and can repeat the calculation. ${a('fair','Here is how to check it')}.</p>
<h2>Questions</h2>
${faq([
 ['What if a player does not join?','They forfeit and the opponent goes on. You have 5 minutes to join for your first match and 2 minutes for a later one.'],
 ['What if I lose the connection?','You have 90 seconds to come back, and 3 minutes in total per match. The match waits for you.'],
 ['Can I leave after a small spin?','You can stop playing, but the entry stays in the match. Otherwise players would only stay for the big prizes and the odds would be wrong.'],
 ['Do I play all my matches on one server?','The bracket is made for one server: while two players are in their match, the others can watch.'],
])}`,
  },
  how:{
   nav:'How to play',alt:'CS2 agent',
   title:'How to Play on SpinCounter: CS2 Step by Step',
   desc:'From signing in with Steam to joining the CS2 server: how entries, tables, the Ready check, prizes and refunds work on SpinCounter, step by step.',
   h1:'How to play on SpinCounter',
   lead:'You need a Steam account and Counter-Strike 2. Everything else happens in the browser.',
   html:({a,faq,d})=>`<h2>1. Sign in with Steam</h2>
<p>You sign in on Steam's own page. SpinCounter receives your public Steam ID, name and picture, never your password.</p>
<h2>2. Get your SD</h2>
<p>SD, short for SpinDollar, is the money you play with. ${d.test?`While SpinCounter is in testing it has no cash value, and every new player starts with ${d.start.toLocaleString('en-US')} SD.`:'Your balance is always shown at the top of the lobby.'}</p>
<h2>3. Choose a mode</h2>
<ul><li>${a('duel','1v1')}: two players, one duel.</li><li>${a('team','5v5')}: two teams, and the host picks the map.</li><li>${a('bracket','Bracket')}: four players, two semifinals and a final, with a prize set by the wheel.</li></ul>
<p>Quick Play puts you at the table that is closest to starting. You can also create your own and set the entry and the FACEIT levels you accept.</p>
<h2>4. Press Ready</h2>
<p>When the table is full, everyone confirms. The page plays a sound and the tab shows the time left, so you can look at something else while you wait.</p>
<h2>5. Join the server</h2>
<p>The match room shows the server. Press Connect with Steam, or copy the address and paste it into the CS2 console, which opens with the ~ key.</p>
<h2>6. Get the prize</h2>
<p>The game server reports the result, and the prize is added to your balance.</p>
<h2>Questions</h2>
${faq([
 ['When do I get my entry back?','If you leave before the match starts, if the server fails to start, or if the match is cancelled.'],
 ['What is smurfing and what happens to smurfs?','Smurfing is playing on an account below your real level. We compare FACEIT stats with the average of each level. Flagged accounts see a warning, and a flagged account that keeps winning is banned.'],
 ['What can other players see about me?','Your Steam name and picture, your FACEIT level, your wins and your last ten results. Not your Steam ID and not your balance.'],
 ['Can I play on a phone?','You can open packs and follow a match on a phone. To play the match you need CS2 on a computer.'],
])}`,
  },
  fair:{
   nav:'Provably fair',alt:'CS2 agent in a protective suit',
   title:'Provably Fair CS2: Check Spins and Packs | SpinCounter',
   desc:'What provably fair means and how to check a wheel spin or a CS2 skin pack yourself: the seed, its SHA-256 fingerprint and a short script for your browser.',
   h1:'Provably fair: check every spin and every pack',
   lead:'You do not have to trust us. The result is locked before you play, and afterwards you get everything you need to repeat the calculation.',
   html:({a,faq,table,d})=>`<h2>How it works in three steps</h2>
<ol><li><b>Before:</b> the server picks a secret seed and shows its SHA-256 fingerprint. The fingerprint says nothing about the result, but the seed can no longer be changed without it showing.</li><li><b>The result:</b> it is calculated from the seed and the name of the match or the pack.</li><li><b>After:</b> the seed itself is shown. You check that it gives the same fingerprint, then repeat the calculation.</li></ol>
<h2>The calculation</h2>
<p>Take HMAC-SHA256 with the seed as the key and the id as the message. Read the first 6 bytes as one number and divide by the size. The remainder is the result.</p>
${table(['','Id','Size'],[['Wheel','the match id from its link','10,000'],['Pack','the name of the pack, such as tiger','100,000']])}
<p>Then count down the list of chances until you reach that number. On the wheel, a chance of 80% covers 0 to 7,999.</p>
<h2>Check it in your browser</h2>
<p>Open the browser console on any https page, paste this and put in your own seed and id:</p>
<pre><code>${CHECK}</code></pre>
<p>For a wheel spin, use the match id and set the size to 10000.</p>
<h2>What provably fair does not mean</h2>
<p>It proves that nobody changed the result. It does not mean you come out ahead. The wheel pays back ${d.back}% of the entries on average and a pack gives back ${d.packBack}% of its price. The rest is the share of the site, and ${a('bracket','every chance is listed')} before you play.</p>
<h2>Questions</h2>
${faq([
 ['Can you change the seed after I join?','No. You already have its fingerprint. A different seed would give a different fingerprint.'],
 ['Why is the seed secret at first?','Anyone who knew it could work out the result before paying.'],
 ['Can I guess the seed from the fingerprint?','No. SHA-256 only works in one direction, and a seed is 32 random bytes.'],
])}`,
  },
  packs:{
   nav:'Skin packs',alt:'Dragon skin pack for CS2',
   title:'CS2 Skin Packs With Real Chances | SpinCounter',
   desc:'CS2 skin packs work like cases, but every skin, price and chance is listed before you open. Six packs with knives, gloves and rifles. See what is inside.',
   h1:'CS2 skin packs with every chance listed',
   lead:'A pack works like a CS2 case: pay, open, get one skin. The difference is that you see every skin, its price and its chance first.',
   html:({a,faq,packs,d})=>`<h2>Choose a pack</h2>
${packs}
<h2>How the chances are set</h2>
<p>Each skin is worth what it sells for on the CSBoard market. The chances follow from those prices, so that a pack gives back ${d.packBack}% of its price on average. Expensive skins are rare and cheap ones are common. Most openings give less than they cost.</p>
<h2>What happens after you open one</h2>
<ul><li><b>Sell it:</b> you get its value in SD at once.</li><li><b>Keep it:</b> it stays in My skins with the value it had when you got it.</li><li><b>Send it to Steam:</b> ${d.send?'after an ID check, with your own trade link. A person checks each one.':'not yet.'+(d.test?' This opens when SpinCounter leaves testing.':'')}</li></ul>
<h2>Packs and cases compared</h2>
<p>In the game you buy a case and a key, and the prices of what is inside are up to you to find. Here the price of the pack is the whole cost, the value of each skin is shown next to it, and the result can be ${a('fair','checked with the seed')}.</p>
<h2>Questions</h2>
${faq([
 ['Are the skins real CS2 skins?','They are real items with real market names, wear and prices.'+(d.test?' While SpinCounter is in testing they stay on the site.':'')],
 ['Why did a chance change since yesterday?','Because the price of a skin changed. The chances are worked out again so that the average stays the same.'],
 ['Which pack has knives and gloves?','Tiger has a Flip Knife, Eagle has four knives and Phantom has five pairs of gloves.'],
])}`,
  },
  friend:{
   nav:'How to 1v1 in CS2',alt:'CS2 agent training for a duel',article:'2026-12-24',
   title:'How to 1v1 a Friend in CS2: Commands and Maps',
   desc:'Set up a CS2 1v1 with a friend in a few minutes: how to host it, the console commands to paste, rules that keep it fair and what to do when bots come back.',
   h1:'How to 1v1 a friend in CS2',
   lead:'CS2 has no 1v1 button, but you can set up a duel in a few minutes. Here are the steps, the commands to paste and rules that keep it fair.',
   html:({a,faq,table})=>`<h2>Set up the match</h2>
<ol><li>Turn on the console: Settings, Game, Enable Developer Console. It opens with the ~ key.</li><li>Invite your friend to your lobby in CS2.</li><li>Open Play, choose Practice, pick a map and start. For a duel map, subscribe to one in the Steam Workshop first and find it under Workshop Maps.</li><li>Join different teams, open the console and paste the commands below. Only the host can use them.</li></ol>
<h2>Commands to paste</h2>
<pre><code>${SETUP}</code></pre>
<p>These are close to the settings used for ${a('duel','1v1 matches on SpinCounter')}. The last line ends the warmup and restarts the match, so the settings apply from round one.</p>
${table(['Command','What it does'],[
 ['<code>bot_quota 0; bot_kick</code>','Removes the bots and stops new ones from joining'],
 ['<code>mp_limitteams 0</code>','Lets the teams be uneven, so nobody is moved'],
 ['<code>mp_freezetime 2</code>','Two seconds before each round instead of fifteen'],
 ['<code>mp_free_armor 2</code>','Kevlar and a helmet for both players every round'],
 ['<code>mp_maxrounds 16</code>','The first to 9 rounds wins'],
 ['<code>mp_restartgame 1</code>','Restarts the match after one second'],
])}
<h2>AWP or pistols only</h2>
<ul><li><b>AWP:</b> set both default weapons to <code>weapon_awp</code> and add <code>mp_buytime 0</code> so nobody buys anything else.</li><li><b>Pistols:</b> leave out the two <code>default_primary</code> commands and add <code>mp_buytime 0</code>, so both of you keep the starting pistol.</li></ul>
<h2>Which map to choose</h2>
<p>A small symmetrical aim map is best for a pure aim duel: both sides see each other at once and no one can hide. On a full map such as Mirage or Dust II, agree on one area, for example mid only, or you spend the round looking for each other.</p>
<h2>Agree on the rules first</h2>
<ul><li>How many rounds, and what happens at a tie.</li><li>Whether you switch sides.</li><li>Which weapons are allowed, and whether utility is.</li><li>What happens if someone loses the connection.</li></ul>
<h2>If you host, you have an advantage</h2>
<p>When the match runs on your computer, you play without delay and your friend does not. For a duel that matters, use a server that belongs to neither of you. On SpinCounter you press ${a('duel','Challenge a friend')}, send a link and a server is prepared for you both.</p>
<h2>Questions</h2>
${faq([
 ['The bots keep coming back. What now?','Enter <code>bot_quota 0</code> before <code>bot_kick</code>. Otherwise the game fills the empty seats again.'],
 ['The warmup does not end.','Wait until both of you have joined a team, then enter <code>mp_warmup_end</code> again.'],
 ['Why do the commands not work for my friend?','They are settings of the server, so only the host can change them.'],
])}`,
  },
  faceit:{
   nav:'FACEIT levels in CS2',alt:'CS2 agent next to the FACEIT level table',article:'2026-12-24',
   title:'FACEIT Levels in CS2: Elo for Levels 1 to 10',
   desc:'All ten FACEIT levels in CS2 with the Elo each one needs, how you gain and lose Elo, and how to choose fair opponents by level. One table, short answers.',
   h1:'FACEIT levels in CS2: how much Elo you need',
   lead:'FACEIT gives every CS2 player a level from 1 to 10. The level depends only on your Elo. This is the Elo you need for each one.',
   html:({a,faq,table})=>`<h2>Elo for every level</h2>
${table(['Level','Elo','To the next level'],[['1','100–500','501'],['2','501–750','751'],['3','751–900','901'],['4','901–1,050','1,051'],['5','1,051–1,200','1,201'],['6','1,201–1,350','1,351'],['7','1,351–1,530','1,531'],['8','1,531–1,750','1,751'],['9','1,751–2,000','2,001'],['10','2,001 and more','No limit']])}
<p>Checked in December 2026. FACEIT can change the steps, so the last word is on <a href="https://support.faceit.com/hc/en-us/articles/10525200579740-FACEIT-CS2-Elo-and-skill-level" rel="noopener">its support page</a>.</p>
<h2>How you gain and lose Elo</h2>
<p>You gain Elo when your team wins and lose it when your team loses. How much depends mostly on the two teams: beating a stronger team gives more, and losing to a weaker one costs more.</p>
<h2>What the levels mean in practice</h2>
<ul><li><b>1 to 3:</b> learning the maps, the recoil and basic utility.</li><li><b>4 to 7:</b> most players know the common positions, and teamwork starts to decide rounds.</li><li><b>8 and 9:</b> solid aim is expected, and mistakes are punished at once.</li><li><b>10:</b> everything from 2,001 up. The gap between a new level 10 and the top is larger than between levels 1 and 9.</li></ul>
<h2>How SpinCounter uses your level</h2>
<p>Your level is read from FACEIT when you sign in with Steam. Whoever opens a ${a('duel','1v1')} or a ${a('team','5v5')} can choose which levels may join. The level also helps to find smurfs: stats far above the average of a level are a warning.</p>
<h2>Questions</h2>
${faq([
 ['How do I see my FACEIT level?','It is on your FACEIT profile next to the Elo. On SpinCounter it is shown next to your balance after you sign in.'],
 ['Is a FACEIT level the same as a Premier rating?','No. They are two systems that do not affect each other. Premier rating is Valve\'s own.'],
 ['Can I play on SpinCounter without a FACEIT account?','Yes, but you cannot join tables that ask for a certain level.'],
])}`,
  },
 },
};
