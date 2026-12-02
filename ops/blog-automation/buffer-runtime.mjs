export function buildChannelsQuery() {
  const response=$input.first().json;
  if(response.errors?.length) throw new Error('Buffer-Konto konnte nicht gelesen werden: '+response.errors.map(e=>e.message).join('; '));
  const organizations=response.data?.account?.organizations;
  if(!Array.isArray(organizations)||!organizations.length) throw new Error('Kein zugänglicher Buffer-Arbeitsbereich vorhanden.');
  const fields='id name service serviceId type isDisconnected isLocked isQueuePaused externalLink';
  const query='query FindelioChannels {'+organizations.map((o,i)=>'o'+i+':channels(input:{organizationId:'+JSON.stringify(o.id)+'}){'+fields+'}').join(' ')+'}';
  return [{json:{query}}];
}

export function selectFindelioChannel() {
  const response=$input.first().json;
  if(response.errors?.length) throw new Error('Buffer-Kanäle konnten nicht gelesen werden: '+response.errors.map(e=>e.message).join('; '));
  const channels=Object.values(response.data??{}).flat();
  const matches=channels.filter(c=>c?.service==='linkedin'&&c.type==='page'&&['136105543','urn:li:organization:136105543'].includes(c.serviceId));
  if(matches.length!==1) throw new Error('Genau die Findelio-Unternehmensseite 136105543 muss einmal als LinkedIn-Seite in Buffer verbunden sein. Persönliche Profile werden nicht verwendet.');
  const channel=matches[0];
  if(!channel.id||channel.isDisconnected||channel.isLocked||channel.isQueuePaused) throw new Error('Der Findelio-Kanal in Buffer ist getrennt, gesperrt oder pausiert.');
  return [{json:{...$('Beiträge einzeln bearbeiten').item.json,buffer_channel_id:channel.id}}];
}

export function prepareBufferPost() {
  const context=$('Öffentliche Artikelseite prüfen').item.json;
  const channel=$('Findelio-Kanal in Buffer prüfen').item.json;
  if(!channel.buffer_channel_id||context.post?.locale!=='de-ch'||context.post.status!=='published') throw new Error('Nur ein veröffentlichter deutscher Artikel darf an den geprüften Findelio-Kanal übergeben werden.');
  if(!/^[a-f0-9-]{36}$/i.test(context.cover_image)) throw new Error('Ungültiges Directus-Titelbild.');
  const input={channelId:channel.buffer_channel_id,text:context.linkedin_text_de,schedulingType:'automatic',mode:'shareNow',needsApproval:false,saveToDraft:false,aiAssisted:true,assets:[{image:{url:'https://cms.findelio.ch/assets/'+context.cover_image+'?width=1200&height=675&fit=cover&format=jpg&quality=88',metadata:{altText:context.post.cover_alt}}}]};
  const query='mutation FindelioPost($input:CreatePostInput!){createPost(input:$input){... on PostActionSuccess{post{id status channelId schedulingType externalLink sentAt}} ... on MutationError{message}}}';
  return [{json:{query,variables:{input}}}];
}

export function normalizeBufferPost(response,context,channelId,fromCreate) {
  if(response.errors?.length) throw new Error('Buffer-API-Fehler: '+response.errors.map(e=>e.message).join('; '));
  const payload=fromCreate?response.data?.createPost:null;
  if(payload?.message) throw new Error('Buffer hat den Beitrag abgelehnt: '+payload.message);
  const post=fromCreate?payload?.post:response.data?.post;
  if(!post?.id||post.channelId!==channelId||post.schedulingType!=='automatic') throw new Error('Buffer hat keinen automatisch veröffentlichten Beitrag für den geprüften Findelio-Kanal bestätigt. Vor erneutem Versand prüfen.');
  if(!fromCreate&&post.id!==context.buffer_post_id) throw new Error('Buffer hat eine andere Beitrags-ID zurückgegeben.');
  const statuses={sent:'posted',sending:'buffer_pending',scheduled:'buffer_pending',error:'buffer_error',draft:'buffer_error',needs_approval:'buffer_error'};
  if(!statuses[post.status]) throw new Error('Unbekannter Buffer-Veröffentlichungsstatus.');
  const externalLink=typeof post.externalLink==='string'&&/^https:\/\/(?:www\.)?linkedin\.com\//.test(post.externalLink)?post.externalLink:'';
  const urn=externalLink.match(/urn:li:(?:share|ugcPost|activity):\d+/)?.[0]??'';
  return [{json:{...context,buffer_post_id:post.id,status:statuses[post.status],linkedin_urn:urn,published_on:post.status==='sent'?(post.sentAt??new Date().toISOString()):(context.published_on??null)}}];
}
