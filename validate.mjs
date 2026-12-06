// Run only on trusted workflow files. These tests execute their Code nodes.
import { readdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';

const dir = new URL('./workflows/', import.meta.url);
const files = ['01-seedance-2-5-text-to-video-polling','02-product-photo-to-9-16-ugc-ad','03-batch-seedream-5-5-ecommerce-images','04-480p-draft-approval-to-1080p'].map(f => f+'.json');
assert.deepEqual(readdirSync(dir).sort(), files);
const base = 'https://cliprelayai.com/v1/';
const eq = assert.deepEqual;

for (const file of files) {
  const i = Number(file.slice(0,2));
  const raw = readFileSync(new URL(file,dir),'utf8');
  const w = JSON.parse(raw);
  eq(w.active,false);
  eq(w.pinData,{});
  assert(!/sk-[a-z0-9_-]{12,}|YOUR_API_KEY|Bearer [a-z0-9_-]{10,}/i.test(raw));
  const nodes = new Map(w.nodes.map(n=>[n.name,n]));
  eq(nodes.size,w.nodes.length);
  eq(new Set(w.nodes.map(n=>n.id)).size,nodes.size);
  const expected = {}, visited = new Set();
  function node(name,type) {
    const n = nodes.get(name);
    assert(n && n.id && !n.disabled && !n.credentials && !n.retryOnFail && !n.continueOnFail && !n.onError,name);
    eq(n.type,'n8n-nodes-base.'+type);
    eq(n.typeVersion,({code:2,if:2.2,httpRequest:4.2,wait:1.1,set:3.4,googleSheets:4.5,webhook:2,splitInBatches:3})[type]??1);
    assert(n.position.length===2 && n.position.every(Number.isFinite));
    visited.add(name);
    return n.parameters;
  }
  function edge(from,to,index=0) {
    (expected[from]??={main:[]}).main[index]=[{node:to,type:'main',index:0}];
  }
  function chain(...names){names.slice(1).forEach((n,j)=>edge(names[j],n))}
  const refs = {};
  function run(js,rows=[],index=0){
    const items=rows.map(json=>({json}));
    const result=runInNewContext(js, {
      $input:{all:()=>items,first:()=>items[0]}, $json:rows[0], $runIndex:index,
      $:name=>({first:(branch,idx)=>({json:name==='One row' && branch===1 ? refs[name][idx] : refs[name]})})
    },{timeout:1000});
    return JSON.parse(JSON.stringify(result));
  }
  function code(name,rows,index){
    return run('(()=>{'+node(name,'code').jsCode+'\n})()',rows,index).map(x=>x.json);
  }
  function expr(s,row){
    assert(s.startsWith('={{') && s.endsWith('}}'));
    return run('('+s.slice(3,-2)+')',[row]);
  }
  function api(name,path,row){
    const a=node(name,'httpRequest');
    eq(a.sendHeaders,true);
    eq(a.headerParameters.parameters,[{name:'Authorization',value:"={{ 'Bearer ' + $env.CLIPRELAY_API_KEY }}"}]);
    eq(a.options.redirect.redirect.followRedirects,false);
    if(path==='tasks/'){
      eq(a.method,'GET');
      eq(a.url,"={{ 'https://cliprelayai.com/v1/tasks/' + encodeURIComponent($json.id) }}");
      eq(expr(a.url,{id:'a/b'}),base+'tasks/a%2Fb');
      return;
    }
    eq(a.method,'POST'); eq(a.url,base+path); eq(a.sendBody,true); eq(a.specifyBody,'json');
    return expr(a.jsonBody,row);
  }
  function branch(name,row){
    const c=node(name,'if').conditions;
    eq(c.conditions.length,1); eq(c.options.caseSensitive,true);
    const t=c.conditions[0];
    eq(t.operator,{type:'string',operation:'equals'});
    return expr(t.leftValue,row)===t.rightValue;
  }
  function video(input,p,brief,draft=false){
    const [submit,wait,poll,check,done,failed,refund]=
      ['Submit','Wait','Poll','Check','Completed?','Failed?','Refund record'].map(n=>p+n);
    chain(input,submit,wait,poll,check,done,draft?'Review details':'Download MP4');
    edge(done,failed,1); edge(failed,refund); edge(failed,wait,1);
    eq(api(submit,'video/generations',p==='Final '?{}:brief),brief);
    eq(node(wait,'wait'),{resume:'timeInterval',amount:30,unit:'seconds'});
    api(poll,'tasks/');
    const id=p.trim()+'123',video_url=base+'videos/'+id+'/content?test';
    refs[submit]={id};
    for(const status of ['completed','failed','in_progress']){
      const row={id,status,video_url};
      eq(code(check,[row])[0],row);
      eq(branch(done,row),status==='completed');
      eq(branch(failed,row),status==='failed');
    }
    for(const row of [{id,status:'query_failed'},{id:'other',status:'failed'},{id,status:'completed',video_url:'https://example.org'}])
      assert.throws(()=>code(check,[row]));
    assert.throws(()=>code(check,[{id,status:'in_progress'}],59));
    for(const refund_status of ['refunded','pending_review',undefined]){
      const r=code(refund,[{id,refund_status}])[0];
      eq(r.refund_status,refund_status||'unknown');
      eq(r.message.includes('100%'),refund_status==='refunded');
    }
    if(!draft){
      const a=node('Download MP4','httpRequest');
      eq(a.method??'GET','GET'); eq(a.url,'={{ $json.video_url }}');
      assert(!a.sendHeaders && !a.authentication);
      eq(a.options.response.response,{responseFormat:'file',outputPropertyName:'data'});
    }
  }
  node('Start','manualTrigger');
  if(i===1 || i===4){
    edge('Start','Brief');
    const b=refs.Brief=code('Brief')[0];
    eq(b.model,'seedance-2.5'); assert(b.prompt); eq(b.duration,5);
    eq(b.resolution,i===1?'720p':'480p');
    video('Brief',i===1?'':'Draft ',b,i===4);
    if(i===4){
      chain('Review details','Reviewer POST','Approved?');
      const review=node('Review details','set');
      eq(review.includeOtherFields,true);
      eq(review.assignments.assignments[0].value,'={{ $execution.resumeUrl }}');
      refs['Review details']={id:'draft'};
      const gate=node('Reviewer POST','wait');
      eq([gate.resume,gate.httpMethod,gate.incomingAuthentication,gate.limitWaitTime,gate.limitType,gate.resumeAmount,gate.resumeUnit],
        ['webhook','POST','headerAuth',true,'afterTimeInterval',12,'hours']);
      assert(branch('Approved?',{body:{decision:'approve',task_id:'draft'}}));
      for(const body of [undefined,{}, {decision:'reject',task_id:'draft'}, {decision:'approve',task_id:'other'}, {decision:true,task_id:'draft'}])
        assert(!branch('Approved?',{body}));
      edge('Approved?','No final render',1);
      eq(code('No final render')[0].status,'not_approved');
      video('Approved?','Final ',{...b,resolution:'1080p'});
    }
  }
  if(i===2){
    chain('Start','Product','Storyboard','Ad brief');
    assert.throws(()=>code('Product'),/Configure Product/);
    for(const model of ['seedance-2.5','kling-4.0']){
      const image='https://example.org/photo.jpg';
      const js=node('Product','code').jsCode.replace("const image = ''","const image = '"+image+"'").replace("const model = 'seedance-2.5'","const model = '"+model+"'");
      const product=refs.Product=run('(()=>{'+js+'})()')[0].json;
      const chat=api('Storyboard','chat/completions',product);
      eq(chat.model,'deepseek-v4.1-flash'); eq(chat.messages[1].content,product.facts);
      const b=code('Ad brief',[{choices:[{message:{content:'pan'}}]}])[0];
      eq(b,{model,first_frame_url:image,mode:'frames',aspect_ratio:'9:16',duration:5,resolution:'720p',prompt:'pan'});
      video('Ad brief','',b);
    }
  }
  if(i===3){
    chain('Start','Read rows','Validate batch','One row','Results');
    edge('Batch POST','Validate batch'); edge('One row','Generate image',1);
    chain('Generate image','Image record','One row');
    const sheet=node('Read rows','googleSheets'),hook=node('Batch POST','webhook');
    eq([sheet.operation,sheet.documentId.value,hook.httpMethod,hook.authentication,hook.path],['read','','POST','headerAuth','cliprelay-catalog']);
    eq(node('One row','splitInBatches').batchSize,1); node('Results','noOp');
    const rows=[{prompt:'mug'},{prompt:'cup',resolution:'2K',sku:'C'}];
    const batch=refs['One row']=code('Validate batch',rows);
    eq(code('Validate batch',[{body:{rows}}]),batch); eq(batch.length,2);
    for(const rows of [[],[{}],Array(21).fill({prompt:'x'})])
      assert.throws(()=>code('Validate batch',[{body:{rows}}]));
    batch.forEach((r,j)=>{
      eq(api('Generate image','images/generations',r),{model:'seedream-5.5',prompt:rows[j].prompt,resolution:j?'2k':'1k',n:1,aspect_ratio:'1:1',response_format:'url'});
      eq(code('Image record',[{data:[{url:'test'}]}],j)[0],{...r,url:'test'});
    });
  }
  eq(visited.size,nodes.size);
  eq(w.connections,expected);
  console.log('PASS',file,'('+nodes.size+' nodes)');
}
console.log('4/4 passed offline');
