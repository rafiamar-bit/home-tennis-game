// attempts.test.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Vector3:V}=require('three');
const journal=import('../src/attempts.mjs');
const strokes=import('../src/swing.mjs');

test('split a training session by total attachment size and attachment count without losing attempts',async()=>{
  const {batches}=await journal;
  const rows=Array.from({length:25},(_,i)=>({id:i,size:(i<3?7:0.1)*1024*1024}));
  const split=batches(rows);
  assert.deepEqual(split.flat(),rows);
  assert.deepEqual(split.map(g=>g.length),[2,16,7]);
  assert.deepEqual(batches([]),[]);
});
test('classify camera loss separately from a late swing and a stationary hand',async()=>{
  const {reasonFor}=await journal;
  const base={poses:[{},{}],invalid:0,peak:.1};
  assert.equal(reasonFor(base),'idle');
  assert.equal(reasonFor({...base,invalid:1}),'tracking');
  assert.equal(reasonFor({...base,ended:'lost'}),'lost');
  assert.equal(reasonFor({...base,swing:{offset:245}}),'timing');
  assert.equal(reasonFor({...base,peak:3,closest:[.32,.12,.01]}),'outside');
  assert.equal(reasonFor({...base,uncertain:true,shot:{method:'assist'}}),'assist');
});
test('the report matches clip names and preserves a data-only attempt',async()=>{
  const {attachments}=await journal;
  const store=['video/webm','video/mp4',''].map((mime,i)=>({
    blob:mime?new Blob(['test-'+i],{type:mime}):null,
    d:{mime,number:i+1,poses:[],invalid:0,bytes:mime?6:0}
  }));
  const {files,summary}=await attachments({get:async i=>store[i]},[{id:0},{id:1},{id:2}]);
  assert.deepEqual(files.map(f=>f.name),['swing-001.webm','swing-002.mp4','tennis-report.json']);
  assert.equal(await files[1].text(),'test-1');
  assert.deepEqual(JSON.parse(await files[2].text()).attempts.map(d=>d.filename),[files[0].name,files[1].name,null]);
  assert.match(summary,/נתונים בלבד/);
});
test('repeated 6 Hz samples can establish a swing but an isolated gap or a backward wrist cannot',async()=>{
  const {StrokeWindow}=await strokes;
  const w=new StrokeWindow();
  const frame=(t,x=.6,z=0)=>w.push({t,hand:'R',wr:new V(x,0,z),
    velocity:new V(),f:{center:new V(x+.3,1,11.7+z)}},0,.96);
  frame(0);frame(167);frame(334);
  assert.equal(frame(501,.37,-.08),true);
  assert.ok(w.candidate({t:407,p:new V(.8,1,11.6),v:new V(0,0,9)},true));
  assert.equal(w.candidate({t:107,p:new V(.8,1,11.6),v:new V(0,0,9)},true),null);
  w.clear();frame(0);frame(32);frame(68);
  assert.equal(frame(235,.39,-.08),false);
  assert.equal(w.lastSwing,null);
  w.clear();frame(0);
  assert.equal(frame(75,.45,.2),false);
});
test('contact time comes from a crossing of the incoming ball, without extrapolation',async()=>{
  const {passPlane}=await strokes;
  const flight=[10,11,12].map((z,i)=>({t:i*10,p:{z},v:{z:9}}));
  assert.equal(passPlane(flight,11.5),15);
  assert.equal(passPlane(flight,12.1),null);
  flight[2].v.z=-9;
  assert.equal(passPlane(flight,11.5),null);
});
