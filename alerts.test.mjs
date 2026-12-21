// The rules of public/alerts.js, run with a stand-in page: when it alerts and what the tab title says.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

function page({permission='granted'}={}){
 const sent=[],clock={now:1e12},nodes={};
 const node=()=>({hidden:false,setAttribute(){},addEventListener(){}});
 class Notification{constructor(title,o){sent.push([title,o.body]);}}
 Notification.permission=permission;
 const document={title:'SpinCounter',hidden:true,hasFocus:()=>false,getElementById:id=>nodes[id]??=node()};
 const window={Notification,document,addEventListener(){},focus(){}};
 const box=createContext({window,document,Notification,addEventListener(){},setInterval(){},localStorage:{getItem:()=>null,setItem(){}},Date:{now:()=>clock.now}});
 runInContext(readFileSync(new URL('./public/alerts.js',import.meta.url),'utf8'),box);
 return {document,nodes,sent,clock,update:(table,own=false)=>window.spinAlerts.update({me:{id:'1'},table},own),take:()=>sent.splice(0)};
}
const open=(taken,readyLeft,ready=false)=>({id:'t',phase:'open',taken,total:4,readyLeft,teams:[[{me:true,ready}],[]],matches:[]});
const playing=(cur,address='192.0.2.1:27015')=>({id:'t',phase:'playing',teams:[[{me:true,ready:true}],[]],server:{address},matches:[],current:{label:'Semifinal A',address:null,joinLeft:null,on:false,...cur}});

test('a full table alerts until Ready is pressed, and a lost seat is explained',()=>{
 const p=page();
 p.update(null);p.update(open(3,null));
 assert.deepEqual(p.take(),[]);assert.equal(p.document.title,'3/4 players · SpinCounter');
 p.update(open(4,90));assert.equal(p.take()[0][0],'Press Ready');assert.match(p.document.title,/^Press Ready, 90 s/);
 p.clock.now+=2000;p.update(open(4,88));assert.deepEqual(p.take(),[],'not on every refresh');
 p.clock.now+=14000;p.update(open(4,74));assert.equal(p.take().length,1,'again after 15 s');
 p.clock.now+=20000;p.update(open(4,54,true));assert.deepEqual(p.take(),[],'quiet once ready');
 p.update(open(4,20));p.take();
 assert.match(p.update(null),/did not press Ready/);assert.equal(p.take().length,1);
 assert.equal(p.document.title,'SpinCounter');
});

test('leaving by yourself is not announced',()=>{
 const p=page();p.update(open(2,null));
 assert.equal(p.update(null,true),null);assert.deepEqual(p.take(),[]);
});

test('the server and the join time are announced once each, and not after the match started',()=>{
 const p=page();p.update(null);
 p.update(playing({}));assert.equal(p.take()[0][0],'Join the server');
 p.clock.now+=4000;p.update(playing({joinLeft:300}));assert.deepEqual(p.take(),[],'one alert for both when they come together');
 p.clock.now+=245000;p.update(playing({joinLeft:55}));assert.equal(p.take()[0][0],'55 seconds left to join');
 p.clock.now+=2000;p.update(playing({joinLeft:53}));assert.deepEqual(p.take(),[]);
 p.update(playing({on:true,live:[7,4]}));assert.deepEqual(p.take(),[]);assert.match(p.document.title,/^7 : 4/);
 p.clock.now+=600000;p.update(playing({label:'Final',joinLeft:120}));assert.match(p.take()[0][1],/Final: you have 2:00/);
});

test('the end of a match is announced, but not when the page is opened on a finished one',()=>{
 const done={id:'t',phase:'complete',teams:[],matches:[],result:{won:true,each:30,winners:['me']}};
 const p=page();p.update(playing({on:true}));p.update(done);p.update(done);
 assert.deepEqual(p.take().map(x=>x[0]),['You won']);
 const q=page();q.update(done);assert.deepEqual(q.take(),[]);
});

test('no notification without permission; the room then offers to turn them on',()=>{
 const p=page({permission:'default'});p.update(open(4,90));
 assert.deepEqual(p.take(),[]);assert.equal(p.nodes.alertAsk.hidden,false);
});
