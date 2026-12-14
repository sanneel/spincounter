// Short promotion terms, shared by /wallet and the lobby promotions. p is the /api/promo response.
// Amounts are written "$10"; coin.js shows them with the SD coin icon.
window.promoTerms=(p,money)=>({
 bonus:["Opt in before your first deposit. You get "+p.firstDeposit.percent+"% of it as bonus, up to "+money(p.firstDeposit.cap)+".",
  "Bonus money pays for SpinCounter (wheel) entries only, never 1v1 or 5v5.",
  "Play "+p.firstDeposit.wager+"× the bonus in wheel entries within "+p.firstDeposit.days+" days. Then your bonus becomes cash, up to "+p.firstDeposit.cashCap+"× the bonus.",
  "Not played in time: the bonus that is left expires.",
  "One first-deposit bonus per person. Accounts that share a connection, payout address or ID count as one."],
 invite:p.referral?["A friend who signs up with your link, as a new account, is yours for "+p.referral.days+" days.",
  "You earn "+p.referral.share+"% of what the house keeps on average from their wheel entries. 1v1 and 5v5 earn nothing.",
  "Your friend gets "+money(p.referral.friendBonus)+" in bonus on their first deposit.",
  "Your own accounts and accounts linked to yours earn nothing.",
  "Earnings are checked and paid as cash by the host."]:[],
 wheel:p.depositWheel?(w=>["Every deposit of "+money(w.minDeposit)+" or more gives you one spin of the deposit wheel, up to "+w.maxPerDay+" spins in 24 hours.",
  "Spins you don't use within "+w.days+" days expire.",
  "Prizes are bonus money. They pay for SpinCounter (wheel) entries only, never 1v1 or 5v5.",
  "Play "+w.wager+"× the prize in wheel entries within "+w.days+" days. Then it becomes cash, up to "+w.cashCap+"× the prize.",
  "Not played in time: the bonus that is left expires.",
  "The server picks the prize when you spin. The chance of each prize is listed below."])(p.depositWheel):[],
});
