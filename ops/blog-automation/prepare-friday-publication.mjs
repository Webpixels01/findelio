import {readFile,writeFile} from 'node:fs/promises';
const dir=new URL('../../output/blog-automation/',import.meta.url);
const read=async name=>JSON.parse(await readFile(new URL(name,dir),'utf8'));
const test=await read('full-draft-test-config.json');
const posts=await read('full-draft-test-posts.json');
const source=await read('friday-generation-before.json');
const german=posts.find(p=>p.locale==='de-ch');
const plan={run_key:'2026-w49',topic:german.title,german_post_id:german.id,post_ids_json:JSON.stringify(test.test_post_ids),article_url:'https://findelio.ch/de-ch/blog/'+german.slug,cover_image:german.cover_image,status:'scheduled_blog',linkedin_urn:'',linkedin_text_de:'',published_on:'2026-12-04T08:00:00.000Z',buffer_post_id:''};
const expected={ids:test.test_post_ids,locales:test.locales,run_key:plan.run_key,german_post_id:german.id,cover_image:german.cover_image,published_on:plan.published_on,article_url:plan.article_url};
const declaration='const expected='+JSON.stringify(expected)+';\n';
const due=declaration+`const row=$input.first().json;
if(row.status!=='scheduled_blog') return [];
const ids=JSON.parse(row.post_ids_json);
if(row.run_key!==expected.run_key||row.german_post_id!==expected.german_post_id||row.cover_image!==expected.cover_image||row.article_url!==expected.article_url||new Date(row.published_on).getTime()!==new Date(expected.published_on).getTime()||!Array.isArray(ids)||ids.length!==16||new Set(ids).size!==16||expected.ids.some(id=>!ids.includes(id))) throw new Error('Geplante Veröffentlichung stimmt nicht mit der freigegebenen Serie überein.');
if($now.toMillis()<new Date(expected.published_on).getTime()) return [];
return [{json:{...row,post_ids:expected.ids}}];`;
const validate=declaration+`const posts=$input.first().json.data;
if(!Array.isArray(posts)||posts.length!==16||new Set(posts.map(p=>p.id)).size!==16||new Set(posts.map(p=>p.locale)).size!==16) throw new Error('Genau 16 eindeutige Sprachfassungen erforderlich.');
for(let i=0;i<expected.ids.length;i++){
  const p=posts.find(p=>p.id===expected.ids[i]);
  if(!p||p.locale!==expected.locales[i]||p.cover_image!==expected.cover_image||!p.title||!p.slug||typeof p.body!=='string'||p.body.length<3000) throw new Error('Unvollständige Sprachfassung oder falsches Titelbild.');
  if(!(p.status==='draft'&&p.published_at===null)&&!(p.status==='published'&&new Date(p.published_at).getTime()===new Date(expected.published_on).getTime())) throw new Error('Unerwarteter Veröffentlichungsstatus.');
}
const german=posts.find(p=>p.locale==='de-ch');
if(german.id!==expected.german_post_id||'https://findelio.ch/de-ch/blog/'+german.slug!==expected.article_url) throw new Error('Deutscher Artikel stimmt nicht mit dem Termin überein.');
return [{json:{...$('Freigabetermin prüfen').first().json}}];`;
const verify=declaration+`const posts=$input.first().json.data;
const before=$('Alle 16 Fassungen lesen').first().json.data;
if(!Array.isArray(posts)||posts.length!==16||new Set(posts.map(p=>p.id)).size!==16||expected.ids.some(id=>!posts.some(p=>p.id===id))||posts.some(p=>p.status!=='published'||new Date(p.published_at).getTime()!==new Date(expected.published_on).getTime())) throw new Error('Veröffentlichung aller 16 Fassungen nicht bestätigt.');
for(const p of posts){
  const old=before.find(old=>old.id===p.id);
  for(const key of ['locale','slug','title','excerpt','body','category','author_name','cover_image','cover_alt','featured','seo_title','seo_description']) if(p[key]!==old[key]) throw new Error('Artikelinhalt beim Veröffentlichen verändert: '+p.locale+'/'+key);
}
const bundle=$('Freigabetermin prüfen').first().json;
return [{json:{...bundle,status:'waiting_publication',published_on:expected.published_on,linkedin_urn:'',linkedin_text_de:''}}];`;
const table={__rl:true,mode:'list',value:'Q8SHnlTQjtCD7v9N',cachedResultName:'Findelio Blog Veröffentlichungen'};
const definition=(variable,type,version,name,parameters,output=[{}],extra={})=>({variable,type,version,config:{name,parameters,...extra},output});
const auth={authentication:'genericCredentialType',genericAuthType:'httpTemplatedCustomAuth'};
const creds={credentials:{httpTemplatedCustomAuth:{__credential:'Findelio Directus Blog Redaktion'}}};
const readParams={method:'GET',url:'https://cms.findelio.ch/items/blog_posts',...auth,sendQuery:true,queryParameters:{parameters:[{name:'filter[id][_in]',value:expected.ids.join(',')},{name:'limit',value:'-1'},{name:'fields',value:'id,status,locale,slug,title,excerpt,body,category,author_name,cover_image,cover_alt,featured,published_at,seo_title,seo_description'}]},options:{timeout:30000}};
const code=(variable,name,jsCode,output)=>definition(variable,'n8n-nodes-base.code',2,name,{mode:'runOnceForAllItems',language:'javaScript',jsCode},output);
const dueBundle={...plan,post_ids:expected.ids};
const samplePosts=posts.map(p=>({...p,body:'Geprüfter vollständiger Artikeltext.'}));
const published=samplePosts.map(p=>({...p,status:'published',published_at:expected.published_on}));
const queueNode=structuredClone(source.nodes.find(n=>n.name==='Deutschen LinkedIn-Beitrag einplanen'));
queueNode.parameters={resource:'row',operation:'upsert',...queueNode.parameters};
const nodes=[
  definition('timer','n8n-nodes-base.scheduleTrigger',1.4,'Fälligen Freitagstermin alle fünf Minuten prüfen',{rule:{interval:[{field:'cronExpression',expression:'0 */5 * * * *'}]}},[{}]),
  definition('reservation','n8n-nodes-base.dataTable',1.1,'Reservierte Wochenveröffentlichung lesen',{resource:'row',operation:'get',dataTableId:table,matchType:'allConditions',filters:{conditions:[{keyName:'run_key',condition:'eq',keyValue:expected.run_key},{keyName:'status',condition:'eq',keyValue:'scheduled_blog'}]},returnAll:false,limit:1},[plan]),
  code('due','Freigabetermin prüfen',due,[dueBundle]),
  definition('readPosts','n8n-nodes-base.httpRequest',4.5,'Alle 16 Fassungen lesen',readParams,[{data:samplePosts}],creds),
  code('validate','Vollständige Serie vor Veröffentlichung prüfen',validate,[dueBundle]),
  definition('publish','n8n-nodes-base.httpRequest',4.5,'Nur diese 16 Fassungen veröffentlichen',{...auth,method:'PATCH',url:'https://cms.findelio.ch/items/blog_posts',sendBody:true,contentType:'json',specifyBody:'json',jsonBody:JSON.stringify({keys:expected.ids,data:{status:'published',published_at:expected.published_on}}),options:{timeout:120000}},[{data:published}],creds),
  definition('readback','n8n-nodes-base.httpRequest',4.5,'Veröffentlichte Fassungen erneut lesen',readParams,[{data:published}],creds),
  code('verified','Veröffentlichung und Inhalt bestätigen',verify,[{...dueBundle,status:'waiting_publication'}]),
  definition('queue','n8n-nodes-base.dataTable',1.1,'Deutschen LinkedIn-Beitrag freigeben',queueNode.parameters,[{...plan,status:'waiting_publication'}])
];
const serialize=value=>{
  if(value?.__credential)return 'newCredential('+JSON.stringify(value.__credential)+')';
  if(typeof value==='string'&&value.startsWith('={{'))return 'expr('+JSON.stringify(value.slice(1))+')';
  if(Array.isArray(value))return '['+value.map(serialize).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.entries(value).map(([k,v])=>JSON.stringify(k)+':'+serialize(v)).join(',')+'}';
  return JSON.stringify(value);
};
const declarations=nodes.map(({variable,...n},i)=>`const ${variable}=${n.type.endsWith('Trigger')?'trigger':'node'}(${serialize({...n,config:{...n.config,position:[i*280,300]}})});`).join('\n');
const sdk=`import {workflow,node,trigger,newCredential,expr} from '@n8n/workflow-sdk';\n${declarations}\nexport default workflow('findelio-friday-2026-12-04','Findelio – Testartikel Freitag 04.12.2026 um 09:00')\n.add(timer).to(reservation).to(due).to(readPosts).to(validate).to(publish).to(readback).to(verified).to(queue)\n.group('Termin und Wochenersatz',[reservation,due],{description:'Reserviert Kalenderwoche 49 und wartet bis Freitag, 4. Dezember 2026, 09:00 Uhr Europe/Zurich.'})\n.group('16 fertige Fassungen veröffentlichen',[readPosts,validate,publish,readback,verified],{description:'Nur die freigegebenen Entwürfe samt Bild veröffentlichen und alle 16 Fassungen erneut prüfen.'})\n.group('LinkedIn nur auf Deutsch',[queue],{description:'Nach bestätigter Blogveröffentlichung genau einen deutschen Beitrag für die Findelio-Unternehmensseite freigeben.'});\n`;
await writeFile(new URL('friday-publication.sdk.ts',dir),sdk);
await writeFile(new URL('friday-publication-nodes.json',dir),JSON.stringify(nodes.map(n=>({name:n.config.name,type:n.type,typeVersion:n.version,parameters:n.config.parameters})),null,2));
await writeFile(new URL('friday-publication-plan.json',dir),JSON.stringify({reservation:plan,expected,code:{due,validate,verify}},null,2));
console.log(JSON.stringify({target:expected.published_on,timezone:'Europe/Zurich',replaces_week:plan.run_key,posts:expected.ids.length,nodes:nodes.length}));
