// Short promotion terms, shared by /wallet and the lobby promotions. p is the /api/promo response.
// Amounts are written "$10"; coin.js shows them with the SD coin icon.
window.promoTerms=(p,money)=>({
 invite:p.referral?["A friend who signs up with your link, as a new account, is yours for "+p.referral.days+" days.",
  "You earn "+p.referral.share+"% of what the house keeps on average from their wheel entries. 1v1 and 5v5 earn nothing.",
  "Your friend gets "+money(p.referral.friendBonus)+" in bonus on their first top-up.",
  "Your own accounts and accounts linked to yours earn nothing.",
  "Earnings are checked and paid as cash by the host."]:[],
 // the bonus a player has now, wherever it came from
 running:["Bonus money pays for SpinCounter (wheel) entries only, in whole dollars, never 1v1 or 5v5.",
  "Play the entries shown above in time and it becomes cash.",
  "Not played in time: the bonus that is left expires."],
 code:p.creator?(c=>["The code works once, before your first top-up. It adds "+c.percent+"% as bonus, up to "+money(c.cap)+".",
  "Bonus money pays for SpinCounter (wheel) entries only, never 1v1 or 5v5.",
  "Play "+c.wager+"× the bonus in wheel entries within "+c.days+" days. Then it becomes cash.",
  "One per person. Accounts that share a connection, payout address or ID count as one."])(p.creator):[],
 missions:p.missions?(m=>["Three missions a week, from Monday 00:00 UTC. Finish all three and you get one "+m.case.name+" case to open for free.",
  "Entries of "+money(m.minEntry)+" or more count, won or lost. A match counts when it is finished.",
  "Challenges between friends, demo matches and matches without a commission do not count.",
  "Progress starts again every week. A case you have earned stays until you open it."])(p.missions):[],
 ranks:p.ranks?(r=>["Every match gives XP: 1 XP for each cent the house keeps from your entry on average, won or lost.",
  "Now that is about "+r.perDollar.spin+" XP for each dollar on SpinCounter and "+r.perDollar.duel+" XP on 1v1 and 5v5.",
  "Each new rank gives the case next to it, once. Open it whenever you like.",
  "Ranks do not go down and do not start again.",
  "Challenges between friends, demo matches and matches without a commission give no XP."])(p.ranks):[],
});
