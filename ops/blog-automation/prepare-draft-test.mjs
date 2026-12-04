import {readFile,writeFile} from 'node:fs/promises';
const dir=new URL('../../output/blog-automation/',import.meta.url);
const source=JSON.parse(await readFile(new URL('full-draft-test-source.json',dir),'utf8'));
const config=JSON.parse(await readFile(new URL('full-draft-test-config.json',dir),'utf8'));
const samples=JSON.parse(await readFile(new URL('build-spec.json',dir),'utf8')).generation;
const names=['Blog manuell starten','Redaktionsplan','Vorhandene Blogthemen lesen','Thema und Wochenserie','Recherchieren und deutschen Artikel schreiben','Recherche prüfen','Sprachneutrales Titelbild erzeugen','Titelbild hochladen','Alle 15 Übersetzungen erstellen','Alle Sprachfassungen prüfen','16 Entwürfe in Directus speichern','Gespeicherte Serie prüfen'];
const nodes=names.map(name=>structuredClone(source.nodes.find(n=>n.name===name)));
nodes[1].parameters={mode:'raw',jsonOutput:JSON.stringify(config)};
const context=nodes[3];
context.parameters.jsCode=context.parameters.jsCode.replace(/const expectedIds = [^\n]+;/,"const expectedIds = config.test_post_ids;\n  if(config.mode!=='draft_test'||expectedIds.length!==16||new Set(expectedIds).size!==16) throw new Error('Ungültiger isolierter Entwurfstest.');\n  if(posts.some(p=>expectedIds.includes(p.id))) throw new Error('Testserie bereits vorhanden; nicht erneut erzeugen.');");
const image=nodes.find(n=>n.name==='Sprachneutrales Titelbild erzeugen');
image.parameters.operation='generate';
image.parameters.options.returnImageUrls=false;
image.parameters.options.binaryPropertyOutput='data';
nodes.find(n=>n.name==='Titelbild hochladen').parameters.bodyParameters.parameters.find(p=>p.parameterType==='formBinaryData').inputDataFieldName='data';
const final=nodes.pop();
const readback=structuredClone(nodes[2]);
readback.name='Gespeicherte Entwürfe erneut lesen';
readback.parameters.queryParameters={parameters:[{name:'filter[id][_in]',value:'={{ $("Thema und Wochenserie").first().json.expected_ids.join(",") }}'},{name:'limit',value:'-1'},{name:'fields',value:'*'}]};
nodes.push(readback);
final.parameters.jsCode=final.parameters.jsCode.replace("const german=data.find", "if(data.some(p=>p.status!=='draft'||p.published_at!==null)) throw new Error('Testartikel ist kein unveröffentlichter Entwurf.');\n  const german=data.find").replace("status:'waiting_publication'","status:'draft',verified_drafts:16,linkedin_enqueued:false,published_at:null");
nodes.push(final);
for(const n of nodes){
  if(n.type==='n8n-nodes-base.code') n.parameters={mode:'runOnceForAllItems',language:'javaScript',...n.parameters};
  if(n.type==='@n8n/n8n-nodes-langchain.openAi'&&n.parameters.resource!=='image') n.parameters={resource:'text',operation:'response',...n.parameters};
}
if(nodes.some(n=>n.type.includes('dataTable')||n.type.includes('schedule')||['PATCH','DELETE','PUT'].includes(n.parameters.method))) throw new Error('Veröffentlichungsaktion im Entwurfstest.');
const serialize=value=>{
  if(typeof value==='string'&&value.startsWith('={{')) return 'expr('+JSON.stringify(value.slice(1))+')';
  if(Array.isArray(value)) return '['+value.map(serialize).join(',')+']';
  if(value&&typeof value==='object') return '{'+Object.entries(value).map(([k,v])=>JSON.stringify(k)+':'+serialize(v)).join(',')+'}';
  return JSON.stringify(value);
};
const definitions=nodes.map((n,i)=>{
  const cfg={name:n.name,parameters:n.parameters,position:[i*280,300]};
  const credentials=n.credentials?'{'+Object.entries(n.credentials).map(([type,c])=>JSON.stringify(type)+':newCredential('+JSON.stringify(c.name)+')').join(',')+'}':null;
  let configText=serialize(cfg);
  if(credentials) configText=configText.slice(0,-1)+',credentials:'+credentials+'}';
  const sample=n.name==='Thema und Wochenserie'?[{...config,expected_ids:config.test_post_ids,existing:[],needs_generation:true,existing_titles:[]}]:samples.find(s=>s.config.name===n.name)?.output||[{data:[]}];
  return `const n${i}=${n.type.endsWith('Trigger')?'trigger':'node'}({type:${JSON.stringify(n.type)},version:${n.typeVersion},config:${configText},output:${JSON.stringify(sample)}});`;
}).join('\n');
const code=`import {workflow,node,trigger,newCredential,expr} from '@n8n/workflow-sdk';\n${definitions}\nexport default workflow('findelio-draft-test','Findelio – vollständiger Entwurfstest 16 Sprachen')\n.add(n0)${nodes.slice(1).map((_,i)=>'.to(n'+(i+1)+')').join('')}\n.group('Test vorbereiten',[n1,n2,n3],{description:'Eigene Testkennung und neue Artikel-IDs; bestehende Themen zur Vermeidung von Wiederholungen lesen.'})\n.group('Recherche und Bild',[n4,n5,n6,n7],{description:'Aktuelle Quellen recherchieren, deutschen Artikel und gemeinsames Titelbild erzeugen.'})\n.group('16 Entwürfe speichern und prüfen',[n8,n9,n10,n11,n12],{description:'15 Übersetzungen erzeugen; alle 16 Entwürfe speichern, erneut aus Directus lesen und unveröffentlicht prüfen.'});\n`;
await writeFile(new URL('full-draft-test.sdk.ts',dir),code);
await writeFile(new URL('full-draft-test-nodes.json',dir),JSON.stringify(nodes.map(n=>({name:n.name,type:n.type,typeVersion:n.typeVersion,parameters:n.parameters})),null,2));
console.log(JSON.stringify({nodes:nodes.length,run_key:config.run_key,publication_nodes:0,queue_nodes:0}));
