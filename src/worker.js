const ALTERNATIVES=['Demo day B, 9 AM–12 PM','Demo day B, 1–4 PM'];
const enc=new TextEncoder();
const norm=x=>typeof x==='string'?x.trim().toUpperCase():'';
const response=(body,status=200,type='application/json')=>new Response(type==='application/json'?JSON.stringify(body):body,{status,headers:{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"}});
const err=(error,status)=>response({error},status);
const fallback='<?xml version="1.0" encoding="UTF-8"?><Response><Say>The demonstration is temporarily unavailable. Please try again later.</Say><Hangup/></Response>';
const escapeHTML=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const publicRow=r=>r?{reference:r.reference,service:r.service,zone:r.zone,window:r.scheduled_window,status:r.status,requested_window:r.requested_window,revision:r.revision,alternative_windows:ALTERNATIVES}:null;
async function safeEqual(a,b){
 if(typeof a!=='string'||typeof b!=='string'||!a||!b)return false;
 const [x,y]=await Promise.all([crypto.subtle.digest('SHA-256',enc.encode(a)),crypto.subtle.digest('SHA-256',enc.encode(b))]);
 const u=new Uint8Array(x),v=new Uint8Array(y);let diff=0;
 for(let i=0;i<u.length;i++)diff|=u[i]^v[i];return diff===0;
}
async function readBody(req,max=16384){
 if(!req.body)return '';
 const reader=req.body.getReader();let size=0;const decoder=new TextDecoder();let out='';
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw new Error('payload_too_large');}out+=decoder.decode(value,{stream:true});}
 return out+decoder.decode();
}
export async function twilioSignature(url,form,token){
 const suffix=[...new Set(form.keys())].sort().flatMap(k=>[...new Set(form.getAll(k))].sort().map(v=>k+v)).join('');
 const key=await crypto.subtle.importKey('raw',enc.encode(token),{name:'HMAC',hash:'SHA-1'},false,['sign']);
 const sig=await crypto.subtle.sign('HMAC',key,enc.encode(url+suffix));
 return btoa(String.fromCharCode(...new Uint8Array(sig)));
}
const getRow=(db,ref)=>db.prepare('SELECT * FROM demo_deliveries WHERE reference=?').bind(norm(ref)).first();
async function record(db,body){
 const {reference,expected_revision,action,requested_window,explicit_confirmation}=body;
 if(explicit_confirmation!==true||!Number.isInteger(expected_revision)||expected_revision<0||expected_revision>1||!['confirm','request_change'].includes(action))return err('explicit_confirmation_required_or_invalid_action',400);
 if(action==='request_change'&&!ALTERNATIVES.includes(requested_window))return err('invalid_demo_window',400);
 if(action==='confirm'&&requested_window!=null)return err('unexpected_window',400);
 const ref=norm(reference),state=action==='confirm'?'confirmed':'change_requested',window=action==='confirm'?null:requested_window;
 // A single atomic transition also writes the immutable decision event fields.
 const updated=await db.prepare("UPDATE demo_deliveries SET status=?,requested_window=?,revision=1,decision_action=?,decision_at=CURRENT_TIMESTAMP WHERE reference=? AND revision=? AND status='awaiting_confirmation' RETURNING *").bind(state,window,action,ref,expected_revision).first();
 if(updated)return response({delivery:publicRow(updated)});
 const current=await getRow(db,ref);
 if(!current)return err('unknown_demo_reference',404);
 if(current.revision===expected_revision+1&&current.status===state&&current.requested_window===window)return response({delivery:publicRow(current),duplicate:true});
 return response({error:current.revision!==expected_revision?'stale_revision':'decision_already_recorded',delivery:publicRow(current)},409);
}
function dashboard(rows){
 const counts=['awaiting_confirmation','confirmed','change_requested'].map(s=>rows.filter(r=>r.status===s).length);
 const cells=rows.map(r=>'<tr>'+[r.reference,r.service,r.zone,r.scheduled_window].map(v=>'<td>'+escapeHTML(v)+'</td>').join('')+'<td><span class="pill '+escapeHTML(r.status)+'">'+escapeHTML(r.status.replaceAll('_',' '))+'</span></td><td>'+escapeHTML(r.requested_window||'—')+'</td></tr>').join('');
 const logs=rows.filter(r=>r.decision_at).sort((a,b)=>b.decision_at.localeCompare(a.decision_at)).map(r=>'<li>'+escapeHTML(r.reference)+' — '+escapeHTML(r.decision_action.replaceAll('_',' '))+' — '+escapeHTML(r.decision_at)+' UTC</li>').join('')||'<li>No decisions yet.</li>';
 return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="10"><title>KERN VoiceOps AI</title><style>body{font:16px system-ui,sans-serif;background:#f4f7f9;color:#172b3a;margin:0}main{max-width:1140px;margin:auto;padding:32px 20px}header{border-bottom:1px solid #dce4e8;padding-bottom:16px}h1{font-size:32px;margin:7px 0}h2{font-size:19px;margin-top:28px}p{color:#526572}.label{font-size:12px;font-weight:700;letter-spacing:.06em;color:#477080}.metrics{display:flex;gap:12px;flex-wrap:wrap;margin:24px 0}.metric{border:1px solid #dae4e9;border-radius:10px;background:white;flex:1;min-width:145px;padding:18px}.metric strong{display:block;font-size:27px;margin-top:6px}.table{overflow:auto;border:1px solid #dae4e9;border-radius:10px;background:white}table{width:100%;border-collapse:collapse;text-align:left}td,th{padding:14px;border-bottom:1px solid #e4edf2;white-space:nowrap}th{font-size:13px;color:#536572}.pill{padding:5px 8px;border-radius:5px;background:#edf1f4;font-size:13px}.confirmed{background:#d7f0dd;color:#17642f}.change_requested{background:#ffebcb;color:#875400}li{margin:10px 0}</style><main><header><div class="label">SANDBOX · SYNTHETIC DATA</div><h1>KERN VoiceOps AI</h1><p>Dispatch board — no production data.</p></header><div class="metrics">'+['Awaiting','Confirmed','Change requested'].map((s,i)=>'<div class="metric">'+s+'<strong>'+counts[i]+'</strong></div>').join('')+'</div><h2>Delivery confirmations</h2><div class="table"><table><thead><tr><th>Reference</th><th>Service</th><th>Zone</th><th>Current window</th><th>Status</th><th>Requested window</th></tr></thead><tbody>'+cells+'</tbody></table></div><h2>Decision log</h2><ul>'+logs+'</ul><p>Refreshes every 10 seconds. A change request requires dispatch approval; it does not change the existing window.</p></main></html>';
}
export async function handle(req,env,fetcher=fetch){
 const url=new URL(req.url),path=url.pathname;
 try{
 if(req.method==='GET'&&path==='/health'){
  if(!env.DB)return err('database_not_bound',503);
  await env.DB.prepare('SELECT reference FROM demo_deliveries LIMIT 1').first();
  return response({status:'ok',mode:'sandbox',telephony_configured:!!(env.TWILIO_AUTH_TOKEN&&env.PUBLIC_BASE_URL&&env.ELEVENLABS_API_KEY&&env.ELEVENLABS_AGENT_ID),tools_configured:!!env.DEMO_TOOL_TOKEN});
 }
 if(req.method==='GET'&&path==='/'){
  if(!env.DB)return err('database_not_bound',503);
  const {results}=await env.DB.prepare('SELECT * FROM demo_deliveries ORDER BY reference').all();
  return response(dashboard(results),200,'text/html');
 }
 if(req.method==='POST'&&path==='/twilio/inbound'){
  if(!env.PUBLIC_BASE_URL||!env.TWILIO_AUTH_TOKEN)return err('telephony_not_configured',503);
  if(!req.headers.get('content-type')?.includes('application/x-www-form-urlencoded'))return err('invalid_content_type',415);
  const form=new URLSearchParams(await readBody(req));
  const webhookURL=env.PUBLIC_BASE_URL.replace(/\/$/,'')+url.pathname+url.search;
  if(!await safeEqual(req.headers.get('X-Twilio-Signature'),await twilioSignature(webhookURL,form,env.TWILIO_AUTH_TOKEN)))return err('invalid_twilio_signature',403);
  if(!env.ELEVENLABS_AGENT_ID||!env.ELEVENLABS_API_KEY||!form.get('From')||!form.get('To'))return response(fallback,200,'application/xml');
  try{
   const reply=await fetcher('https://api.elevenlabs.io/v1/convai/twilio/register-call',{method:'POST',headers:{'xi-api-key':env.ELEVENLABS_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({agent_id:env.ELEVENLABS_AGENT_ID,from_number:form.get('From'),to_number:form.get('To'),direction:'inbound'}),signal:AbortSignal.timeout(7000)});
   if(!reply.ok)throw Error('register_call_failed');
   const raw=await reply.text(),twiml=raw.trim().startsWith('"')?JSON.parse(raw):raw;
   if(typeof twiml!=='string'||!/<Response[\s>]/.test(twiml))throw Error('invalid_twiml');
   return response(twiml,200,'application/xml');
  }catch{return response(fallback,200,'application/xml');}
 }
 if(req.method==='POST'&&['/tools/lookup','/tools/decision'].includes(path)){
  if(!env.DEMO_TOOL_TOKEN||!await safeEqual(req.headers.get('Authorization'),'Bearer '+env.DEMO_TOOL_TOKEN))return err('unauthorized',401);
  if(!env.DB)return err('database_not_bound',503);
  let body;try{body=JSON.parse(await readBody(req));}catch(e){return err(e.message==='payload_too_large'?'payload_too_large':'invalid_body',e.message==='payload_too_large'?413:400);}
  if(!body||typeof body!=='object'||Array.isArray(body))return err('invalid_body',400);
  if(path==='/tools/lookup'){const row=await getRow(env.DB,body.reference);return row?response({delivery:publicRow(row)}):err('unknown_demo_reference',404);}
  return record(env.DB,body);
 }
 return err('not_found',404);
 }catch(e){return err(e.message==='payload_too_large'?'payload_too_large':'service_unavailable',e.message==='payload_too_large'?413:503);}
}
export default {fetch(request,env){return handle(request,env);}};
