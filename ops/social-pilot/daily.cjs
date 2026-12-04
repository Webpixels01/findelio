const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const { randomInt } = require('node:crypto');
const { reserveVariation } = require('./variation.cjs');

// Names are read from the German version of the public profile.
const translations = [
  ['Slowakisch','sk','Vitajte na Findelio,','Iba nevyhnutné','Objavte tento firemný profil na Findelio'],
  ['Tschechisch','cs','Vítejte na Findelio,','Pouze nezbytné','Objevte tuto firmu na Findelio'],
  ['Ungarisch','hu','Üdvözlünk a Findelión,','Csak szükséges','Fedezd fel a céget a Findelión'],
  ['Polnisch','pl','Witamy w Findelio,','Tylko niezbędne','Poznaj tę firmę na Findelio'],
  ['Russisch','ru','Добро пожаловать в Findelio,','Только необходимые','Узнайте больше о компании на Findelio'],
  ['Portugiesisch','pt-pt','Boas-vindas,','Apenas necessários','Conheça esta empresa no Findelio'],
  ['Rumänisch','ro','Bun venit pe Findelio,','Doar necesare','Descoperă această companie pe Findelio'],
  ['Vietnamesisch','vi','Chào mừng đến với Findelio,','Chỉ cookie cần thiết','Khám phá doanh nghiệp này trên Findelio'],
  ['Italienisch','it','Benvenuti su Findelio,','Solo i necessari','Scopri questa attività su Findelio'],
  ['Französisch','fr','Bienvenue sur Findelio,','Uniquement les nécessaires','Découvrez cette entreprise sur Findelio'],
  ['Ukrainisch','uk','Вітаємо на Findelio,','Лише необхідні','Дізнайтеся більше про компанію на Findelio'],
  ['Bosnisch','bs','Dobro došli na Findelio,','Samo neophodni','Upoznajte ovu firmu na Findeliju'],
  ['Serbisch','sr','Dobro došli na Findelio,','Samo neophodni','Upoznajte ovu firmu na Findeliju'],
  ['Slowenisch','sl','Dobrodošli na Findeliu,','Samo nujni','Spoznajte podjetje na Findeliu'],
  ['Englisch','en','Welcome,','Necessary only','Discover this business on Findelio'],
  ['Deutsch','de-ch','Herzlich willkommen,','Nur notwendige','Jetzt auf Findelio entdecken'],
];
const locales = new Map(translations.map(([name,locale,welcome,cookie,intro]) => [name,{locale,welcome,cookie,intro}]));
function languageFor(names, counts = new Map()) {
  const options = names.filter(name => name !== 'Deutsch' && name !== 'Englisch' && locales.has(name));
  if (options.length) {
    const count = name => counts.get(locales.get(name).locale) || 0;
    options.sort((a,b) => count(a) - count(b) || Number(b === 'Slowakisch') - Number(a === 'Slowakisch'));
    return locales.get(options[0]);
  }
  if (names.includes('Englisch')) return locales.get('Englisch');
  if (names.includes('Deutsch') || names.includes('Schweizerdeutsch')) return locales.get('Deutsch');
}

function listingId(html) {
  // Findelio passes its persistent Directus ID to the profile metrics component.
  const match = /"listingIds":\["([0-9a-f-]{36})"\],"event":"profile_views"/i.exec(html.replaceAll('\\"','"'));
  if (!match) throw new Error('Stabile Findelio-Eintrags-ID fehlt');
  return match[1];
}
const localClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hourCycle: 'h23'
});

function slotFor(date) {
  const parts = Object.fromEntries(localClock.formatToParts(date).map(p => [p.type,p.value]));
  const day = [parts.year,parts.month,parts.day].join('-');
  const time = parts.hour + parts.minute + parts.second + parts.fractionalSecond;
  if (time <= '180000000') return day;
  return new Date(Date.parse(day) + 86400000).toISOString().slice(0,10);
}

function shuffled(list) {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

async function catalogue(since, now) {
  const rows = [];
  for (;;) {
    const filter = {status:{_eq:'published'}};
    if (since) filter.published_at = {_gte:since, _lte:now.toISOString()};
    const url = new URL('https://cms.findelio.ch/items/listings');
    url.search = new URLSearchParams({filter:JSON.stringify(filter),fields:'id,slug,published_at,spoken_languages.spoken_languages_id.name',sort:'id',limit:'100',offset:String(rows.length)});
    const res = await fetch(url, {signal:AbortSignal.timeout(30000)});
    if (!res.ok) throw new Error('Öffentliche Firmenliste: HTTP ' + res.status);
    const {data} = await res.json();
    if (!Array.isArray(data)) throw new Error('Ungültige Firmenliste');
    if (!data.length) return rows;
    rows.push(...data);
  }
}

function openLedger(output) {
  const db = new DatabaseSync(path.join(output,'daily.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, listing_id TEXT UNIQUE NOT NULL, slug TEXT NOT NULL, locale TEXT NOT NULL, result TEXT);
    CREATE TABLE IF NOT EXISTS reel_scan (id INTEGER PRIMARY KEY CHECK(id=1), first_slot TEXT NOT NULL, checked_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS fresh_reels (day TEXT PRIMARY KEY, published_at TEXT NOT NULL);`);
  return db;
}

function reserve(db, row, slot, fresh) {
  if (!/^[a-z0-9-]+$/.test(row.slug) || !/^[a-f0-9-]{36}$/.test(row.id)) return false;
  if (db.prepare('SELECT 1 FROM days WHERE listing_id=? OR slug=?').get(row.id,row.slug)) return false;
  const counts = new Map(db.prepare('SELECT locale, COUNT(*) AS uses FROM days GROUP BY locale').all().map(r=>[r.locale,r.uses]));
  const language = languageFor((row.spoken_languages || []).map(l=>l.spoken_languages_id?.name), counts);
  if (!language) return false;
  const key = fresh && db.prepare('SELECT 1 FROM days WHERE day=?').get(slot) ? slot + '/' + row.id : slot;
  const inserted = db.prepare('INSERT OR IGNORE INTO days(day,listing_id,slug,locale) VALUES (?,?,?,?)').run(key,row.id,row.slug,language.locale);
  if (fresh && inserted.changes) db.prepare('INSERT INTO fresh_reels(day,published_at) VALUES (?,?)').run(key,row.published_at);
  return Boolean(inserted.changes);
}

async function discover(db, now = new Date(), read = catalogue, requestedDay) {
  const slot = slotFor(now);
  const initial = requestedDay && requestedDay < slot ? requestedDay : slot;
  db.prepare('INSERT OR IGNORE INTO reel_scan VALUES (1,?,?)').run(initial,now.toISOString());
  const scan = db.prepare('SELECT * FROM reel_scan WHERE id=1').get();
  // Overlap covers both Zurich offsets and lets a delayed CMS response be picked up again.
  const since = new Date(Date.parse(scan.checked_at) - 2 * 86400000).toISOString();
  const rows = await read(since,now);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of rows.sort((a,b)=>Date.parse(a.published_at)-Date.parse(b.published_at))) {
      const stamp = Date.parse(row.published_at);
      if (!Number.isFinite(stamp) || stamp > now.getTime()) continue;
      const due = slotFor(stamp);
      if (due >= scan.first_slot) reserve(db,row,due,true);
    }
    db.prepare('UPDATE reel_scan SET checked_at=? WHERE id=1').run(now.toISOString());
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

function freshDue(key, now) {
  // At exactly 18:00 the slot ending at this instant is due as well.
  return key.includes('/') || key < slotFor(now.getTime() + 1);
}

async function pendingFresh(output, now = new Date(), read = catalogue) {
  const db = openLedger(output);
  try {
    await discover(db,now,read);
    const uploads = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='reel_uploads'").get();
    const pending = uploads ? "WHERE (SELECT count(*) FROM reel_uploads u WHERE u.day=f.day AND u.phase='done') < 2" : '';
    return db.prepare('SELECT day FROM fresh_reels f ' + pending + ' ORDER BY published_at').all()
      .filter(row=>freshDue(row.day,now)).map(row=>({key:row.day}));
  } finally { db.close(); }
}

async function prepareDaily(day, output, render, read = catalogue, now = new Date()) {
  const db = openLedger(output);
  try {
    const lookup = () => db.prepare('SELECT * FROM days WHERE day=?').get(day);
    let entry = lookup();
    if (!entry && !day.includes('/')) {
      await discover(db,now,read,day);
      entry = lookup();
      if (!entry && freshDue(day,now)) {
        const rows = await read(null,now);
        for (const row of shuffled(rows)) {
          if (row.published_at && (Date.parse(row.published_at) > now.getTime() || slotFor(Date.parse(row.published_at)) > day)) continue;
          if (reserve(db,row,day,false)) break;
        }
        entry = lookup();
        if (!entry) throw new Error('Keine weiteren geeigneten veröffentlichten Einträge verfügbar');
      }
    }
    if (!entry) return null;
    if (entry.result) return JSON.parse(entry.result);
    const config = Array.from(locales.values()).find(l=>l.locale === entry.locale);
    const variation = reserveVariation(db,day);
    const result = await render(entry.slug,{...config,...variation},entry.listing_id);
    const record = {...result, day, listingId:entry.listing_id};
    db.prepare('UPDATE days SET result=? WHERE day=? AND result IS NULL').run(JSON.stringify(record),day);
    return JSON.parse(lookup().result);
  } finally { db.close(); }
}
module.exports = {prepareDaily, pendingFresh, listingId, languageFor, freshDue, slotFor, catalogue};
