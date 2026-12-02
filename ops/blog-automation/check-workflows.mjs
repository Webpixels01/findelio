import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import * as runtime from './runtime.mjs';

const folder=new URL('../../output/blog-automation/',import.meta.url);
const original=JSON.parse(await readFile(new URL('../blog/firma-gruenden-schweiz-2026-11-29/directus-drafts.json',folder),'utf8'));
const sourceUrls=[
  'https://www.kmu.admin.ch/de/checkliste-gruendung-eines-einzelunternehmens-einer-gmbh-oder-ag',
  'https://www.kmu.admin.ch/de/gmbh-haftung-stammkapital-gruendung',
  'https://www.estv.admin.ch/de/mwst-steuerpflicht',
];
const posts=original.map(p=>({...p,body:p.body.replace(/\[([^\]]+)\]\((https:\/\/[^)]+)\)/g,(match,label,url)=>sourceUrls.includes(url)||url.startsWith('https://findelio.ch/')?match:label)}));
const sources=sourceUrls.map((url,index)=>({title:['SECO: Gründungscheckliste','SECO: GmbH','ESTV: Mehrwertsteuer'][index],url}));
const config={run_key:'2026-w48',week_year:2026,week_number:48,research_date:'2026-11-29',locales:runtime.locales};
const invoke=(fn,input,references={})=>{
  globalThis.$input={first:()=>({json:input})};
  globalThis.$=name=>{
    if(!(name in references))throw new Error('Missing test reference: '+name);
    return {first:()=>({json:references[name]}),item:{json:references[name]}};
  };
  return fn();
};
const modelResponse=value=>({status:'completed',output:[{type:'web_search_call',status:'completed'},{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
const context=invoke(runtime.prepareContext,{data:[]},{'Redaktionsplan':config})[0].json;
const masterRaw=modelResponse({post:posts.find(p=>p.locale==='de-ch'),sources,image_prompt:'Contemporary editorial illustration of Swiss founders planning their business in a calm workspace. No text, logos or watermarks.'});
const master=invoke(runtime.validateMaster,masterRaw,{'Thema und Wochenserie':context})[0].json;
const translationsRaw=modelResponse({posts:posts.filter(p=>p.locale!=='de-ch')});
const references={'Recherche prüfen':master,'Titelbild hochladen':{data:{id:'98cc2fe8-9fcf-4b9c-9ef7-279563e9cfcf'}}};
const translations=invoke(runtime.validateTranslations,translationsRaw,references)[0].json;
assert.equal(translations.posts.length,16);
assert(translations.posts.every(p=>p.status==='draft'&&p.published_at===null));
assert.equal(new Set(translations.posts.map(p=>p.id)).size,16);
const bundle=invoke(runtime.normalizeBundle,{data:translations.posts},{'Thema und Wochenserie':context,'Alle Sprachfassungen prüfen':translations})[0].json;
const published=translations.posts.map(p=>({...p,status:'published',published_at:'2026-11-29T08:00:00.000Z'}));
invoke(runtime.checkPublication,{data:published},{'Gespeicherte Serie prüfen':bundle});
const resumed=invoke(runtime.prepareContext,{data:published},{'Redaktionsplan':config})[0].json;
assert.equal(resumed.needs_generation,false);
const resumedBundle=invoke(runtime.normalizeBundle,{}, {'Thema und Wochenserie':resumed})[0].json;
assert.equal(resumedBundle.german_post_id,bundle.german_post_id);
assert.throws(()=>invoke(runtime.prepareContext,{data:published.slice(0,3)},{'Redaktionsplan':config}),/Unvollständige/);
const incomplete=structuredClone(translationsRaw);
const parsed=JSON.parse(incomplete.output[1].content[0].text);parsed.posts.pop();incomplete.output[1].content[0].text=JSON.stringify(parsed);
assert.throws(()=>invoke(runtime.validateTranslations,incomplete,references),/15 vollständige/);
const altered=structuredClone(translationsRaw);
const changed=JSON.parse(altered.output[1].content[0].text);changed.posts[0].body=changed.posts[0].body.replace("CHF 20'000","CHF 25'000");altered.output[1].content[0].text=JSON.stringify(changed);
assert.throws(()=>invoke(runtime.validateTranslations,altered,references),/CHF-Beträge/);
const noSearch={...masterRaw,output:masterRaw.output.filter(o=>o.type!=='web_search_call')};
assert.throws(()=>invoke(runtime.validateMaster,noSearch,{'Thema und Wochenserie':context}),/Webrecherche/);
const german=published.find(p=>p.locale==='de-ch');
const socialContext=invoke(runtime.prepareSocial,{data:german},{'Offene Veröffentlichungen':bundle})[0].json;
assert.equal(socialContext.ready,true);
assert.equal(invoke(runtime.prepareSocial,{data:{...german,status:'draft'}},{'Offene Veröffentlichungen':bundle})[0].json.ready,false);
const socialText='Eine Firma in der Schweiz gründen: Welche Rechtsform passt zum Vorhaben, welche Anmeldungen sind nötig und wie lässt sich der Start vorbereiten? Unser neuer Ratgeber erklärt die wichtigsten Schritte und hilft mit einer praktischen Checkliste bei der Planung.\n\nDu findest darin Hinweise zu Kapital, Handelsregister, AHV und Mehrwertsteuer sowie Links zu den zuständigen Schweizer Stellen.\n\n#Firmengründung #Schweiz #KMU';
const socialRaw=modelResponse({language:'de-ch',text:socialText});
const socialChecked=invoke(runtime.validateSocial,socialRaw,{'Veröffentlichten deutschen Artikel prüfen':socialContext})[0].json;
assert(socialChecked.linkedin_text_de.endsWith(bundle.article_url));
const structuredResponse=raw=>{
  const response=structuredClone(raw);
  for(const message of response.output.filter(part=>part.type==='message'))for(const content of message.content??[])if(content.type==='output_text')content.text=JSON.parse(content.text);
  return response;
};
assert.deepEqual(invoke(runtime.validateMaster,structuredResponse(masterRaw),{'Thema und Wochenserie':context})[0].json,master);
assert.deepEqual(invoke(runtime.validateTranslations,structuredResponse(translationsRaw),references)[0].json,translations);
assert.deepEqual(invoke(runtime.validateSocial,structuredResponse(socialRaw),{'Veröffentlichten deutschen Artikel prüfen':socialContext})[0].json,socialChecked);
assert.throws(()=>invoke(runtime.validateSocial,modelResponse({language:'en',text:socialText}),{'Veröffentlichten deutschen Artikel prüfen':socialContext}),/deutscher/);
assert.throws(()=>invoke(runtime.checkPublicPage,{statusCode:200,body:'Andere Webseite'},{'Deutschen LinkedIn-Text prüfen':socialChecked}),/nicht verifiziert/);
const page={statusCode:200,body:'<link rel="canonical" href="'+bundle.article_url+'">'};
const claim=invoke(runtime.checkPublicPage,page,{'Deutschen LinkedIn-Text prüfen':socialChecked})[0].json;
assert.equal(claim.status,'posting');
const sent=invoke(runtime.captureLinkedInResult,{urn:'urn:li:share:simulation'},{'Öffentliche Artikelseite prüfen':claim})[0].json;
assert.equal(sent.status,'posted');
const item=json=>[{json}];
const generationPins={
  'Montag 09 Uhr Schweiz':item({}),
  'Blog manuell starten':item({}),
  'Wochenlauf bereits vorhanden':item({}),
  'Vorhandene Blogthemen lesen':item({data:[]}),
  'Recherchieren und deutschen Artikel schreiben':item(masterRaw),
  'Sprachneutrales Titelbild erzeugen':item({}),
  'Titelbild hochladen':item({data:{id:claim.cover_image}}),
  'Alle 15 Übersetzungen erstellen':item(translationsRaw),
  '16 Entwürfe in Directus speichern':item({data:translations.posts}),
  'Alle 16 Sprachfassungen veröffentlichen':item({data:published}),
  'Deutschen LinkedIn-Beitrag einplanen':item(bundle),
};
const linkedinPins={
  'Veröffentlichungen alle 15 Minuten prüfen':item({}),
  'LinkedIn manuell prüfen':item({}),
  'Offene Veröffentlichungen':item(bundle),
  'Deutschen Artikel aus Directus lesen':item({data:german}),
  'LinkedIn-Beitrag nur auf Deutsch erstellen':item(socialRaw),
  'Öffentliche Artikelseite abrufen':item(page),
  'Versand vor LinkedIn markieren':item(claim),
  'Veröffentlichtes Titelbild laden':item({}),
  'Auf Findelio nur Deutsch posten':item({urn:'urn:li:share:simulation'}),
  'Erfolgreichen LinkedIn-Beitrag speichern':item(sent),
};
await writeFile(new URL('generation.test-pins.json',folder),JSON.stringify(generationPins));
await writeFile(new URL('linkedin.test-pins.json',folder),JSON.stringify(linkedinPins));
await writeFile(new URL('local-checks.json',folder),JSON.stringify({status:'passed',checks:['16 complete draft translations','unique weekly article IDs','resume existing complete series','reject partial series','reject missing translations','reject changed CHF amounts','require actual web-search output','only published German article proceeds','reject non-German LinkedIn output','require matching public canonical URL','record posting before send and posted after response','accept structured research response','accept structured translations response','accept structured LinkedIn response'],external_actions_executed:false},null,2));
console.log('14 Inhalts- und Ablaufprüfungen bestanden; simulierte n8n-Eingaben erzeugt. Keine externen Schreibaktionen.');
