#!/usr/bin/env bash
set -euo pipefail
mode=${1:?draft or activate}
case "$mode" in draft|activate) ;; *) exit 2 ;; esac
stage=$PWD
project="$HOME/findelio-social-pilot"
cd "$project"
test -f compose.yaml
sudo -v
compose=(sudo docker compose -p findelio-social-pilot)
n8n=(sudo docker exec -u node n8n)
workflow=FindelioFreshReels
workdir=$("${n8n[@]}" mktemp -d /tmp/findelio-firmen.XXXXXXXX)
cleanup() { "${n8n[@]}" rm -rf "$workdir"; }
trap cleanup EXIT
for file in daily.cjs publication.cjs render.cjs; do
  install -m 0644 "$stage/$file" "$project/$file"
done
"${compose[@]}" up -d --build findelio-render
# Streaming the file as the n8n user keeps it private and readable by the CLI.
sudo docker exec -i -u node n8n node -e '
  const fs = require("node:fs");
  const workflow = JSON.parse(fs.readFileSync(0,"utf8"));
  fs.writeFileSync(process.argv[1],JSON.stringify([workflow]),{mode:0o600});
' "$workdir/new.json" < "$stage/fresh-reels.workflow.json"
ids=$("${n8n[@]}" n8n list:workflow --onlyId)
if grep -qx "$workflow" <<< "$ids"; then
  "${n8n[@]}" n8n export:workflow --id="$workflow" --output="$workdir/existing.json"
  "${n8n[@]}" node -e '
    const fs = require("node:fs");
    const [incoming,current] = process.argv.slice(1).map(file => JSON.parse(fs.readFileSync(file))[0]);
    const shape = w => [w.name,w.nodes.map(n=>[n.id,n.type,n.parameters]),w.connections];
    const {isDeepStrictEqual} = require("node:util");
    if (!isDeepStrictEqual(shape(incoming),shape(current))) throw Error("Ein abweichender Workflow existiert bereits.");
  ' "$workdir/new.json" "$workdir/existing.json"
else
  "${n8n[@]}" n8n import:workflow --input="$workdir/new.json"
fi
# Verify discovery, including a real CMS read from the renderer. This does not publish a reel.
"${n8n[@]}" node -e '
  (async()=>{
    const response=await fetch("http://findelio-render:8080/publication/discover",{method:"POST",signal:AbortSignal.timeout(90000)});
    const data=await response.json();
    if(!response.ok || !Array.isArray(data.jobs)) throw Error("Firmenerkennung fehlgeschlagen");
    console.log("Firmenerkennung aus n8n geprüft. Fällige Aufträge: "+data.jobs.length);
  })().catch(e=>{console.error(e.message);process.exitCode=1;});'
"${compose[@]}" exec -T findelio-render node -e '
  const {DatabaseSync}=require("node:sqlite");
  const {slotFor}=require("./daily.cjs");
  const db=new DatabaseSync("/output/daily.sqlite",{readOnly:true});
  const row=db.prepare("SELECT day,slug,locale FROM days WHERE day=?").get(slotFor(new Date()));
  if(row) console.log("Reserviert:",row.day,row.slug,row.locale);
  db.close();'
if [ "$mode" = activate ]; then
  "${n8n[@]}" n8n publish:workflow --id="$workflow"
  sudo docker restart --time 60 n8n >/dev/null
  ready=0
  for attempt in $(seq 1 50); do
    if sudo docker exec n8n node -e 'fetch("http://localhost:5678/healthz/readiness").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'; then
      ready=1
      break
    fi
    sleep 2
  done
  test "$ready" = 1
  active=$("${n8n[@]}" n8n list:workflow --active=true --onlyId)
  grep -qx "$workflow" <<< "$active"
  echo 'Findelio-Firmenauswahl aktiv. n8n ist bereit.'
else
  echo 'Findelio-Firmenauswahl als n8n-Entwurf importiert.'
fi
