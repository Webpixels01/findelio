"""Provision a long-lived Findelio Page token on the VM. Run in an interactive SSH session."""
import getpass
import json
import os
from pathlib import Path
import tempfile
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

PAGE = "1214470671748634"
INSTAGRAM = "17841414490532714"
APP = "1464412261751070"
GRAPH = "https://graph.facebook.com/v25.0/"
secret_dir = Path.home() / "findelio-social-pilot" / "secrets"

def graph(endpoint, token, **params):
    request = Request(GRAPH + endpoint + "?" + urlencode(params),
                      headers={"Authorization": "Bearer " + token})
    try:
        with urlopen(request, timeout=45) as response:
            return json.load(response)
    except HTTPError as exc:
        body = json.load(exc).get("error", {})
        raise SystemExit(f"Meta hat {endpoint} abgelehnt (HTTP {exc.code}, Meta-Code {body.get('code')}). Bitte Eingaben und Kontorechte prüfen.") from None

def authorize():
    os.umask(0o077)
    secret_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    print("Findelio – dauerhaften Seitenzugang einrichten")
    print("Verifizierte App: Findelio (App-ID " + APP + ").")
    print("1. Meta Developers > Meine Apps > Findelio > App-Einstellungen > Allgemeines.")
    print("   Bei App-Geheimcode auf Anzeigen klicken, den Wert kopieren und unten einfügen.")
    print("2. Danach den Nutzer-Zugriffstoken für Findelio aus dem Graph API Explorer einfügen.")
    print("   Beide Eingaben bleiben unsichtbar. Jeweils nach dem Einfügen Enter drücken.")
    app_id = APP
    app_secret = getpass.getpass("App-Geheimcode (unsichtbar): ").strip()
    token = getpass.getpass("Meta-Zugriffstoken (unsichtbar): ").strip()
    if not token or not app_secret:
        raise SystemExit("Eingabe leer. Bitte erneut starten und beide Werte im Terminal einfügen.")
    app_token = f"{app_id}|{app_secret}"
    check = graph("debug_token", app_token, input_token=token)["data"]
    if str(check.get("app_id")) != app_id or not check.get("is_valid"):
        raise SystemExit("Dieser Token ist ungültig oder gehört zu einer anderen App.")
    if check.get("type") != "PAGE":
        token = graph("oauth/access_token", app_token, grant_type="fb_exchange_token", client_id=app_id,
                      client_secret=app_secret, fb_exchange_token=token)["access_token"]
        token = graph(PAGE, token, fields="access_token").get("access_token")
        if not token:
            raise SystemExit("Meta gibt für Findelio keinen Seiten-Token aus. Zugriff des Facebook-Profils auf die Seite und freigegebene Seiten im Login prüfen.")
    check = graph("debug_token", app_token, input_token=token)["data"]
    required = {"pages_manage_posts", "pages_read_engagement", "instagram_basic", "instagram_content_publish"}
    if not check.get("is_valid") or check.get("type") != "PAGE" or check.get("expires_at") != 0 or not required.issubset(check.get("scopes", [])):
        raise SystemExit("Meta bestätigt keinen unbefristeten Seiten-Token mit den vier benötigten Berechtigungen.")
    page = graph("me", token, fields="id,instagram_business_account{id,username}")
    ig = page.get("instagram_business_account", {})
    if page.get("id") != PAGE or ig.get("id") != INSTAGRAM or ig.get("username") != "findelio_ch":
        raise SystemExit("Der Token gehört nicht zur erwarteten Findelio-Seite und @findelio_ch.")
    with tempfile.NamedTemporaryFile(dir=secret_dir, delete=False, mode="w") as out:
        out.write(token)
    os.replace(out.name, secret_dir / "meta-page-token")
    print("Seiten-Token mit beiden Veröffentlichungsrechten geprüft und geschützt auf der VM gespeichert.")

if __name__ == "__main__":
    authorize()
