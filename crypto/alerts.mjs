// Messages to the operator: every payout and sweep, and anything held back.
//   ALERT_TELEGRAM_BOT_TOKEN + ALERT_TELEGRAM_CHAT_ID   a Telegram bot message
//   ALERT_WEBHOOK_URL                                  a POST of {"content","text"} (Discord and Slack webhooks read these)
// Either or both. A failed alert is logged and never stops a payout.
export function makeAlerts(env=process.env,{fetcher=fetch,log=console}={}){
 const tg=env.ALERT_TELEGRAM_BOT_TOKEN&&env.ALERT_TELEGRAM_CHAT_ID?{token:env.ALERT_TELEGRAM_BOT_TOKEN,chat:env.ALERT_TELEGRAM_CHAT_ID}:null;
 const hook=env.ALERT_WEBHOOK_URL||null;
 if(hook&&!/^https:\/\//.test(hook))throw new Error('ALERT_WEBHOOK_URL must be https');
 const prefix=env.ALERT_PREFIX||'SpinCounter';
 const post=(url,body)=>fetcher(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)})
  .then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);});
 async function send(text){
  const msg=`[${prefix}] ${text}`;
  log.log('[alert]',text);
  const jobs=[];
  if(tg)jobs.push(post(`https://api.telegram.org/bot${tg.token}/sendMessage`,{chat_id:tg.chat,text:msg,disable_web_page_preview:true}).catch(e=>log.error('[alert] telegram:',e.message)));
  if(hook)jobs.push(post(hook,{content:msg,text:msg}).catch(e=>log.error('[alert] webhook:',e.message)));
  await Promise.all(jobs);
 }
 return {send,configured:Boolean(tg||hook)};
}
