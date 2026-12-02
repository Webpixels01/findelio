import {readFile,writeFile} from 'node:fs/promises';
import * as buffer from './buffer-runtime.mjs';

const folder=new URL('../../output/blog-automation/',import.meta.url);
const workflow=JSON.parse(await readFile(new URL('linkedin-before-buffer.json',folder),'utf8'));
const operations=[];
const add=operation=>operations.push(operation);
const body=fn=>fn.toString().slice(fn.toString().indexOf('{')+1,-1).trim();
const code=(name,jsCode,position)=>({name,type:'n8n-nodes-base.code',typeVersion:2,position,parameters:{mode:'runOnceForAllItems',language:'javaScript',jsCode}});
const http=(name,jsonBody,position)=>({name,type:'n8n-nodes-base.httpRequest',typeVersion:4.5,position,parameters:{method:'POST',url:'https://api.buffer.com',authentication:'genericCredentialType',genericAuthType:'httpTemplatedCustomAuth',sendBody:true,contentType:'json',specifyBody:'json',jsonBody,options:{timeout:60000,redirect:{redirect:{followRedirects:false}},response:{response:{responseFormat:'json'}}}}});
const nodes=[
  http('Buffer-Konto lesen',{query:'query FindelioAccount { account { organizations { id name } } }'},[540,400]),
  code('Buffer-Kanalsuche vorbereiten',body(buffer.buildChannelsQuery),[780,400]),
  http('Buffer-Kanäle lesen','={{ $json }}',[1020,400]),
  code('Findelio-Kanal in Buffer prüfen',body(buffer.selectFindelioChannel),[1260,400]),
  {name:'Bereits an Buffer übergeben',type:'n8n-nodes-base.if',typeVersion:2.4,position:[1500,400],parameters:{conditions:{options:{caseSensitive:true,typeValidation:'strict'},conditions:[{leftValue:'={{ $json.status === "buffer_pending" }}',rightValue:true,operator:{type:'boolean',operation:'equals'}}],combinator:'and'}}},
  http('Buffer-Veröffentlichungsstatus lesen','={{ {query:"query FindelioPostStatus($id:PostId!){post(input:{id:$id}){id status channelId schedulingType externalLink sentAt}}",variables:{id:$json.buffer_post_id}} }}',[1740,100]),
  code('Buffer-Veröffentlichungsstatus prüfen','const normalizeBufferPost='+buffer.normalizeBufferPost.toString()+';\nconst context=$("Findelio-Kanal in Buffer prüfen").item.json;\nreturn normalizeBufferPost($input.first().json,context,context.buffer_channel_id,false);',[1980,100]),
  code('Buffer-Beitrag vorbereiten',body(buffer.prepareBufferPost),[4380,600]),
  http('Deutschen Beitrag über Buffer posten','={{ $json }}',[4620,600]),
];
for(const node of nodes)add({type:'addNode',node});
add({type:'removeNode',nodeName:'Auf Findelio nur Deutsch posten'});
add({type:'renameNode',oldName:'LinkedIn-Beitrags-ID prüfen',newName:'Buffer-Übergabe prüfen'});
add({type:'renameNode',oldName:'Erfolgreichen LinkedIn-Beitrag speichern',newName:'LinkedIn-Veröffentlichungsstatus speichern'});
add({type:'removeConnection',source:'Beiträge einzeln bearbeiten',sourceIndex:1,target:'Deutschen Artikel aus Directus lesen',targetIndex:0});
const connect=(source,target,sourceIndex=0)=>add({type:'addConnection',source,target,sourceIndex,targetIndex:0});
connect('Beiträge einzeln bearbeiten','Buffer-Konto lesen',1);
connect('Buffer-Konto lesen','Buffer-Kanalsuche vorbereiten');
connect('Buffer-Kanalsuche vorbereiten','Buffer-Kanäle lesen');
connect('Buffer-Kanäle lesen','Findelio-Kanal in Buffer prüfen');
connect('Findelio-Kanal in Buffer prüfen','Bereits an Buffer übergeben');
connect('Bereits an Buffer übergeben','Buffer-Veröffentlichungsstatus lesen');
connect('Buffer-Veröffentlichungsstatus lesen','Buffer-Veröffentlichungsstatus prüfen');
connect('Buffer-Veröffentlichungsstatus prüfen','LinkedIn-Veröffentlichungsstatus speichern');
connect('Bereits an Buffer übergeben','Deutschen Artikel aus Directus lesen',1);
connect('Veröffentlichtes Titelbild laden','Buffer-Beitrag vorbereiten');
connect('Buffer-Beitrag vorbereiten','Deutschen Beitrag über Buffer posten');
connect('Deutschen Beitrag über Buffer posten','Buffer-Übergabe prüfen');
add({type:'updateNodeParameters',nodeName:'Offene Veröffentlichungen',parameters:{matchType:'anyCondition',filters:{conditions:[{keyName:'status',condition:'eq',keyValue:'waiting_publication'},{keyName:'status',condition:'eq',keyValue:'buffer_pending'}]}}});
const prepareSocial=workflow.nodes.find(n=>n.name==='Veröffentlichten deutschen Artikel prüfen');
add({type:'updateNodeParameters',nodeName:prepareSocial.name,parameters:{jsCode:prepareSocial.parameters.jsCode.replace("$('Offene Veröffentlichungen').item.json","$('Findelio-Kanal in Buffer prüfen').item.json")}});
add({type:'updateNodeParameters',nodeName:'Buffer-Übergabe prüfen',parameters:{jsCode:'const normalizeBufferPost='+buffer.normalizeBufferPost.toString()+';\nconst context=$("Öffentliche Artikelseite prüfen").item.json;\nconst channel=$("Findelio-Kanal in Buffer prüfen").item.json;\nreturn normalizeBufferPost($input.first().json,context,channel.buffer_channel_id,true);'}});
for(const [before,after] of [['Versand vor LinkedIn markieren','Versand vor LinkedIn markieren'],['Erfolgreichen LinkedIn-Beitrag speichern','LinkedIn-Veröffentlichungsstatus speichern']]){
  const columns=structuredClone(workflow.nodes.find(n=>n.name===before).parameters.columns);
  columns.value.buffer_post_id='={{ $json.buffer_post_id ?? null }}';
  columns.schema.push({id:'buffer_post_id',displayName:'buffer_post_id',type:'string',required:false,canBeUsedToMatch:true});
  add({type:'updateNodeParameters',nodeName:after,parameters:{columns}});
}
const sticky=workflow.nodes.find(n=>n.type==='n8n-nodes-base.stickyNote');
add({type:'updateNodeParameters',nodeName:sticky.name,parameters:{content:'## LinkedIn über Buffer: nur Deutsch\nZiel ist ausschliesslich die Findelio-Unternehmensseite 136105543. Vor jedem Versand wird der verbundene Buffer-Kanal mit der LinkedIn-Seiten-ID abgeglichen; persönliche Profile werden abgelehnt. Nur vollständige, veröffentlichte und öffentlich erreichbare deutsche Artikel werden mit Bild geteilt. Buffer-Zugang noch verbinden. Übergaben werden als buffer_pending gespeichert und alle 15 Minuten geprüft; erst Buffer-Status sent zählt als posted. buffer_error und ein unklarer Status posting werden nicht automatisch erneut versendet. Der Probeartikel bleibt Entwurf. Beide Abläufe bis zum Verbindungsabschluss inaktiv lassen.'}});
add({type:'setWorkflowMetadata',name:'Findelio – Blog auf LinkedIn nur Deutsch via Buffer',description:'Teilt veröffentlichte deutsche Blogartikel mit Bild ausschliesslich auf der geprüften Findelio-Seite über Buffer und verfolgt den tatsächlichen Versandstatus.'});
const names=workflow.nodes.filter(n=>!n.type.endsWith('Trigger')&&n.type!=='n8n-nodes-base.stickyNote'&&n.name!=='Offene Veröffentlichungen'&&n.name!=='Auf Findelio nur Deutsch posten').map(n=>n.name==='LinkedIn-Beitrags-ID prüfen'?'Buffer-Übergabe prüfen':n.name==='Erfolgreichen LinkedIn-Beitrag speichern'?'LinkedIn-Veröffentlichungsstatus speichern':n.name);
add({type:'setNodeGroups',nodeGroups:[{name:'Veröffentlichte Artikel über Buffer teilen',description:'Findelio-Kanal prüfen, deutsche Beiträge mit Bild übergeben und den tatsächlichen LinkedIn-Versandstatus verfolgen.',nodeNames:[...names,...nodes.map(n=>n.name)]}]});
await writeFile(new URL('buffer-update-operations.json',folder),JSON.stringify(operations,null,2));
await writeFile(new URL('buffer-new-nodes.json',folder),JSON.stringify(nodes,null,2));
console.log(JSON.stringify({operations:operations.length,buffer_nodes:nodes.length,real_side_effects:false}));
