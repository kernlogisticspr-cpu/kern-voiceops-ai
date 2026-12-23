import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import {handle,twilioSignature} from '../src/worker.js';
const url='https://demo.example';
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
 const DB={prepare(sql){const make=(params=[])=>({bind(...p){return make(p)},async first(){return db.prepare(sql).get(...params)??null},async all(){return {results:db.prepare(sql).all(...params)}}});return make();}};
 return {db,env:{DB,PUBLIC_BASE_URL:url,TWILIO_AUTH_TOKEN:'test-twilio',DEMO_TOOL_TOKEN:'test-tools',ELEVENLABS_API_KEY:'test-key',ELEVENLABS_AGENT_ID:'demo-agent'}};
}
const request=(path,body,auth='test-tools')=>new Request(url+path,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+auth},body:JSON.stringify(body)});
test('health, private lookup, no duplicate confirmations and visible audit',async()=>{
 const {db,env}=fixture();try{
 assert.equal((await handle(new Request(url+'/health'),env)).status,200);
 assert.equal((await handle(request('/tools/lookup',{reference:'DEMO-001'},'wrong'),env)).status,401);
 const lookup=await (await handle(request('/tools/lookup',{reference:'DEMO-001'}),env)).json();assert.equal(lookup.delivery.revision,0);
 const d={reference:'DEMO-001',expected_revision:0,action:'request_change',requested_window:'Demo day B, 9 AM–12 PM'};
 assert.equal((await handle(request('/tools/decision',d),env)).status,400);
 const ok=await (await handle(request('/tools/decision',{...d,explicit_confirmation:true}),env)).json();
 assert.equal(ok.delivery.status,'change_requested');assert.equal(ok.delivery.window,'Demo day A, 9 AM–12 PM');
 const dup=await (await handle(request('/tools/decision',{...d,explicit_confirmation:true}),env)).json();assert.equal(dup.duplicate,true);
 assert.equal((await handle(request('/tools/decision',{reference:'DEMO-001',expected_revision:0,action:'confirm',explicit_confirmation:true}),env)).status,409);
 assert.equal((await handle(request('/tools/decision',{reference:'DEMO-001',expected_revision:1,action:'confirm',explicit_confirmation:true}),env)).status,409);
 const html=await (await handle(new Request(url),env)).text();assert.match(html,/change_requested/);assert.match(html,/DEMO-001/);assert.match(html,/Decision log/);
 }finally{db.close();}
});
test('two competing decisions produce one winner',async()=>{
 const {db,env}=fixture();try{
 const base={reference:'DEMO-002',expected_revision:0,explicit_confirmation:true};
 const a=request('/tools/decision',{...base,action:'confirm'}),b=request('/tools/decision',{...base,action:'request_change',requested_window:'Demo day B, 1–4 PM'});
 const statuses=(await Promise.all([handle(a,env),handle(b,env)])).map(r=>r.status).sort();
 assert.deepEqual(statuses,[200,409]);
 assert.equal(db.prepare('SELECT revision FROM demo_deliveries WHERE reference=?').get('DEMO-002').revision,1);
 }finally{db.close();}
});
test('signature verifies against Node crypto, registration uses dedicated agent, failure returns fallback',async()=>{
 const {db,env}=fixture();try{
 const f=new URLSearchParams({From:'+15550100001',To:'+15550100002'}),path='/twilio/inbound';
 const sig=await twilioSignature(url+path,f,env.TWILIO_AUTH_TOKEN);
 const expected=createHmac('sha1',env.TWILIO_AUTH_TOKEN).update(url+path+'From+15550100001To+15550100002').digest('base64');assert.equal(sig,expected);
 const make=s=>new Request(url+path,{method:'POST',headers:{'X-Twilio-Signature':s},body:f});
 assert.equal((await handle(make('wrong'),env)).status,403);
 let passed;
 const result=await handle(make(sig),env,async(u,opts)=>{passed=JSON.parse(opts.body);return new Response(JSON.stringify('<Response><Connect><Stream url="wss://example.invalid"/></Connect></Response>'));});
 assert.equal(result.status,200);assert.match(await result.text(),/<Stream/);assert.equal(passed.agent_id,'demo-agent');
 const failure=await handle(make(sig),env,async()=>new Response('',{status:502}));assert.match(await failure.text(),/<Hangup\/>/);
 }finally{db.close();}
});
test('unconfigured environment fails closed and invalid references rejected',async()=>{
 const {db,env}=fixture();try{
 assert.equal((await handle(new Request(url+'/health'),{})).status,503);
 assert.equal((await handle(request('/tools/lookup',{reference:'REAL-001'}),env)).status,404);
 assert.equal((await handle(request('/tools/lookup',{reference:'DEMO-001'}),{DB:env.DB})).status,401);
 }finally{db.close();}
});
test('schema seeds DEMO-001..DEMO-030 and is safe to re-run',async()=>{
 const {db,env}=fixture();try{
 db.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
 const refs=db.prepare('SELECT reference FROM demo_deliveries ORDER BY reference').all().map(r=>r.reference);
 assert.equal(refs.length,30);assert.equal(refs[0],'DEMO-001');assert.equal(refs[29],'DEMO-030');
 assert.ok(db.prepare("SELECT COUNT(*) c FROM demo_deliveries WHERE status<>'awaiting_confirmation' OR revision<>0").get().c===0);
 const r=await (await handle(request('/tools/lookup',{reference:'demo-030'}),env)).json();assert.equal(r.delivery.reference,'DEMO-030');
 assert.equal((await handle(request('/tools/lookup',{reference:'DEMO-031'}),env)).status,404);
 }finally{db.close();}
});
