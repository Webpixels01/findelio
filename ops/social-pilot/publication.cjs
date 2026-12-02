const fs = require('node:fs/promises');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { freshDue } = require('./daily.cjs');

const PAGE = '1214470671748634';
const IG = '17841414490532714';
const VERSION = 'v25.0';
const START = '2026-11-25';
const platforms = ['instagram', 'facebook'];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function zurich(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map(p => [p.type, p.value]));
  return { day: [parts.year, parts.month, parts.day].join('-'), hour: Number(parts.hour) };
}

function allowed(day, mode, now) {
  const local = zurich(now);
  return day >= START && day === local.day && (mode === 'prepare' || (mode === 'publish' && local.hour >= 18));
}

async function request(url, token, options = {}) {
  const response = await fetch(url, {
    ...options, headers: { Authorization: 'Bearer ' + token, ...options.headers },
    redirect: 'error', signal: AbortSignal.timeout(90000)
  });
  const result = await response.json();
  if (!response.ok || result.error || result.success === false) {
    const err = result.error || result.debug_info || {};
    const message = String(err.message || err.type || '').replace(/(?:EAA|IGA)[A-Za-z0-9_-]+/g, '[Token]');
    const failure = new Error('Meta HTTP ' + response.status + ' (' + (err.code || 'Upload') + '): ' + message.slice(0, 240));
    failure.rejected = response.status >= 400 && response.status < 500 && ![408,409].includes(response.status) && Boolean(result.error);
    throw failure;
  }
  return result;
}

function meta(token) {
  async function graph(route, params, post = false) {
    const url = new URL('https://graph.facebook.com/' + VERSION + '/' + route);
    if (!post) url.search = new URLSearchParams(params);
    return request(url, token, post ? { method: 'POST', body: new URLSearchParams(params) } : {});
  }
  async function verify() {
    const page = await graph('me', {fields:'id,instagram_business_account{id,username}'});
    const ig = page.instagram_business_account;
    if (page.id !== PAGE || ig?.id !== IG || ig.username !== 'findelio_ch') throw new Error('Meta-Seitenzugang oder Instagram-Zuordnung prüfen.');
  }
  async function create(platform, caption) {
    const ig = platform === 'instagram';
    const result = ig
      ? await graph(IG + '/media', {media_type:'REELS', upload_type:'resumable', caption}, true)
      : await graph(PAGE + '/video_reels', {upload_phase:'start'}, true);
    const id = ig ? result.id : result.video_id;
    if (!/^\d+$/.test(String(id || ''))) throw new Error('Meta lieferte keine Sitzungs-ID.');
    const fallback = 'https://rupload.facebook.com/' + (ig ? 'ig-api-upload/' : 'video-upload/') + VERSION + '/' + id;
    const url = new URL((ig ? result.uri : result.upload_url) || fallback);
    if (url.origin !== 'https://rupload.facebook.com' || url.username || url.password) throw new Error('Unerwarteter Meta-Uploadhost.');
    return { id: String(id), url: url.href };
  }
  async function upload(url, bytes) {
    const result = await request(url, token, { method:'POST', headers:{
      Authorization:'OAuth ' + token, 'Content-Type':'application/octet-stream',
      offset:'0', file_size:String(bytes.length)
    }, body:bytes });
    if (!result.success) throw new Error('Meta hat den Datei-Upload nicht bestätigt.');
  }
  async function status(platform, id) {
    if (platform === 'instagram') {
      const {status_code} = await graph(id, {fields:'status_code'});
      return ({ FINISHED:'ready', PUBLISHED:'published', EXPIRED:'failed', ERROR:'failed' })[status_code] || 'pending';
    }
    const {status:s} = await graph(id, {fields:'status'});
    if (s?.publishing_phase?.publish_status === 'published') return 'published';
    if (s?.publishing_phase?.publish_status === 'draft' && s?.publishing_phase?.status === 'complete') return 'draft';
    if ([s?.video_status,s?.uploading_phase?.status,s?.processing_phase?.status,s?.publishing_phase?.status].some(x => ['expired','error','upload_failed'].includes(x))) return 'failed';
    if (['complete','completed'].includes(s?.uploading_phase?.status) || ['upload_complete','ready'].includes(s?.video_status)) return 'ready';
    return 'pending';
  }
  async function finish(platform, id, caption) {
    if (platform === 'instagram') {
      const result = await graph(IG + '/media_publish', {creation_id:id}, true);
      if (!result.id) throw new Error('Instagram hat keine Medien-ID zurückgegeben.');
      return String(result.id);
    }
    const result = await graph(PAGE + '/video_reels', {
      upload_phase:'finish', video_state:'PUBLISHED', video_id:id, description:caption
    }, true);
    if (!result.success) throw new Error('Facebook hat die Veröffentlichung nicht bestätigt.');
    return String(result.post_id || id);
  }
  return {verify, create, upload, status, finish};
}

// This single-process renderer serializes all jobs. Persist the session before every public side effect.
function canRelease(db, key, mode) {
  if (mode === 'fresh') {
    return Boolean(db.prepare('SELECT 1 FROM fresh_reels WHERE day=?').get(key)) && freshDue(key,new Date());
  }
  return allowed(key,mode);
}

async function deliver(db, key, platform, mode, record, bytes, api) {
  const caption = record.captions?.[platform] ?? record.caption;
  const get = () => db.prepare('SELECT * FROM reel_uploads WHERE day=? AND platform=?').get(key,platform);
  const phase = (value, media = null) => db.prepare('UPDATE reel_uploads SET phase=?, media=COALESCE(?,media) WHERE day=? AND platform=?').run(value,media,key,platform);
  let row = get();
  if (row?.phase === 'done') return {phase:'done', id:row.media || row.session};
  if (row?.phase === 'publishing' || row?.phase === 'accepted') {
    const status = await api.status(platform, row.session);
    if (status === 'published') {
      phase('done');
      return {phase:'done', id:row.media || row.session};
    }
    // The original final request may have succeeded. Never create a second public post on an ambiguous response.
    throw new Error('Veröffentlichung noch nicht bestätigt (' + status + '), Sitzung ' + row.session);
  }
  if (!row || row.phase === 'created') {
    // An interrupted upload can leave an orphan private session. Starting another is safe before finalization.
    const session = await api.create(platform, caption);
    db.prepare('INSERT INTO reel_uploads(day,platform,session,phase) VALUES (?,?,?,?) ON CONFLICT(day,platform) DO UPDATE SET session=excluded.session,phase=excluded.phase,media=NULL').run(key,platform,session.id,'created');
    await api.upload(session.url, bytes);
    phase('uploaded');
    row = get();
  }
  let status;
  for (let attempt=0; attempt<6; attempt++) {
    status = await api.status(platform, row.session);
    if (status !== 'pending' || attempt === 5) break;
    await pause(10000);
  }
  if (status === 'failed') {
    phase('created');
    throw new Error('Unveröffentlichte Upload-Sitzung fehlgeschlagen, neuer Versuch möglich.');
  }
  if (status !== 'ready') throw new Error('Meta verarbeitet die Datei noch (Sitzung ' + row.session + ').');
  if (mode !== 'publish' && mode !== 'fresh') return {phase:'ready', id:row.session};
  if (!canRelease(db,key,mode)) throw new Error('Veröffentlichung ausserhalb des freigegebenen Tages.');
  phase('publishing');
  let media;
  try { media = await api.finish(platform, row.session, caption); }
  catch (error) {
    // Meta rejected this attempt before accepting it. Retry only the same session.
    if (error.rejected) phase('uploaded');
    throw error;
  }
  if (platform === 'instagram') {
    phase('done',media);
    return {phase:'done', id:media};
  }
  phase('accepted',media);
  if (await api.status(platform,row.session) === 'published') {
    phase('done',media);
    return {phase:'done', id:media};
  }
  return {phase:'accepted', id:media};
}

async function publishDay(output, day, mode, loadDaily) {
  const probe = mode === 'probe';
  const db = new DatabaseSync(path.join(output,'daily.sqlite'));
  try {
    db.exec('CREATE TABLE IF NOT EXISTS reel_uploads(day TEXT NOT NULL, platform TEXT NOT NULL, session TEXT NOT NULL, phase TEXT NOT NULL, media TEXT, PRIMARY KEY(day,platform))');
    if (!probe && !canRelease(db,day,mode)) throw new Error('Datum oder Uhrzeit für Findelio nicht freigegeben.');
    const key = probe ? 'test-' + zurich().day : day;
    const completed = db.prepare("SELECT platform,media,session FROM reel_uploads WHERE day=? AND phase='done'").all(key);
    if (completed.length === 2) return {day, complete:true, platforms:completed.map(r=>({platform:r.platform,id:r.media||r.session}))};
    let record;
    if (probe) {
      const folders = await fs.readdir(output);
      const folder = folders.sort().find(name => /^igelschwimmschule-[A-Za-z0-9]{6}$/.test(name));
      if (!folder) throw new Error('Probelauf-Video Igelschwimmschule fehlt.');
      record = {video:folder + '/video.mp4', caption:await fs.readFile(path.join(output,folder,'caption.txt'),'utf8')};
    } else {
      record = await loadDaily();
    }
    if (!record) return {day, mode, waiting:true};
    const api = meta((await fs.readFile('/run/findelio-secrets/meta-page-token','utf8')).trim());
    await api.verify();
    const bytes = await fs.readFile(path.join(output,record.video));
    const result = {};
    const errors = [];
    await Promise.all(platforms.map(async platform => {
      try { result[platform] = await deliver(db,key,platform,mode,record,bytes,api); }
      catch (error) { errors.push(platform + ': ' + error.message); }
    }));
    if (errors.length) throw new Error(errors.join(' | '));
    return { day:key, mode, listingId:record.listingId, platforms:result };
  } finally { db.close(); }
}

module.exports = { publishDay, allowed, deliver, zurich };
