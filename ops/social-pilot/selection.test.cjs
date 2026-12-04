const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { prepareDaily, pendingFresh, slotFor, freshDue } = require('./daily.cjs');
const { deliver } = require('./publication.cjs');

const day = '2026-12-03';
function listing(n, stamp) {
  return {id:'00000000-0000-4000-8000-' + String(n).padStart(12,'0'),slug:'firma-' + n,published_at:stamp,
    spoken_languages:['Deutsch','Rumänisch'].map(name=>({spoken_languages_id:{name}}))};
}
function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(),'findelio-auswahl-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const db = new DatabaseSync(path.join(dir,'daily.sqlite'));
  t.after(()=>db.close());
  const rows = [listing(1,null),listing(2,'2026-10-01T12:00:00Z')];
  const read = async since=>since ? rows.filter(r=>r.published_at && Date.parse(r.published_at)>=Date.parse(since)) : rows;
  const render = async (slug,config)=>({slug,locale:config.locale});
  const prepare = iso=>prepareDaily(day,dir,render,read,new Date(iso));
  const poll = iso=>pendingFresh(dir,new Date(iso),read);
  return {db,rows,prepare,poll,dir,read,render};
}
test('Swiss cut-off includes 18:00 exactly, in winter, summer and across both DST changes',()=>{
  for (const [utc,slot] of [
    ['2026-12-02T17:00:00.000Z','2026-12-02'],['2026-12-02T17:00:00.001Z',day],
    ['2026-03-28T17:01:00Z','2026-03-29'],['2026-03-29T16:00:01Z','2026-03-30'],
    ['2026-10-24T16:01:00Z','2026-10-25'],['2026-10-25T17:00:01Z','2026-10-26']
  ]) assert.equal(slotFor(new Date(utc)),slot);
  assert.equal(freshDue(day,new Date(day+'T16:59:59Z')),false);
  assert.equal(freshDue(day,new Date(day+'T17:00:00Z')),true);
});
test('first fresh listing goes in the evening slot, extras survive retries and restarts',async t=>{
  const {db,rows,prepare,poll,dir,read,render} = setup(t);
  rows.push(listing(3,'2026-12-02T17:00:00Z'), listing(4,'2026-12-02T17:01:00Z'),
            listing(5,'2026-12-03T15:00:00Z'), listing(6,'2026-12-03T17:01:00Z'));
  assert.deepEqual(await poll('2026-12-02T17:10:00Z'),[]);
  const extra = day+'/'+rows[4].id;
  assert.deepEqual(await poll('2026-12-03T16:00:00Z'),[{key:extra}]);
  const record = await prepare('2026-12-03T16:45:00Z');
  assert.equal(record.slug,'firma-4');
  assert.equal(record.locale,'ro');
  assert.deepEqual(await prepare('2026-12-03T17:00:00Z'),record);
  assert.equal((await prepareDaily(extra,dir,render,read)).slug,'firma-5');
  db.exec('CREATE TABLE reel_uploads(day TEXT,platform TEXT,phase TEXT,session TEXT,media TEXT,PRIMARY KEY(day,platform))');
  db.prepare("INSERT INTO reel_uploads VALUES (?,'instagram','done','1','1')").run(extra);
  assert.deepEqual(await poll('2026-12-03T17:01:00Z'),[{key:day},{key:extra}]);
  db.prepare("INSERT INTO reel_uploads VALUES (?,'facebook','done','2','2')").run(extra);
  assert.deepEqual(await poll('2026-12-03T17:02:00Z'),[{key:day}]);
  assert.equal(db.prepare("SELECT slug FROM days WHERE day='2026-12-04'").get().slug,'firma-6');
  assert.equal(db.prepare('SELECT count(*) AS n FROM days').get().n,3);
});
test('fresh at 17:59 beats old profiles even after an empty preparation run',async t=>{
  const {rows,prepare}=setup(t);
  assert.equal(await prepare(day+'T16:45:00Z'),null);
  rows.push(listing(7,day+'T16:59:00Z'));
  assert.equal((await prepare(day+'T17:00:01Z')).slug,'firma-7');
});
test('random fallback supports undated legacy listings, excludes previous IDs and future slots',async t=>{
  const {db,rows,prepare,poll}=setup(t);
  await poll(day+'T16:45:00Z');
  db.prepare('INSERT INTO days VALUES (?,?,?,?,NULL)').run('2026-12-01',rows[1].id,'alter-slug','de-ch');
  rows.push(listing(8,day+'T17:00:01Z'));
  assert.equal((await prepare(day+'T18:00:00Z')).slug,'firma-1');
  assert.equal(db.prepare('SELECT count(*) AS n FROM fresh_reels').get().n,1);
});
test('a multi-day outage does not lose additional eligible listings',async t=>{
  const {poll,rows}=setup(t);
  await poll('2026-12-02T17:05:00Z');
  rows.push(listing(4,day+'T09:00:00Z'),listing(5,day+'T10:00:00Z'));
  assert.deepEqual(await poll('2026-12-09T08:00:00Z'),[{key:day},{key:day+'/'+rows.at(-1).id}]);
});
test('a completed Instagram upload for an extra is not repeated while Facebook retries',async t=>{
  const {db,rows,poll}=setup(t);
  rows.push(listing(4,day+'T09:00:00Z'),listing(5,day+'T10:00:00Z'));
  const [{key}]=await poll(day+'T12:00:00Z');
  db.exec('CREATE TABLE reel_uploads(day TEXT,platform TEXT,phase TEXT,session TEXT,media TEXT,PRIMARY KEY(day,platform))');
  db.prepare("INSERT INTO reel_uploads VALUES (?,'instagram','done','1','1')").run(key);
  const finished=[];
  const api={create:async()=>({id:'2',url:'mock-upload'}),upload:async()=>{},status:async()=>finished.length?'published':'ready',finish:async(p,id)=>{finished.push(p);return id;}};
  for(const platform of ['instagram','facebook','facebook']) await deliver(db,key,platform,'fresh',{caption:'Test'},Buffer.alloc(0),api);
  assert.deepEqual(finished,['facebook']);
});
