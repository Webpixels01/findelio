export const locales = ['de-ch','en','sk','cs','hu','pl','ru','pt-pt','ro','vi','it','fr','uk','bs','sr','sl'];

export function prepareContext() {
  const config = $('Redaktionsplan').first().json;
  const posts = $input.first().json.data;
  if (!Array.isArray(posts)) throw new Error('Directus hat keine Artikelliste geliefert.');
  const expectedIds = config.locales.map((locale,index) => `fd1e1100-${Number(config.week_year).toString(16).padStart(4,'0')}-${Number(config.week_number).toString(16).padStart(4,'0')}-8000-${(index+1).toString(16).padStart(12,'0')}`);
  const existing = posts.filter(p => expectedIds.includes(p.id));
  if (existing.length && existing.length !== 16) throw new Error('Unvollständige Wochenserie vorhanden. Vor einem erneuten Lauf in Directus prüfen.');
  if (existing.length && new Set(existing.map(p=>p.locale)).size !== 16) throw new Error('Vorhandene Wochenserie enthält doppelte Sprachen.');
  return [{json:{...config,expected_ids:expectedIds,existing,needs_generation:existing.length===0,existing_titles:posts.filter(p=>p.locale==='de-ch').map(p=>p.title)}}];
}

export function validateMaster() {
  const raw=$input.first().json;
  if (raw.status && raw.status!=='completed') throw new Error('Rechercheantwort ist unvollständig.');
  if (!raw.output?.some(x=>x.type==='web_search_call' && x.status==='completed')) throw new Error('Keine abgeschlossene Webrecherche nachweisbar.');
  const text=raw.output.filter(x=>x.type==='message').flatMap(x=>x.content??[]).filter(x=>x.type==='output_text').map(x=>typeof x.text==='string'?x.text:JSON.stringify(x.text)).join('');
  const result=JSON.parse(text);
  const p=result.post;
  if (!p || p.locale!=='de-ch') throw new Error('Deutscher Masterartikel fehlt.');
  const limits={title:220,slug:150,excerpt:360,category:100,cover_alt:240,seo_title:220,seo_description:360};
  for(const [key,max] of Object.entries(limits)) if(typeof p[key]!=='string'||!p[key].trim()||[...p[key]].length>max) throw new Error('Ungültiges Artikelfeld: '+key);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.slug)) throw new Error('Ungültiger Slug.');
  if(typeof p.body!=='string'||p.body.split(/\s+/).length<500||p.body.length>22000) throw new Error('Artikel fehlt oder hat eine ungeeignete Länge.');
  const allowed=['kmu.admin.ch','estv.admin.ch','ahv-iv.ch','ige.ch','easygov.swiss','ch.ch','fedlex.admin.ch','developers.google.com','support.google.com','search.google','bing.com','blogs.bing.com','learn.microsoft.com'];
  if(!Array.isArray(result.sources)||result.sources.length<3||result.sources.length>8) throw new Error('Drei bis acht geprüfte Quellen sind erforderlich.');
  const sources=result.sources.map(s=>{
    const host=typeof s.url==='string'?s.url.match(/^https:\/\/([a-z0-9.-]+)(?:\/|$)/i)?.[1]?.toLowerCase():null;
    if(!host||!allowed.some(d=>host===d||host.endsWith('.'+d))||!s.title) throw new Error('Unzulässige Recherchequelle.');
    if(!p.body.includes(s.url)) throw new Error('Quelle fehlt im Artikel: '+s.url);
    return {title:s.title,url:s.url};
  });
  if(new Set(sources.map(s=>s.url)).size<3) throw new Error('Recherchequellen sind nicht eindeutig.');
  const linked=[...p.body.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map(m=>m[1]);
  if(linked.some(u=>!u.startsWith('https://findelio.ch/')&&!sources.some(s=>s.url===u))) throw new Error('Nicht belegter Link im Artikel.');
  if(typeof result.image_prompt!=='string'||result.image_prompt.length<80||result.image_prompt.length>3000) throw new Error('Bildbriefing fehlt.');
  return [{json:{...$('Thema und Wochenserie').first().json,master:p,sources,image_prompt:result.image_prompt}}];
}

export function validateTranslations() {
  const raw=$input.first().json;
  if(raw.status && raw.status!=='completed') throw new Error('Übersetzungsantwort ist unvollständig.');
  const text=raw.output.filter(x=>x.type==='message').flatMap(x=>x.content??[]).filter(x=>x.type==='output_text').map(x=>typeof x.text==='string'?x.text:JSON.stringify(x.text)).join('');
  const result=JSON.parse(text);
  const context=$('Recherche prüfen').first().json;
  const cover=$('Titelbild hochladen').first().json.data?.id;
  if(!/^[a-f0-9-]{36}$/i.test(cover??'')) throw new Error('Verifiziertes Directus-Titelbild fehlt.');
  if(!Array.isArray(result.posts)||result.posts.length!==15) throw new Error('Genau 15 vollständige Übersetzungen sind erforderlich.');
  const posts=[context.master,...result.posts];
  const expected=context.locales;
  if(new Set(posts.map(p=>p.locale)).size!==16||expected.some(l=>!posts.some(p=>p.locale===l))) throw new Error('Sprachabdeckung ist unvollständig oder doppelt.');
  const limits={title:220,slug:150,excerpt:360,category:100,cover_alt:240,seo_title:220,seo_description:360};
  const money=s=>[...s.matchAll(/CHF\s*([\d'’]+)/g)].map(m=>m[1].replaceAll('’',"'")).sort();
  const amounts=JSON.stringify(money(context.master.body));
  const masterNumbers=[...context.master.body.matchAll(/\b\d+(?:[.,]\d+)?\s?%/g)].map(m=>m[0].replaceAll(' ','')).sort();
  const authors={'de-ch':'Findelio Redaktion',en:'Findelio Editorial Team',sk:'Redakcia Findelio',cs:'Redakce Findelio',hu:'Findelio szerkesztőség',pl:'Redakcja Findelio',ru:'Редакция Findelio','pt-pt':'Redação Findelio',ro:'Redacția Findelio',vi:'Ban biên tập Findelio',it:'Redazione Findelio',fr:'Rédaction Findelio',uk:'Редакція Findelio',bs:'Redakcija Findelio',sr:'Redakcija Findelio',sl:'Uredništvo Findelio'};
  const drafts=expected.map((locale,index)=>{
    const p=posts.find(p=>p.locale===locale);
    for(const [key,max] of Object.entries(limits)) if(typeof p[key]!=='string'||!p[key].trim()||[...p[key]].length>max) throw new Error(locale+': ungültiges Feld '+key);
    if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.slug)) throw new Error(locale+': ungültiger Slug');
    if(typeof p.body!=='string'||p.body.length<context.master.body.length*0.5||p.body.length>45000) throw new Error(locale+': unvollständiger Artikel');
    if(context.sources.some(s=>!p.body.includes(s.url))) throw new Error(locale+': Quelle fehlt');
    if(JSON.stringify(money(p.body))!==amounts) throw new Error(locale+': CHF-Beträge stimmen nicht überein');
    const percentages=[...p.body.matchAll(/\b\d+(?:[.,]\d+)?\s?%/g)].map(m=>m[0].replaceAll(' ','')).sort();
    if(JSON.stringify(percentages)!==JSON.stringify(masterNumbers)) throw new Error(locale+': Prozentangaben stimmen nicht überein');
    const links=[...p.body.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map(m=>m[1]);
    if(links.some(u=>!u.startsWith('https://findelio.ch/'+locale)&&!context.sources.some(s=>s.url===u))) throw new Error(locale+': Link stimmt nicht mit Quellen oder Sprache überein');
    if(/TODO|PLACEHOLDER|\uFFFD/.test(p.body)) throw new Error(locale+': unfertiger Inhalt');
    return {id:context.expected_ids[index],status:'draft',locale,slug:p.slug+'-'+context.run_key,title:p.title,excerpt:p.excerpt,body:p.body,category:p.category,author_name:authors[locale],cover_image:cover,cover_alt:p.cover_alt,featured:false,seo_title:p.seo_title,seo_description:p.seo_description,published_at:null};
  });
  return [{json:{...context,posts:drafts}}];
}

export function normalizeBundle() {
  const context=$('Thema und Wochenserie').first().json;
  const data=context.needs_generation ? $input.first().json.data : context.existing;
  if(!Array.isArray(data)||data.length!==16||context.locales.some(l=>!data.some(p=>p.locale===l))) throw new Error('Directus hat nicht alle 16 Fassungen gespeichert.');
  if(data.some(p=>!context.expected_ids.includes(p.id)||!p.cover_image)) throw new Error('Artikel-ID oder Bildverknüpfung fehlt.');
  if(context.needs_generation){
    const expected=$('Alle Sprachfassungen prüfen').first().json.posts;
    for(const row of data){
      const wanted=expected.find(p=>p.id===row.id);
      for(const key of Object.keys(wanted)) if(row[key]!==wanted[key]) throw new Error('Directus-Inhalt weicht vom geprüften Entwurf ab: '+row.locale+'/'+key);
    }
  }
  const german=data.find(p=>p.locale==='de-ch');
  return [{json:{run_key:context.run_key,topic:german.title,german_post_id:german.id,post_ids:data.map(p=>p.id),post_ids_json:JSON.stringify(data.map(p=>p.id)),article_url:'https://findelio.ch/de-ch/blog/'+german.slug,cover_image:typeof german.cover_image==='string'?german.cover_image:german.cover_image.id,status:'waiting_publication',linkedin_urn:'',linkedin_text_de:''}}];
}

export function checkPublication() {
  const bundle=$('Gespeicherte Serie prüfen').first().json;
  const posts=$input.first().json.data;
  if(!Array.isArray(posts)||posts.length!==16||new Set(posts.map(p=>p.id)).size!==16||posts.some(p=>!bundle.post_ids.includes(p.id)||p.status!=='published'||!p.published_at||new Date(p.published_at)>new Date())) throw new Error('Die Wochenserie ist noch nicht vollständig veröffentlicht.');
  return [{json:{...bundle,published_on:new Date().toISOString()}}];
}

export function prepareSocial() {
  const queue=$('Offene Veröffentlichungen').item.json;
  const p=$input.first().json.data;
  if(!p||p.id!==queue.german_post_id||p.locale!=='de-ch'||p.status!=='published'||!p.published_at||new Date(p.published_at)>new Date()) return [{json:{...queue,ready:false}}];
  if(!p.cover_image) throw new Error('Titelbild des deutschen Artikels fehlt.');
  return [{json:{...queue,ready:true,post:p,article_url:'https://findelio.ch/de-ch/blog/'+p.slug,cover_image:typeof p.cover_image==='string'?p.cover_image:p.cover_image.id}}];
}

export function validateSocial() {
  const raw=$input.first().json;
  if(raw.status && raw.status!=='completed') throw new Error('LinkedIn-Text ist unvollständig.');
  const text=raw.output.filter(x=>x.type==='message').flatMap(x=>x.content??[]).filter(x=>x.type==='output_text').map(x=>typeof x.text==='string'?x.text:JSON.stringify(x.text)).join('');
  const result=JSON.parse(text);
  if(result.language!=='de-ch'||typeof result.text!=='string'||result.text.length<180||result.text.length>1800||/https?:\/\//.test(result.text)) throw new Error('Ungültiger deutscher LinkedIn-Text.');
  const context=$('Veröffentlichten deutschen Artikel prüfen').item.json;
  return [{json:{...context,linkedin_text_de:result.text+'\n\n'+context.article_url}}];
}

export function checkPublicPage() {
  const context=$('Deutschen LinkedIn-Text prüfen').item.json;
  const response=$input.first().json;
  if(response.statusCode!==200||typeof response.body!=='string'||!response.body.includes(context.article_url)) throw new Error('Die veröffentlichte deutsche Artikelseite ist nicht verifiziert erreichbar.');
  return [{json:{...context,status:'posting'}}];
}

export function captureLinkedInResult() {
  const response=$input.first().json;
  const urn=response.urn??response.id;
  if(typeof urn!=='string'||!urn.startsWith('urn:li:')) throw new Error('LinkedIn hat keine überprüfbare Beitrags-ID zurückgegeben. Vor Wiederholung auf LinkedIn prüfen.');
  const context=$('Öffentliche Artikelseite prüfen').item.json;
  return [{json:{...context,status:'posted',linkedin_urn:urn,published_on:new Date().toISOString()}}];
}
