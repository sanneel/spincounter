// SpinCounter table colours: the one place that says what each colour pays.
// A table gets its colour when it opens and keeps it. The operator picks it
// (the host, when creating a table) or prize-colors.json picks it by time of
// day. Nothing here is random.
export const PRIZE_COLORS=Object.freeze({
 green:Object.freeze({label:'Green',times:3}),
 blue:Object.freeze({label:'Blue',times:4}),
 yellow:Object.freeze({label:'Yellow',times:10}),
 purple:Object.freeze({label:'Purple',times:40}),
});
export const isPrizeColor=c=>Object.hasOwn(PRIZE_COLORS,c);

const minutes=text=>{
 const m=/^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text));
 if(!m)throw new Error('prize-colors.json: times are HH:MM, got '+JSON.stringify(text));
 return Number(m[1])*60+Number(m[2]);
};
// prize-colors.json -> {defaultColor, offset, rules}. A bad file stops the server at start.
export function parseColorConfig(raw){
 const defaultColor=raw?.default??'green';
 if(!isPrizeColor(defaultColor))throw new Error('prize-colors.json: unknown default colour '+JSON.stringify(defaultColor));
 const offset=Number(raw?.utcOffsetHours??0);
 if(!Number.isFinite(offset)||offset<-12||offset>14)throw new Error('prize-colors.json: utcOffsetHours must be -12 to 14');
 const rules=(Array.isArray(raw?.schedule)?raw.schedule:[]).map(r=>{
  if(!isPrizeColor(r?.color))throw new Error('prize-colors.json: unknown colour '+JSON.stringify(r?.color));
  const days=r.days===undefined?null:r.days;
  if(days!==null&&(!Array.isArray(days)||!days.every(d=>Number.isInteger(d)&&d>=0&&d<=6)))throw new Error('prize-colors.json: days are 0 (Sunday) to 6 (Saturday)');
  return {color:r.color,days,from:minutes(r.from),to:minutes(r.to)};
 });
 return {defaultColor,offset,rules};
}
// The colour a table opened at this moment gets: the first matching schedule rule, else the default.
export function colorAt(config,ms){
 const local=new Date(ms+config.offset*3600e3),day=local.getUTCDay(),m=local.getUTCHours()*60+local.getUTCMinutes();
 for(const r of config.rules){
  if(r.days&&!r.days.includes(day))continue;
  if(r.from<=r.to?m>=r.from&&m<r.to:m>=r.from||m<r.to)return r.color;
 }
 return config.defaultColor;
}
