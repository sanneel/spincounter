import {AsyncLocalStorage} from 'node:async_hooks';
import {monitorEventLoopDelay,performance} from 'node:perf_hooks';
import {randomBytes} from 'node:crypto';

// What is slow: every request and every call to an outside service (Steam, FACEIT, Leetify, DatHost,
// crypto nodes) is timed.
// - The back office's Speed tab shows the numbers: per route how many, median, 95th percentile, slowest,
//   errors; the slowest recent requests; how long the event loop was blocked (a slow database query or
//   other synchronous work stalls every player at once in a single Node process).
// - Every response carries Server-Timing, so the browser's Network tab shows the server's share.
// - With OTEL_EXPORTER_OTLP_ENDPOINT set, the same timings go out as OpenTelemetry traces (OTLP over HTTP,
//   JSON) to any collector or service: Grafana Tempo, Honeycomb, Jaeger, SigNoz... Headers (an API key)
//   come from OTEL_EXPORTER_OTLP_HEADERS ("name=value,name2=value2"); OTEL_TRACES_SAMPLER_ARG (0 to 1,
//   default 1) keeps that share of ordinary requests. Slow ones and errors are always kept.

const SLOW_MS=500,KEEP=512,MAX_ROUTES=200;
const nanos=t=>String(BigInt(Math.round((performance.timeOrigin+t)*1e3))*1000n);
const attr=(key,v)=>({key,value:typeof v==='number'?{intValue:String(Math.round(v))}:{stringValue:String(v)}});
const TRACEPARENT=/^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/;

function series(){return {n:0,errors:0,sum:0,max:0,last:[],i:0}}
function add(s,ms,error){
 s.n++;s.sum+=ms;if(ms>s.max)s.max=ms;if(error)s.errors++;
 if(s.last.length<KEEP)s.last.push(ms);else{s.last[s.i]=ms;s.i=(s.i+1)%KEEP}
}
function summary(name,s){
 const sorted=[...s.last].sort((a,b)=>a-b),at=p=>sorted.length?sorted[Math.min(sorted.length-1,Math.floor(p*sorted.length))]:0;
 const r=x=>Math.round(x*10)/10;
 return {name,count:s.n,errors:s.errors,avg:r(s.n?s.sum/s.n:0),p50:r(at(.5)),p95:r(at(.95)),max:r(s.max)};
}

export function makeTelemetry(env=process.env,{fetcher=fetch,service='spincounter',log=console}={}){
 const context=new AsyncLocalStorage();
 const routes=new Map(),calls=new Map(),slow=[];
 // The histogram holds the time between its own timer ticks: the tick (20 ms) is taken off to leave the delay.
 const TICK=20,loop=monitorEventLoopDelay({resolution:TICK});loop.enable();
 const loopNow=()=>{const ms=x=>Math.max(0,x/1e6-TICK);return {p50:ms(loop.percentile(50)),p99:ms(loop.percentile(99)),max:ms(loop.max)}};
 let loopLast=null;
 const loopTimer=setInterval(()=>{loopLast=loopNow();loop.reset();},60e3).unref();
 const started=Date.now();

 // OpenTelemetry export (off unless an endpoint is set)
 const base=(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT||(env.OTEL_EXPORTER_OTLP_ENDPOINT?env.OTEL_EXPORTER_OTLP_ENDPOINT.replace(/\/$/,'')+'/v1/traces':'')).trim();
 const ratio=Math.min(1,Math.max(0,Number(env.OTEL_TRACES_SAMPLER_ARG??1)||0));
 const headers={'content-type':'application/json'};
 for(const pair of String(env.OTEL_EXPORTER_OTLP_HEADERS||'').split(',')){const i=pair.indexOf('=');if(i>0)headers[decodeURIComponent(pair.slice(0,i).trim())]=decodeURIComponent(pair.slice(i+1).trim());}
 const resource={attributes:[attr('service.name',env.OTEL_SERVICE_NAME||service)]};
 let queue=[],sending=false,dropped=0,sent=0,exportError=null;
 async function flush(){
  if(!base||sending||!queue.length)return;
  sending=true;const spans=queue.splice(0,512);
  try{
   const r=await fetcher(base,{method:'POST',headers,body:JSON.stringify({resourceSpans:[{resource,scopeSpans:[{scope:{name:service},spans}]}]}),signal:AbortSignal.timeout(5000)});
   if(!r.ok)throw new Error('HTTP '+r.status);
   sent+=spans.length;exportError=null;
  }catch(e){dropped+=spans.length;if(!exportError)log.error('[telemetry] export failed:',String(e?.message||e).slice(0,200));exportError=String(e?.message||e).slice(0,200);}
  finally{sending=false;}
 }
 const flushTimer=base?setInterval(flush,5000).unref():null;
 function emit(span){if(!base)return;queue.push(span);if(queue.length>2048){dropped+=queue.length-2048;queue=queue.slice(-2048);}if(queue.length>=512)void flush();}
 const id=n=>randomBytes(n).toString('hex');

 function record(map,name,ms,error){
  let s=map.get(name);
  if(!s){if(map.size>=MAX_ROUTES)name='(other)';s=map.get(name)||series();map.set(name,s);}
  add(s,ms,error);
 }

 return {
  // Runs one request; route: a name without IDs in it ("GET /api/table/:id"), so the numbers add up per route.
  handle(req,res,route,run){
   const t0=performance.now(),parent=TRACEPARENT.exec(String(req.headers.traceparent||''));
   const span={traceId:parent?.[1]||id(16),spanId:id(8),parentSpanId:parent?.[2],sampled:Math.random()<ratio};
   const writeHead=res.writeHead;
   res.writeHead=function(...a){if(!this.headersSent)this.setHeader('Server-Timing','app;dur='+(performance.now()-t0).toFixed(1));return writeHead.apply(this,a)};
   res.once('close',()=>{
    const ms=performance.now()-t0,status=res.statusCode,error=status>=500||!res.writableFinished;
    record(routes,route,ms,error);
    if(ms>=SLOW_MS){slow.unshift({route,ms:Math.round(ms),status,at:Date.now()});slow.length=Math.min(slow.length,50);}
    if(span.sampled||error||ms>=SLOW_MS)emit({traceId:span.traceId,spanId:span.spanId,parentSpanId:span.parentSpanId,name:route,kind:2,
     startTimeUnixNano:nanos(t0),endTimeUnixNano:nanos(t0+ms),attributes:[attr('http.request.method',req.method),attr('http.route',route),attr('http.response.status_code',status)],status:{code:error?2:0}});
   });
   return context.run(span,run);
  },
  // A fetch that is timed per service (host); inside a request it is a child span of that request.
  fetch(fn=fetcher){
   return async(url,options={})=>{
    const t0=performance.now(),parent=context.getStore(),host=(()=>{try{return new URL(url).host}catch{return 'unknown'}})();
    const name=(options.method||'GET')+' '+host;let status=0,error=false;
    try{const r=await fn(url,options);status=r.status;error=r.status>=500;return r}
    catch(e){error=true;status=e?.name==='TimeoutError'?'timeout':'failed';throw e}
    finally{
     const ms=performance.now()-t0;record(calls,name,ms,error);
     if(parent&&(parent.sampled||error||ms>=SLOW_MS))emit({traceId:parent.traceId,spanId:id(8),parentSpanId:parent.spanId,name,kind:3,
      startTimeUnixNano:nanos(t0),endTimeUnixNano:nanos(t0+ms),attributes:[attr('server.address',host),attr('http.response.status_code',typeof status==='number'?status:0),...(typeof status==='string'?[attr('error.type',status)]:[])],status:{code:error?2:0}});
    }
   };
  },
  view(){
   const list=m=>[...m].map(([k,s])=>summary(k,s)).sort((a,b)=>b.p95-a.p95);
   return {since:started,routes:list(routes),calls:list(calls),slow,
    eventLoop:loopLast||loopNow(),
    memoryMB:Math.round(process.memoryUsage().rss/1048576),
    export:base?{to:new URL(base).host,sampled:ratio,sent,dropped,queued:queue.length,error:exportError}:null};
  },
  flush,
  close(){clearInterval(loopTimer);if(flushTimer)clearInterval(flushTimer);loop.disable();},
 };
}
