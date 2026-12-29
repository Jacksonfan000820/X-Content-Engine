import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {HOUR,web,postID,heat,candidate,merge,labels,composePrompt,route,hackerNews,parseTrending,collect,rankingText,recap} from './main.mjs';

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
  assert.match(app.el('desk').innerHTML,/选题策划卡/);
  const draftView=app.el('desk').innerHTML;
  const example=draftView.indexOf('店主把订单收据导进去');
  assert.ok(example>=0 && draftView.indexOf('单看运费有什么用')>example);
  app.el('plan').value='<b>sample-plan</b>';
  app.el('body').value='Short post';click('draft');
  assert.match(app.el('desk').innerHTML,/逻辑校对清单/);
  assert.match(app.el('desk').innerHTML,/产品稿加做读者复述检查/);
  assert.ok(app.el('desk').innerHTML.includes('&#60;b&#62;sample-plan&#60;/b&#62;'));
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
    assert.match(prompt,/一句话主旨/);
    for(const name of ['抽丝剥茧型','产品拆解型','商业算账型','认知反转型','亲身代入型','生活观察型'])
      assert.ok(prompt.includes(name));
    assert.match(prompt,/不按字数退稿/);
    assert.doesNotMatch(prompt,/通常\s*100[–-]160/);
    for(const rule of writing.split('\n\n')) assert.ok(prompt.includes(rule));
  }
  for(const rule of review.split('\n\n')) assert.ok(checker.includes(rule));
  assert.match(checker,/上一段如何引出下一段/);
  assert.match(checker,/试删末段/);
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

const article=(period='today',total='2,048',added='512')=>
  '<article class="Box-row"><h2><a href="/sample/project">Project</a></h2>'+
  '<a href="/sample/project/forks">777</a><a class="Link" href="/sample/project/stargazers">'+
  '<svg><title>star</title></svg> '+total+'</a><span>'+added+' stars '+period+'</span></article>';
test('rank, gain and total reach both writer and reviewer without confusing forks',()=>{
  const [s]=parseTrending(article(),t(0));
  assert.equal(rankingText(s),'第1名，单日新增 512 星，累计 2,048 星');
  const c=merge([],[s],now)[0];
  route([c],c,'select',facts,now);
  c.source={...s,stars:900};
  for(const review of [false,true]){
    const data=JSON.parse(composePrompt(c,'',review).split('\n').at(-1));
    assert.equal(data.ranking.stars,512);assert.equal(data.ranking.totalStars,2048);
    assert.equal(data.ranking.proof,s.proof);assert.equal(data.ranking.at,t(0));
    assert.equal(data.ranking.rank,1);assert.equal(data.summary,rankingText(s));
  }
});
test('omit unknown counts, retain zero, never turn weekly or monthly gains into daily heat',()=>{
  for(const bad of ['','8k','1,2','1.2k']) {
    const [s]=parseTrending(article('today',bad,'0'),t(0));
    assert.equal(s.totalStars,undefined);
    assert.equal(rankingText(s),'第1名，单日新增 0 星');
  }
  for(const [period,window] of [['this week','weekly'],['this month','monthly']]){
    const [s]=parseTrending(article(period),t(0),window);
    assert.equal(s.periodStars,512);assert.equal(s.stars,undefined);
    assert.deepEqual(heat(s,null,now),[]);
    assert.deepEqual(parseTrending(article(period),t(0),'daily'),[]);
  }
  assert.equal(rankingText(row({board:'sample',metric:'次下载',dailyCount:100,totalCount:2000})),'样本或评测范围内，第8名，累计 2,000次下载');
  assert.equal(rankingText(row({metric:'次下载',dailyCount:0,totalCount:2000})),'第8名，单日新增 0次下载，累计 2,000次下载');
});
test('three verticals, deduplicated context, missing sources, and no rank qualification for sample',async()=>{
  const scan=await collect(async url=>{
    if(url.includes('topstories')) throw Error('offline');
    if(url.includes('trending')) return article(url.includes('weekly')?'this week':url.includes('monthly')?'this month':'today');
    const topic=new URL(url).searchParams.get('q').split(' ')[0].split(':')[1];
    if(topic==='seedance')return {incomplete_results:true,items:[]};
    return {incomplete_results:false,items:[{full_name:'sample/project',stargazers_count:2048},
      {full_name:'sample/'+topic,stargazers_count:5}]};
  });
  assert.equal(scan.partial,true);
  assert.equal(scan.coverage.filter(s=>!s.available).length,2);
  const [first,...rest]=scan.items;
  assert.equal(first.board,'daily');assert.equal(first.contextBoards.length,7);
  assert.equal(rest.length,5);
  for(const area of ['AI 视频','小游戏','独立开发'])assert.ok(rest.some(s=>s.scope.includes(area)));
  for(const s of rest){
    assert.equal(s.rank,2);assert.equal(s.totalStars,5);assert.equal(s.stars,undefined);
    assert.deepEqual(heat(s,null,Date.parse(scan.at)),[]);
  }
  assert.deepEqual((await collect(async()=>{throw Error('offline')})).items,[]);
});

test('repository descriptions cannot supply daily gains or overwrite a sample rank',()=>{
  const html=article().replace('</h2>','</h2><p>9,999 stars today</p>');
  assert.equal(parseTrending(html,t(0))[0].stars,512);
  const prior=row({at:t(-1),board:'sample',rank:12,totalStars:100});
  assert.deepEqual(heat(row({rank:12,totalStars:300}),prior,now),[]);
});

test('planning notes stay with their version and out of prompts and approved copy',()=>{
  const {go,c}=fixture();
  go('select',facts);
  go('draft',{body:'v1',plan:'private-outline-one'});
  go('return',{version:1,reason:'new angle'});
  assert.doesNotMatch(composePrompt(c,''),/private-outline/);
  const body='示例'.repeat(420);
  go('draft',{body,plan:'private-outline-two'});
  assert.deepEqual(c.versions.map(v=>v.plan),['private-outline-one','private-outline-two']);
  assert.doesNotMatch(composePrompt(c,'',true),/private-outline/);
  go('proof',{version:2,note:'checked'});
  go('approve',{version:2,human:true});
  assert.equal(c.versions.at(-1).body,body);
});

test('product examples precede analysis in briefs, writing, revisions and independent review',()=>{
  const {go,c}=fixture();
  const brief=composePrompt(c,'');
  go('select',facts);
  const writer=composePrompt(c,'简洁');
  go('draft',{body:'Example'});
  const review=composePrompt(c,'',true);
  go('return',{version:1,reason:'missing use case'});
  const revision=composePrompt(c,'');
  for(const prompt of [brief,writer,revision,review]){
    assert.match(prompt,/先让读者看懂产品，再分析背后的逻辑/);
    assert.match(prompt,/用一个具体例子讲清用法/);
    assert.match(prompt,/没测过该产品的研究只能作背景/);
    assert.match(prompt,/非产品题不硬套/);
    assert.match(prompt,/周期排名、单日新增和累计数据/);
  }
  assert.match(review,/只读进入分析前的正文/);
  assert.match(review,/都退修并指出缺哪一步/);
  assert.doesNotMatch(writer,/产品稿加做读者复述检查/);
});
