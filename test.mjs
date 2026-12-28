import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {HOUR,web,postID,heat,candidate,merge,labels,composePrompt,route,hackerNews,parseTrending,recap} from './main.mjs';

const now=Date.parse('2025-01-15T06:00:00Z');
const t=h=>new Date(now+h*HOUR).toISOString();
const row=(overrides={})=>candidate({title:'Sample',platform:'Example',url:'https://example.org/item',
  proof:'https://example.org/list',rank:8,board:'daily',scope:'Daily',at:t(0),...overrides});
const facts={primary:'https://example.org/a',independent:'https://example.net/b',
  checked:true,event:'Sample change',facts:'Example facts',angle:'Example angle'};
function fixture(){
  const q=merge([],[row()],now),c=q[0];
  const go=(act,obj={},h=0)=>route(q,c,act,obj,now+h*HOUR);
  return {q,c,go};
}
test('reject unsafe or credential-bearing links',()=>{
  for(const s of ['javascript:alert(1)','http://example.org','https://a:b'+'@'+'example.org','https://example.org/?access_token=abc'])
    assert.throws(()=>web(s));
  assert.equal(web('https://example.org/?utm_medium=test#hash'),'https://example.org/');
  assert.equal(postID('https://x.com.example.org/post/status/123'),undefined);
});
test('rank boundary and stale evidence',()=>{
  assert.equal(heat(row({rank:10}),null,now).length,1);
  for(const s of [{rank:11},{rank:0},{at:t(-24)},{at:t(1)}]) assert.deepEqual(heat(row(s),null,now),[]);
});
test('original posts and projects use different measures',()=>{
  const high={original:true,rank:null,published:t(-1),comments:200};
  assert.deepEqual(heat(row(high),null,now),['高关注']);
  assert.deepEqual(heat(row({...high,original:false}),null,now),[]);
  assert.deepEqual(heat(row({...high,published:t(-24)}),null,now),[]);
  assert.deepEqual(heat(row({rank:20,stars:500}),null,now),['高关注']);
  assert.deepEqual(heat(row({rank:20,points:200000}),null,now),[]);
});
test('rise needs both thresholds, same source and 1–6h',()=>{
  const late=row({views:30000,rank:12}), early={rank:12,at:t(-1),views:20000};
  assert.match(heat(late,row(early),now)[0],/10000/);
  for(const s of [{views:20001},{views:0},{at:t(-7)},{platform:'Other'},{proof:'https://example.org/different'}])
    assert.deepEqual(heat(late,row({...early,...s}),now),[]);
  assert.deepEqual(heat(row({views:15000,rank:11}),row({...early,views:10000}),now),[]);
});
test('deduplicate URLs and X status IDs, keep snapshots',()=>{
  const q=merge([],[row({at:t(-2),views:15000}),row({views:30000})],now);
  assert.equal(q.length,1);assert.equal(labels(q[0],now).length,2);
  merge(q,[row({url:'https://x.com/demo/status/12345'}),row({url:'https://twitter.com/demo/status/12345?s=20'})]);
  assert.equal(q.length,2);
});
test('hold and reject non-independent evidence; discard is final',()=>{
  const {go}=fixture();go('hold',{reason:'missing'});
  assert.throws(()=>go('select',{...facts,independent:facts.primary}));
  assert.throws(()=>go('select',{...facts,checked:false}));
  go('discard',{reason:'no evidence'});assert.throws(()=>go('select',facts));
});
test('cross-language event key blocks duplicate handoff',()=>{
  const {q,go}=fixture();go('select',facts);
  merge(q,[row({url:'https://example.com/other'})]);
  assert.throws(()=>route(q,q[1],'select',{...facts,event:'sample CHANGE'},now));
});
test('revision invalidates old approval and protects originals',()=>{
  const {go,c}=fixture();go('select',facts);go('draft',{body:'v1'});
  assert.throws(()=>go('approve',{human:true,version:1}));
  go('proof',{version:1,note:'reviewed'});
  assert.throws(()=>go('approve',{human:false,version:1}));
  go('approve',{human:true,version:1});go('return',{version:1,reason:'change'});
  go('draft',{body:'v2'});go('proof',{version:2,note:'reviewed'});
  assert.throws(()=>go('approve',{human:true,version:1}));
  assert.equal(c.versions[0].body,'v1');assert.equal(c.state,'待审核');
  assert.match(composePrompt(c,'short',true),/v2/);
});
test('manual receipt, unique URL, real elapsed time and nullable metrics',()=>{
  const {go,c,q}=fixture();
  go('select',facts);go('draft',{body:'abc'});go('proof',{version:1,note:'ok'});go('approve',{version:1,human:true});
  const rec={version:1,url:'https://x.com/demo/status/12345',time:t(0),checked:true};
  assert.throws(()=>go('publish',{...rec,checked:false}));
  assert.throws(()=>go('publish',{...rec,time:t(1)}));
  assert.throws(()=>go('publish',{...rec,url:'https://example.org'}));
  go('publish',rec);assert.throws(()=>go('publish',rec));
  const copy=structuredClone(c);delete copy.receipt;copy.state='待分发';q.push(copy);
  assert.throws(()=>route(q,copy,'publish',rec,now),/登记/);
  assert.throws(()=>go('measure',{window:24,views:2},23));
  go('measure',{window:24,views:300},24);
  assert.equal(c.metrics[0].savesPerK,null);
  assert.throws(()=>go('measure',{window:24,views:2},25));
  go('measure',{window:168,views:2000,bookmarks:6},168);
  assert.equal(c.metrics[1].savesPerK,3);
});
test('partial HN preserves original positions',async()=>{
  const rows=await hackerNews(async url=>url.includes('topstories')?[1,2]:url.includes('/1.json')?null:
    {id:2,title:'Sample',type:'story',time:now/1000});
  assert.equal(rows[0].rank,2);assert.equal(rows.length,1);
});
test('GitHub daily stars parse; missing layout gives no data',()=>{
  const rows=parseTrending('<article class="Box-row"><h2><a href="/demo/test">Test</a></h2>1,250 stars today</article>');
  assert.equal(rows[0].stars,1250);assert.equal(parseTrending('No results').length,0);
});
test('review excludes blanks and zero views from the weighted rate',()=>{
  const q=[{state:'已发布',metrics:[{window:24,views:700,bookmarks:7}]},
    {state:'已发布',metrics:[{window:24,views:200,bookmarks:null}]},
    {state:'已发布',metrics:[{window:24,views:300,bookmarks:0}]}];
  assert.equal(recap(q,24).savesPerK,7);
  assert.equal(recap(q,168).savesPerK,null);
});
test('single file app ships exactly the same core',()=>{
  const src=readFileSync(new URL('./main.mjs',import.meta.url),'utf8');
  const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
  assert.ok(html.includes(src.split("import {pathToFileURL}")[0]));
});

test('demo UI keeps edits separate from approval and escapes untrusted text',()=>{
  const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
  const fields=new Map();
  const document={getElementById(id){
    if(!fields.has(id)) fields.set(id,{value:'',innerHTML:'',textContent:''});
    return fields.get(id);
  }};
  const window={addEventListener(){},prompt(){return 'retry'}};
  const app=new Function('document','window',html.split('<script>')[1].split('</script>')[0]+
    '\nreturn {el,draw,receive,record:()=>current};')(document,window);
  const click=act=>app.el('desk').onclick({target:{dataset:{act}}});
  assert.equal(app.record().state,'线索');
  for(const [k,v] of Object.entries(facts))app.el(k).value=String(v);
  app.el('confirm').checked=true;click('select');
  app.el('body').value='Short post';click('draft');
  app.el('proofnote').value='checked';click('proof');click('approve');
  assert.equal(app.record().state,'待分发');
  assert.ok(!app.el('desk').innerHTML.includes('data-act="publish"'));
  click('return');assert.equal(app.record().state,'退修');
  app.receive([row({title:'<b>Test</b>'})]);
  assert.ok(app.el('desk').innerHTML.includes('&#60;b&#62;Test&#60;/b&#62;'));
  assert.equal(app.record().versions.length,0);
});

test('brief, writer, revision and checker share the public editorial standard',()=>{
  const guide=readFileSync(new URL('./AGENTS.md',import.meta.url),'utf8');
  const section=guide.split('## 写作与原创标准\n\n')[1].split('\n\n## 热度门槛')[0];
  const [writing,review]=section.split('\n\n## 独立初校步骤\n\n');
  const {go,c}=fixture();
  const brief=composePrompt(c,'');
  assert.match(brief,/未核实的线索只列待补证/);
  go('select',facts);
  const writer=composePrompt(c,'写给小店主');
  go('draft',{body:'draft-one'});
  const checker=composePrompt(c,'',true);
  go('return',{version:1,reason:'internal-note'});
  const revision=composePrompt(c,'');
  for(const prompt of [brief,writer,revision,checker]){
    assert.match(prompt,/产品人和商业案例分析师/);
    assert.match(prompt,/逐段换词、翻译拼接/);
    assert.match(prompt,/正文写明归属/);
    assert.match(prompt,/2–4 个自然段/);
    for(const rule of writing.split('\n\n')) assert.ok(prompt.includes(rule));
  }
  for(const rule of review.split('\n\n')) assert.ok(checker.includes(rule));
  assert.match(checker,/原文缺失时列为待补证/);
  assert.match(checker,/AI 初校不能代替人工通过/);
  assert.match(revision,/退修意见/);
  assert.doesNotMatch(revision,/draft-one|internal-note/);
  assert.match(writer,/写给小店主/);
});
test('review carries current copy and source links without history or approval notes',()=>{
  const {go,c}=fixture();
  go('select',facts);go('draft',{body:'earlier-copy'});
  go('return',{version:1,reason:'internal-note'});
  go('draft',{body:'current-copy'});
  const prompt=composePrompt(c,'a\nb',true);
  const data=JSON.parse(prompt.split('\n').at(-1));
  assert.equal(data.draft,'current-copy');assert.equal(data.version,2);
  assert.equal(data.primary,facts.primary);assert.equal(data.independent,facts.independent);
  assert.equal(data.voice,'a b');
  assert.doesNotMatch(prompt,/earlier-copy|internal-note/);
  assert.equal(c.state,'待初校');
});
