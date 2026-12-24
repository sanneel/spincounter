import {net,SETUP} from './parts.mjs';

export default {
 name:'English',
 ui:{
  language:'Language',menu:'Pages',trail:'You are here',home:'Home',open:'Open the lobby',
  chance:'chance',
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
 pack:f=>({
  note:f.above?`The best skin is worth ${f.best} SD right now. The chance to get one worth at least the price of the pack is ${f.above}.`:'Prices are being updated, so the chances are shown again in a few minutes.',
  list:f.above?`All ${f.count} skins, prices and chances`:`All ${f.count} skins`,cta:'Open this pack',
 }),
 pages:{
  home:{
   nav:'Home',alt:'CS2 agent in tactical gear',
   title:'SpinCounter: CS2 1v1, 5v5 and Bracket Matches',
   desc:'Play CS2 for a prize: 1v1 duels, 5v5 matches and four player brackets with a prize wheel. Sign in with Steam, choose an entry and join the server.',
   about:['CS2 matches with an entry and a prize','SpinCounter is a lobby for Counter-Strike 2. Players pay the same entry, meet on a game server and the winner takes the prize. Choose a 1v1 duel, a 5v5 with your team or a four player bracket where a wheel sets the prize.','The server starts by itself, the result comes straight from it, and every spin and every pack can be checked afterwards.'],
  },
  duel:{
   nav:'CS2 1v1',alt:'CS2 agent ready for a 1v1 duel',
   title:'CS2 1v1: Online Duels, Commands and Rules | SpinCounter',
   desc:'Play CS2 1v1 two ways: an online duel for a prize on a ready server, or your own match with a friend. Rules, console commands, maps and answers.',
   h1:'CS2 1v1: duel online or play a friend',
   lead:'CS2 has no 1v1 button, but there are two easy ways: a duel for a prize on a ready server, or your own match with a few console commands.',
   html:({a,faq,table,d})=>`<h2>Duel on SpinCounter</h2>
<p>Two players, one aim map, the same rifle. Both pay the same entry and the winner takes the prize. You need no server, no commands and no admin. No entry, just the two of you? <a href="#own">Host it yourself</a>.</p>
<ol><li>Sign in with Steam and open a 1v1 table, or join one that is waiting.</li><li>Choose the entry, from ${d.min} to ${d.max} SD. It is held as soon as you sit down.</li><li>When both seats are taken, press Ready. A CS2 server is prepared for you.</li><li>Press Connect with Steam and play. The result comes from the server, so nobody has to report a score.</li></ol>
<h3>Rules on the server</h3>
<ul><li>Both players start every round with an AK-47, kevlar and a helmet.</li><li>Freeze time is 2 seconds, so rounds follow each other fast.</li><li>A match is up to 16 rounds. The first player to win 9 takes it, and a tie goes to overtime.</li><li>1v1 has its own map. There are no guns lying on the floor.</li></ul>
<h3>What the winner gets</h3>
<p>The two entries make the pot. SpinCounter keeps ${d.cut}% and the winner takes the rest.</p>
${table(['Entry each','Pot','Winner takes'],[10,20,50,100].map(n=>[n+' SD',n*2+' SD',net(n*2,d)+' SD']))}
<h3>Fair opponents</h3>
<p>Whoever opens a table can let in only some FACEIT levels, for example 4 to 7. SpinCounter also compares each player's FACEIT stats with the average of their level, so strong players on fresh accounts stand out. If you are not sure what your level means, read ${a('faceit','FACEIT levels in CS2')}.</p>
<h3>Play 1v1 against a friend</h3>
<p>Press Challenge a friend, choose the entry, then pick a friend or send a link on Discord or Steam. The match is private: a friend you pick is the only one who can join, and with a link it is the first player who opens it. If you want to play on your own server without an entry, here is <a href="#own">how to set up a 1v1 in CS2</a>.</p>
<h2 id="own">How to 1v1 a friend in CS2</h2>
<ol><li>Turn on the console: Settings, Game, Enable Developer Console. It opens with the ~ key.</li><li>Invite your friend to your lobby in CS2.</li><li>Open Play, choose Practice, pick a map and start. For a duel map, subscribe to one in the Steam Workshop first and find it under Workshop Maps.</li><li>Join different teams, open the console and paste the commands below. Only the host can use them.</li></ol>
<h3>Commands to paste</h3>
<pre><code>${SETUP}</code></pre>
<p>These are close to the settings used for 1v1 matches on SpinCounter. The last line ends the warmup and restarts the match, so the settings apply from round one.</p>
${table(['Command','What it does'],[
 ['<code>bot_quota 0; bot_kick</code>','Removes the bots and stops new ones from joining'],
 ['<code>mp_limitteams 0</code>','Lets the teams be uneven, so nobody is moved'],
 ['<code>mp_freezetime 2</code>','Two seconds before each round instead of fifteen'],
 ['<code>mp_free_armor 2</code>','Kevlar and a helmet for both players every round'],
 ['<code>mp_maxrounds 16</code>','The first to 9 rounds wins'],
 ['<code>mp_restartgame 1</code>','Restarts the match after one second'],
])}
<h3>AWP or pistols only</h3>
<ul><li><b>AWP:</b> set both default weapons to <code>weapon_awp</code> and add <code>mp_buytime 0</code> so nobody buys anything else.</li><li><b>Pistols:</b> leave out the two <code>default_primary</code> commands and add <code>mp_buytime 0</code>, so both of you keep the starting pistol.</li></ul>
<h3>Which map to choose</h3>
<p>A small symmetrical aim map is best for a pure aim duel: both sides see each other at once and no one can hide. On a full map such as Mirage or Dust II, agree on one area, for example mid only, or you spend the round looking for each other.</p>
<h3>Agree on the rules first</h3>
<ul><li>How many rounds, and what happens at a tie.</li><li>Whether you switch sides.</li><li>Which weapons are allowed, and whether utility is.</li><li>What happens if someone loses the connection.</li></ul>
<h3>If you host, you have an advantage</h3>
<p>When the match runs on your computer, you play without delay and your friend does not. For a duel that matters, use a server that belongs to neither of you. On SpinCounter you press Challenge a friend, send a link and a server is prepared for you both.</p>
<h2>Questions</h2>
${faq([
 ['What if my opponent never joins?','You each have 5 minutes to join the server. A player who does not come forfeits and the other one wins. If neither comes, both entries go back.'],
 ['Can I leave before the match starts?','Yes. If you leave the table before the match starts, your entry comes back.'],
 ['Can I choose the map?',`Not in 1v1. It always plays on its own map with its own rules. In ${a('team','5v5')} the player who opens the match chooses the map.`],
 ['The bots keep coming back. What now?','Enter <code>bot_quota 0</code> before <code>bot_kick</code>. Otherwise the game fills the empty seats again.'],
 ['The warmup does not end.','Wait until both of you have joined a team, then enter <code>mp_warmup_end</code> again.'],
 ['Why do the commands not work for my friend?','They are settings of the server, so only the host can change them.'],
])}`,
  },
  packs:{
   nav:'Skin packs',alt:'Dragon skin pack for CS2',
   title:'CS2 Skin Packs With Real Chances | SpinCounter',
   desc:'CS2 skin packs work like cases, but every skin, price and chance is listed before you open. Six packs with knives, gloves and rifles. See what is inside.',
   h1:'CS2 skin packs with every chance listed',
   lead:'A pack works like a CS2 case: pay, open, get one skin. The difference is that you see every skin, its price and its chance first.',
   html:({a,faq,packList,d})=>`<h2>Choose a pack</h2>
${packList()}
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
