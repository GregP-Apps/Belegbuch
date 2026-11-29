# Belegbuch: Betrieb, Sicherung, Wiederherstellung

Diese Anleitung ist für Sie als Besitzer, ohne Programmierkenntnisse. Sie führt Schritt für Schritt
durch die erste Einrichtung und danach durch alles, was im Betrieb vorkommen kann.

**Stand der Anleitung: 28.11.2026.** Oberflächen von Supabase, GitHub und Google ändern sich; wenn ein
Menüpunkt anders heißt, suchen Sie nach dem Sinn („Pages“, „Secrets“, „Connect“). Alles, was **nicht**
ausprobiert werden konnte, weil dafür Ihre Konten nötig sind, ist unten im Abschnitt
[„Was noch nicht ausprobiert wurde“](#12-was-noch-nicht-ausprobiert-wurde) aufgelistet.

## Inhalt

1. [So hängt alles zusammen](#1-so-hängt-alles-zusammen)
2. [Erste Einrichtung, in dieser Reihenfolge](#2-erste-einrichtung-in-dieser-reihenfolge)
3. [Benutzer anlegen, Sprache und Rolle ändern](#3-benutzer-anlegen-sprache-und-rolle-ändern)
4. [Prüfen, ob die nächtliche Sicherung gelaufen ist](#4-prüfen-ob-die-nächtliche-sicherung-gelaufen-ist)
5. [Was gesichert wird und was nicht](#5-was-gesichert-wird-und-was-nicht)
6. [Wiederherstellung](#6-wiederherstellung)
7. [Das Gratisprojekt wach halten](#7-das-gratisprojekt-wach-halten)
8. [Im Betrieb: Demo-Hinweis, Störungen](#8-im-betrieb-demo-hinweis-störungen)
9. [App auf dem Handy installieren](#9-app-auf-dem-handy-installieren)
10. [Gratisgrenzen](#10-gratisgrenzen)
11. [Abnahme mit echten Belegen](#11-abnahme-mit-echten-belegen)
12. [Was noch nicht ausprobiert wurde](#12-was-noch-nicht-ausprobiert-wurde)
13. [Für Entwickler](#13-für-entwickler)

---

## 1. So hängt alles zusammen

| Teil | Wo | Wofür |
| --- | --- | --- |
| **Die App** (Webseite) | GitHub Pages, gebaut aus diesem Repository | Das, was Anna, Bernd und Viktor öffnen |
| **Datenbank und Dateispeicher** | Supabase (Frankfurt) | Belege, Zeilen, Verlauf, Fotos und PDFs |
| **Sicherung** | GitHub Actions („Backup“, jede Nacht) → Google-Drive-Ordner | Kopie von Datenbank und allen Dateien außerhalb von Supabase |

Die App und ihr Quellcode kommen aus dem Repository. **Die Belege selbst stehen nicht im Repository**,
sondern nur in Supabase und in der Sicherung.

---

## 2. Erste Einrichtung, in dieser Reihenfolge

Planen Sie dafür einen Nachmittag ein. Reihenfolge einhalten, spätere Schritte brauchen Werte aus früheren.

### Schritt 1: Supabase

Folgen Sie [`docs/supabase-einrichtung.md`](supabase-einrichtung.md) bis einschließlich Schritt 4
(Projekt in Frankfurt, Selbstregistrierung aus, drei SQL-Dateien, drei Benutzer). Danach brauchen Sie
aus Supabase **vier Werte**. Legen Sie sie in Ihrem Passwortmanager ab:

| Wert | Wo finden | Wofür |
| --- | --- | --- |
| **Project URL** (`https://abcdefgh.supabase.co`) | Oben **Connect**, oder **Project Settings → API** | App und Sicherung |
| **Öffentlicher Schlüssel** (`anon public`, neuer: `Publishable key`, beginnt mit `sb_publishable_`) | dort | nur die App |
| **Geheimer Schlüssel** (`service_role`, neuer: `Secret key`, beginnt mit `sb_secret_`) | dort | **nur** die Sicherung, siehe Warnung |
| **Datenbank-Verbindung „Session pooler“** (`postgresql://postgres.abcdefgh:[YOUR-DATABASE-PASSWORD]@aws-…pooler.supabase.com:5432/postgres`) | Oben **Connect**, Verbindungsart **Session pooler**. `[YOUR-DATABASE-PASSWORD]` durch das Datenbank-Passwort aus Schritt 1 der Supabase-Anleitung ersetzen. Kommen im Passwort Sonderzeichen wie `& # ? @ /` vor, müssen sie „prozentkodiert“ werden (`@` wird `%40`); einfacher: im Connect-Fenster ein neues Passwort ohne Sonderzeichen setzen („Reset database password“). | nur die Sicherung |

> **Warnung zum geheimen Schlüssel.** Er hebt alle Zugriffsregeln auf. Er kommt **nur** in die
> GitHub-„Secrets“ der Sicherung (Schritt 6), **niemals** in die App, in `.env.local`, in eine Datei
> im Repository oder in eine Nachricht. Der Bauauftrag der App bricht ab, wenn er dort landet.
>
> **Warum „Session pooler“ und nicht die direkte Verbindung?** Die direkte Verbindung von Supabase
> funktioniert im Gratisplan nur über IPv6; die Rechner von GitHub erreichen aber nur IPv4. Der Session
> pooler ist IPv4-tauglich (Quelle: [Supabase: Connect to your database](https://supabase.com/docs/guides/database/connecting-to-postgres), geprüft am 28.11.2026).
>
> **Hinweis zu den Schlüsselnamen.** Supabase stellt von den alten Schlüsseln `anon` / `service_role`
> auf `sb_publishable_…` / `sb_secret_…` um und will die alten **Anfang 2027** abschalten (Quelle:
> [Supabase: API keys](https://supabase.com/docs/guides/api/api-keys), 28.11.2026). Beides funktioniert
> mit der App und der Sicherung. Wenn Sie später die Schlüssel tauschen, tragen Sie die neuen Werte in
> GitHub ein (Schritt 2 und 6) und lösen die Veröffentlichung neu aus.

### Schritt 2: Die zwei öffentlichen Werte in GitHub eintragen

Im Repository auf GitHub: **Settings → Secrets and variables → Actions → Reiter „Variables“ →
New repository variable**. Zwei Variablen anlegen:

| Name | Wert |
| --- | --- |
| `VITE_SUPABASE_URL` | die Project URL |
| `VITE_SUPABASE_ANON_KEY` | der **öffentliche** Schlüssel (`anon` / `sb_publishable_…`) |

Das sind bewusst „Variables“, nicht „Secrets“: Diese beiden Werte stehen später ohnehin in der
veröffentlichten Seite; geschützt sind die Daten durch die Anmeldung und die Zugriffsregeln.
Der Name muss genau so geschrieben sein (Großbuchstaben, Unterstriche).

### Schritt 3: GitHub Pages einschalten und veröffentlichen

**Wichtig vorab: Pages und Ihr Repository.** GitHub Pages ist im Gratisplan nur für **öffentliche**
Repositories verfügbar; für private Repositories braucht man GitHub Pro, Team oder Enterprise (Quelle:
[GitHub Docs: Creating a GitHub Pages site](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site),
28.11.2026). Zwei Wege:

* **Empfohlen: Repository öffentlich stellen.** Das kostet nichts und braucht kein weiteres Konto.
  Öffentlich sind dann nur der Programmcode und diese Anleitung. **Keine Belege, keine Passwörter, keine
  Schlüssel** (die stehen nicht im Repository). Der öffentliche Schlüssel steht ohnehin in jeder
  veröffentlichten Seite. Prüfen Sie vor dem Umstellen, dass im Repository keine echten Namen, Adressen
  oder Zahlen stehen (die Startdaten in `supabase/migrations/0003_seed.sql` enthalten nur Beispiel-Vornamen und
  zwei Beispiel-Liegenschaften; ändern Sie das vorher, wenn Sie echte Angaben eintragen wollen).
* **Wenn das Repository privat bleiben soll:** entweder GitHub Pro (kostenpflichtig) oder **Cloudflare
  Pages** als Hosting. Dafür liegt die Vorlage `docs/alternativen/deploy-cloudflare.yml.example`
  bereit (nicht aktiv, nicht ausprobiert, Anleitung steht in der Datei). Cloudflare Pages ist im
  Gratisplan auf 20 000 Dateien je Seite und 25 MiB je Datei begrenzt (Quelle:
  [Cloudflare Pages Limits](https://developers.cloudflare.com/pages/platform/limits/), 28.11.2026), das
  reicht. Ob private Repositories dort im Gratisplan angebunden werden dürfen, wurde **nicht geprüft**.

Warum GitHub Pages die Empfehlung ist: der Programmcode liegt schon auf GitHub, es braucht kein
zusätzliches Konto, und Veröffentlichen und Sicherung laufen am selben Ort.

So schalten Sie Pages ein (öffentliches Repository vorausgesetzt):

1. Im Repository **Settings → Pages**. Bei **Source** (Quelle) **GitHub Actions** wählen.
2. Den Zweig `main` auf GitHub haben (ein Push von `build/belegbuch-v1` nach `main` oder ein
   zusammengeführter Pull Request). Bei jedem Push auf `main` läuft dann **Actions → Deploy**:
   Tests, Bauen, Veröffentlichen.
3. Wenn der Lauf grün ist, steht die Adresse im Lauf unter „deploy“ und unter Settings → Pages,
   etwa `https://IHR-NAME.github.io/Belegbuch/`.
4. Schlägt der Lauf mit „Supabase-Werte fehlen“ fehl: Schritt 2 wurde nicht oder falsch eingetragen.
   Das ist Absicht: So wird nie aus Versehen die Demo veröffentlicht.

Prüfen: Adresse am Handy öffnen. Es muss die **Anmeldung** erscheinen, **kein** gelber Demo-Hinweis.
Eine Seite wie `…/Belegbuch/belege/123` direkt aufzurufen (zum Beispiel aus einem Lesezeichen) muss
ebenfalls die App öffnen.

### Schritt 4: Google-Drive-Ordner und Zugang für die Sicherung

Die Sicherung legt jede Nacht eine Kopie in einen Ordner Ihres Google Drive.

> **Der Sicherungsordner bleibt privat.** Er enthält **alle** Daten des Belegbuchs, auch die Anmeldekonten
> mit den verschlüsselten Passwörtern. Geben Sie ihn **niemandem** frei, auch nicht der Steuerberatung.
> Für die Steuerberatung ist der **ZIP-Export** in der App da (Belegliste → Export).

**Bitte vorher lesen, es gibt eine Stolperstelle:**

> Google hat am 15. April 2025 geändert, dass **neu angelegte Dienstkonten keine Dateien mehr besitzen
> können** und in „Mein Drive“ eines privaten Google-Kontos nichts mehr hochladen können (Fehler
> `storageQuotaExceeded` / „Service Accounts do not have storage quota“). Erlaubt bleiben: **geteilte
> Ablagen** (Shared Drives, nur Google Workspace), **eine Anmeldung im Namen eines Menschen** (OAuth) oder
> Übernahme per „domain-wide delegation“ (Workspace). Quelle: [rclone-Forum, 18.02.2025, mit Zitat der
> Google-Mitteilung](https://forum.rclone.org/t/google-drive-service-account-changes-and-rclone/50136), geprüft 28.11.2026.

Deshalb gibt es zwei Wege. Wählen Sie **einen**:

**Weg A: Dienstkonto + geteilte Ablage (nur mit Google Workspace).** Passt, wenn Sie ein
Workspace-Konto haben, das „Shared Drives“ anlegen darf.

1. In der [Google Cloud Console](https://console.cloud.google.com) ein Projekt „Belegbuch-Sicherung“
   anlegen, dort **APIs & Services → Library → Google Drive API → Enable**.
2. **IAM & Admin → Service Accounts → Create service account**, Name `belegbuch-backup`, keine Rollen.
   Danach beim Dienstkonto **Keys → Add key → Create new key → JSON**. Die heruntergeladene
   `.json`-Datei ist das Passwort des Dienstkontos: sicher aufbewahren, nie ins Repository.
3. In Google Drive eine **geteilte Ablage** „Belegbuch-Sicherung“ anlegen und die E-Mail-Adresse des
   Dienstkontos (steht in der JSON-Datei bei `client_email`) als **Mitwirkender** hinzufügen.
   Das Dienstkonto sieht nur diese Ablage.
4. Die **Ordner-ID** ist der letzte Teil der Adresse, wenn Sie die Ablage öffnen:
   `https://drive.google.com/drive/folders/`**`1AbCdEf…`**. Das ist `GDRIVE_FOLDER_ID`.
5. Secrets (Schritt 6): `GDRIVE_SERVICE_ACCOUNT_JSON` = der **ganze Inhalt** der JSON-Datei,
   `GDRIVE_FOLDER_ID` = die Ordner-ID.

**Weg B: Anmeldung über ein eigenes Google-Konto (auch für private Google-Konten).** Dafür empfehle
ich ein **eigenes Google-Konto nur für die Sicherung** (zum Beispiel `belegbuch.sicherung@example.test`), damit
der Schlüssel in GitHub nur Zugriff auf die Sicherungen hat und nicht auf Ihr ganzes Drive. Ihr
Hauptkonto bekommt den Ordner nur zum Ansehen freigegeben.

1. Mit dem Sicherungskonto in Drive einen Ordner `Belegbuch-Sicherung` anlegen und mit Ihrem Hauptkonto
   teilen (Betrachter genügt). Die Ordner-ID wie oben ablesen.
2. In der Google Cloud Console (mit dem Sicherungskonto) ein Projekt anlegen, die **Drive API**
   einschalten, unter **APIs & Services → OAuth consent screen** die App anlegen (Typ „Extern“,
   Status **„In production“ / „In Produktion“ veröffentlichen**; im Status „Testing“ laufen die Zugangsdaten
   nach 7 Tagen ab), danach **Credentials → Create credentials → OAuth client ID → Desktop app**.
   Notieren Sie **Client-ID** und **Client-Secret**. (rclones gemeinsame Client-ID wird 2026 abgeschaltet,
   eine eigene ist nötig.)
3. Auf einem Computer rclone installieren ([rclone.org/downloads](https://rclone.org/downloads/)), dann im
   Terminal: `rclone authorize "drive" "IHRE-CLIENT-ID" "IHR-CLIENT-SECRET"`. Ein Browserfenster öffnet
   sich, Sie melden sich mit dem **Sicherungskonto** an und erlauben den Zugriff. Das Terminal zeigt
   danach einen Text in geschweiften Klammern `{"access_token":…}`. Das ist `GDRIVE_OAUTH_TOKEN`.
4. Secrets (Schritt 6): `GDRIVE_OAUTH_TOKEN`, `GDRIVE_OAUTH_CLIENT_ID`, `GDRIVE_OAUTH_CLIENT_SECRET`,
   `GDRIVE_FOLDER_ID`.

> Beide Wege wurden hier **nicht** gegen ein echtes Google-Konto ausprobiert (siehe Abschnitt 12). Zeigt
> der erste Lauf in Schritt 7 einen Google-Fehler, notieren Sie die rot markierte Fehlerzeile aus dem Lauf
> (ohne Schlüssel) und suchen Sie in Abschnitt 4 oder bei Ihrer technischen Hilfe nach der Ursache.
> Die Sicherung selbst läuft mit **jedem** Ziel, das rclone kennt (Dropbox, OneDrive, ein anderer Speicher):
> nur die Einstellung `BACKUP_DEST` und die rclone-Zugangsdaten im Arbeitsablauf `backup.yml` müssten
> angepasst werden.

### Schritt 5: Datenbank-Version prüfen (zwei Minuten)

Die Sicherung braucht ein Programm („pg_dump“), das **mindestens so neu** ist wie die Datenbank. Standard
ist Version 17; das liest auch ältere Datenbanken (15, 16). In Supabase: **SQL Editor → New query →**
`select version();` **→ Run**. Steht dort `PostgreSQL 17.…` oder älter, ist nichts zu tun. Steht dort
eine höhere Zahl (zum Beispiel 18), legen Sie in GitHub unter **Variables** `PG_MAJOR` mit dieser Zahl an.
(Welche Version neue Supabase-Projekte bekommen, ist in der Supabase-Dokumentation nicht eindeutig für
gehostete Projekte genannt; deshalb dieser Check.)

### Schritt 6: Secrets in GitHub eintragen

**Settings → Secrets and variables → Actions → Reiter „Secrets“ → New repository secret.** Einzeln
anlegen (Name genau so, Wert einfügen, keine Anführungszeichen, keine Leerzeichen am Rand):

| Secret | Wert |
| --- | --- |
| `SUPABASE_DB_URL` | die „Session pooler“-Verbindung aus Schritt 1, mit eingesetztem Passwort |
| `SUPABASE_URL` | die Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | der **geheime** Schlüssel (`service_role` / `sb_secret_…`) |
| `GDRIVE_FOLDER_ID` | Ordner-ID aus Schritt 4 |
| `GDRIVE_SERVICE_ACCOUNT_JSON` | Weg A: Inhalt der JSON-Datei |
| `GDRIVE_OAUTH_TOKEN`, `GDRIVE_OAUTH_CLIENT_ID`, `GDRIVE_OAUTH_CLIENT_SECRET` | Weg B |

Secrets sind nach dem Speichern auch für Sie nicht mehr lesbar und erscheinen in Protokollen als `***`.
Für Weg A genügt `GDRIVE_SERVICE_ACCOUNT_JSON`, für Weg B die drei `GDRIVE_OAUTH_…`; nicht beides.

### Schritt 7: Erste Sicherung von Hand

1. Im Repository **Actions → Backup → Run workflow → Run workflow**.
2. Nach ein bis drei Minuten muss der Lauf einen **grünen Haken** haben. Im Lauf steht zuletzt
   „BACKUP OK. Sicherung … ok: Datenbank … Bytes, … Dateien im Speicher …“.
3. Im Drive-Ordner müssen jetzt liegen: ein Unterordner **`db`** mit `belegbuch-JJJJ-MM-TT.sql.gz` und
   ein Unterordner **`files`** mit den Belegbildern (sind noch keine Belege erfasst, ist `files` leer).
4. Wiederholen Sie den Lauf: Er muss wieder grün sein und darf **keine** Dateien doppelt kopieren
   („0 neu kopiert“).

Ab jetzt läuft die Sicherung **jeden Tag um 03:00 UTC** (in Mitteleuropa 04:00 im Winter, 05:00 im Sommer) von
selbst.

---

## 3. Benutzer anlegen, Sprache und Rolle ändern

Alles im Supabase-Dashboard, **SQL Editor**. Es gibt bewusst keine Registrierung in der App.

> **Hinweis:** Die Namen und Adressen im Repository (Anna, Bernd, Viktor, „Stadtwohnung“, „Landhaus“) sind
> **Beispiele**. Die echten Zahler und Liegenschaften tragen Sie in der App unter **Einstellungen** ein
> (Administratoren können dort Zahler und Liegenschaften umbenennen). Wer `0003_seed.sql` schon mit früheren
> Werten ausgeführt hat, behält die Werte in seiner Datenbank.

**Neuen Benutzer anlegen** (zum Beispiel für ein viertes Familienmitglied):

1. **Authentication → Users → Add user → Create new user**, E-Mail und Passwort eintragen,
   Haken **Auto Confirm User** setzen.
2. **SQL Editor → New query**, E-Mail, Name, Rolle und Sprache anpassen, **Run**:

   ```sql
   insert into public.profiles (id, name, role, lang)
   select id, 'Clara', 'member', 'de' from auth.users where email = 'clara@example.test';
   ```

   Rolle: `admin` (prüft, ändert geprüfte Belege, pflegt Einstellungen) oder `member`. Sprache: `de` oder `ru`.
3. Kontrolle (jeder Benutzer muss mit der richtigen Rolle erscheinen):

   ```sql
   select p.name, p.role, p.lang, u.email
   from public.profiles p join auth.users u on u.id = p.id order by p.name;
   ```

**Sprache ändern:** Jeder Benutzer kann seine Sprache in der App selbst umstellen. Von Ihnen aus:

```sql
update public.profiles set lang = 'ru'
where id = (select id from auth.users where email = 'viktor@example.test');
```

**Rolle ändern** (in der App nicht möglich, nur hier):

```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'clara@example.test');
```

Der Benutzer meldet sich danach ab und neu an.

**Passwort ändern oder jemanden sperren:** **Authentication → Users**, beim Konto das Menü rechts.
(Das Profil und die Belege der Person bleiben erhalten; nichts wird gelöscht.)

---

## 4. Prüfen, ob die nächtliche Sicherung gelaufen ist

**So sehen Sie es in zwei Minuten:**

1. Im Repository auf GitHub **Actions → Backup**. Die oberste Zeile muss heute (UTC) einen **grünen Haken**
   haben. Ein Klick darauf zeigt die letzte Zeile „BACKUP OK …“ mit der Zahl der Dateien.
2. Im Drive-Ordner `db`: die neueste Datei `belegbuch-JJJJ-MM-TT.sql.gz` trägt das heutige Datum, ist nicht
   winzig (leer ist sie nie, sonst wäre der Lauf rot) und es gibt höchstens 30 davon.
3. Im Ordner `files` wächst die Zahl der Dateien mit jedem erfassten Beleg.

**Wenn etwas schiefgeht:** GitHub schickt Ihnen als Besitzer eine **E-Mail „Run failed: Backup“**. Das
bedeutet: **Die heutige Sicherung ist nicht vollständig, aber die früheren sind unverändert da.** Ein
roter Lauf ist also kein Datenverlust, nur ein Hinweis. Öffnen Sie den Lauf (Link in der Mail), klicken Sie
auf den roten Schritt „Backup“ und lesen Sie die Zeile mit `FEHLER:`:

| Meldung (Auszug) | Bedeutung und Abhilfe |
| --- | --- |
| `Supabase antwortet nicht (Projekt pausiert?)` | Das Gratisprojekt wurde wegen Inaktivität pausiert oder Supabase hat eine Störung. Im Supabase-Dashboard **Resume project** drücken (siehe Abschnitt 7), danach den Lauf mit „Re-run all jobs“ wiederholen. |
| `Sicherung der Datenbank/Anmeldedaten fehlgeschlagen` | Datenbank-Verbindung oder Passwort falsch, oder das Passwort wurde geändert: Secret `SUPABASE_DB_URL` erneuern (Abschnitt 2, Schritt 1 und 6). Steht davor „server version mismatch“: Variable `PG_MAJOR` erhöhen (Schritt 5). |
| `Die Einstellung … fehlt` | Ein Secret fehlt oder ist falsch geschrieben (Schritt 6). |
| Google-Meldungen (`storageQuotaExceeded`, `403`, `invalid_grant`, `File not found`) | Drive-Zugang: bei `storageQuotaExceeded` siehe Schritt 4 (Dienstkonten dürfen in privaten Konten nichts mehr anlegen: Weg B nehmen). `invalid_grant`: der OAuth-Zugang ist abgelaufen oder widerrufen, Token neu erzeugen. `File not found`: Ordner-ID falsch oder Ordner nicht freigegeben. |
| `Die Datei-Sicherung ist nicht vollständig: … fehlen oder weichen ab` | Dateien im Drive fehlen oder haben eine andere Größe als im Speicher (zum Beispiel abgebrochene Übertragung oder von Hand verändert). Lauf wiederholen; bleibt es, die genannte Datei im Drive löschen und neu laufen lassen (sie wird neu kopiert). |
| Der Lauf bricht ohne `FEHLER:` ab (Installation von pg_dump oder rclone) | Meist ein kurzer Ausfall im Internet. Lauf wiederholen. Dauert es an, melden Sie es mit dem Text der roten Zeile. |

Bleibt die E-Mail aus, obwohl Läufe rot sind, prüfen Sie unter GitHub **Settings → Notifications**
(Bereich Actions) Ihre Benachrichtigungen.

> **Vorsicht, die stille Falle:** GitHub **schaltet zeitgesteuerte Läufe von selbst ab**, wenn ein
> **öffentliches** Repository 60 Tage lang keine Aktivität hatte (keine Änderungen am Repository; Läufe
> zählen nicht als Aktivität). Quelle: [GitHub Docs: Disabling and enabling a workflow](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/disabling-and-enabling-a-workflow),
> 28.11.2026. Dann gibt es **keinen roten Lauf und keine Fehler-Mail**, es läuft einfach nichts mehr.
> Darum: **einmal im Monat** in Abschnitt 4 nachsehen, ob heute ein grüner Haken steht. Fehlt er,
> unter **Actions → Backup** auf **Enable workflow** klicken (und mit „Run workflow“ einmal anstoßen).
> Jede Änderung am Repository (auch eine Zeile in dieser Anleitung) setzt die 60 Tage zurück.

---

## 5. Was gesichert wird und was nicht

**Der Drive-Ordner ist privat:** Er enthält alle Daten einschließlich der verschlüsselten Passwörter. Nicht
freigeben, auch nicht der Steuerberatung (für sie: ZIP-Export in der App).

**In der Sicherung (Drive-Ordner):**

* `db/belegbuch-JJJJ-MM-TT.sql.gz`: alle **Daten** des Belegbuchs: Belege, Zeilen, Dateiverweise,
  Dokumente, Verlauf (Änderungsprotokoll), Zahler, Liegenschaften, Kategorien, Steuersätze, Profile
  (Namen, Rollen, Sprachen) und die **Anmeldekonten** (E-Mail-Adressen und die verschlüsselten Passwörter,
  `auth.users` und `auth.identities`). Die letzten **30** Stände bleiben, ältere werden gelöscht.
* `files/…`: **jede** Datei aus dem Speicher `files` (Fotos, Scans, PDFs, Dokumente), unter dem gleichen
  Pfad wie dort. Es werden nur **neue** Dateien dazukopiert. Im Drive wird **nie** etwas überschrieben
  oder gelöscht: Auch eine in Supabase gelöschte Datei bleibt dort liegen.

**Nicht in der Sicherung:**

* **Die Tabellen und Zugriffsregeln selbst.** Sie stehen in den drei SQL-Dateien im Repository
  (`supabase/migrations/`); bei der Wiederherstellung werden sie zuerst ausgeführt.
* **Einstellungen des Supabase-Projekts:** der Schalter „Selbstregistrierung aus“, E-Mail-Vorlagen,
  Schlüssel, Region. Notieren Sie sich diese Einstellungen nach Abschnitt 2 oder lesen Sie sie in
  `docs/supabase-einrichtung.md` nach.
* **GitHub-Secrets und -Variablen** (Sie haben die Werte im Passwortmanager) und die Google-Zugangsdaten.
* **Die Veröffentlichung** (die App baut sich aus dem Repository jederzeit neu).
* **Alles, was zwischen 03:00 UTC und dem Ausfall erfasst wurde**: Es kann bis zu einem Tag fehlen. Für
  eine zusätzliche Handsicherung dient der Export (Excel/ZIP) in der App.
* **Supabases eigene Tagessicherungen:** gibt es im Gratisplan **nicht** („Automatic backups: Not included
  in free“, [supabase.com/pricing](https://supabase.com/pricing), 28.11.2026). Diese Sicherung ist Ihre einzige.

---

## 6. Wiederherstellung

Diese Schritte wurden **genau so mit einem Testlauf auf einem Computer durchgespielt** (siehe
Abschnitt 13: Sicherung → leere zweite Datenbank → Zeilen und Dateien verglichen). Gegen ein echtes
zweites Supabase-Projekt wurden sie **noch nicht** ausprobiert. **Machen Sie diese Probe einmal, solange
nichts kaputt ist** (Abschnitt 11, Punkt 9), nicht erst im Notfall.

Die Wiederherstellung braucht einen Computer mit Terminal und ist die eine Stelle, an der Hilfe einer
technisch erfahrenen Person sinnvoll ist. Alle Befehle sind unten vollständig aufgeführt.

**Wann:** Das Supabase-Projekt ist gelöscht, kaputt oder nach über einem Jahr Pause nicht mehr
rückholbar (Abschnitt 7). Ist das Projekt nur **pausiert**, brauchen Sie keine Wiederherstellung, sondern
im Dashboard **Resume project**.

**Vorbereitung auf dem Computer** (einmalig):

* **Postgres-Client** mit `psql` ab Version 17 (Mac: `brew install postgresql@17`; Windows: Installer von
  postgresql.org; Linux: `apt install postgresql-client`). Test: `psql --version`.
* **rclone** ([rclone.org/downloads](https://rclone.org/downloads/)) und die Programme `jq`, `curl`, `awk`
  (auf Mac/Linux meist schon da, sonst `brew install jq`).
* Den Programmcode: `git clone https://github.com/<github-name>/<repository>.git`, dann
  `cd Belegbuch`. Die Befehle unten laufen in einer **bash**-Shell (Mac/Linux Terminal; unter Windows
  „Git Bash“ oder WSL).

**Schritt 1: Neues, leeres Supabase-Projekt.** Wie in `docs/supabase-einrichtung.md` Schritte 1 bis 3
(Frankfurt, Selbstregistrierung aus, die drei SQL-Dateien ausführen). **Schritt 4 (Benutzer anlegen)
NICHT ausführen:** Die Benutzer kommen aus der Sicherung. Danach die vier Werte des neuen Projekts
bereithalten (Abschnitt 2, Schritt 1): Session-pooler-Verbindung, Project URL, geheimer Schlüssel.

**Schritt 2: Sicherung aus dem Drive holen.** Im Drive-Ordner die neueste Datei aus `db` und den ganzen
Ordner `files` auf den Computer laden (Rechtsklick → Herunterladen), zum Beispiel nach `~/belegbuch-sicherung/`
mit der Datei `belegbuch-2026-12-01.sql.gz` und dem Ordner `files`. (Der Ordner `files` kann groß sein; er
darf in einem ZIP kommen, dann entpacken.) Wenn die neueste Datei beschädigt ist (Schritt 3 meldet
„kein gültiges gzip“), nehmen Sie die vom Vortag.

**Schritt 3: Einspielen.** Im Ordner `Belegbuch` (Werte in Anführungszeichen durch Ihre ersetzen):

```bash
export TARGET_DB_URL='postgresql://postgres.NEUEREF:PASSWORT@aws-0-eu-central-1.pooler.supabase.com:5432/postgres'
export DUMP="$HOME/belegbuch-sicherung/belegbuch-2026-12-01.sql.gz"
export FILES_DIR="$HOME/belegbuch-sicherung/files"
export SUPABASE_URL='https://NEUEREF.supabase.co'
export SUPABASE_SERVICE_ROLE_KEY='sb_secret_…'
./scripts/restore.sh
```

Das Programm prüft zuerst, dass das Ziel bereit und **leer** ist (Tabellen vorhanden, keine Benutzer, keine
Belege) und bricht sonst ab, ohne etwas zu ändern. Dann lädt es die Datenbank **in einer einzigen
Transaktion** (ganz oder gar nicht), zählt die Zeilen jeder Tabelle in der Sicherung und in der neuen
Datenbank, lädt alle Dateien in den Speicher `files` und prüft, dass jede Datei, auf die ein Beleg oder
ein Dokument verweist, vorhanden ist. Erwartete Ausgabe am Ende, dazwischen eine Tabelle mit „ok“ hinter
jeder Zeile:

```
Datenbank wiederhergestellt.
Dateien wiederhergestellt: 123 im Speicher, alle 123 Verweise der Datenbank gefunden.
RESTORE OK.
```

Jede Zeile `ABWEICHUNG` oder eine Meldung `FEHLER:` bedeutet: **nicht weitermachen**, die Meldung notieren.

**Schritt 4: Die App auf das neue Projekt zeigen lassen.** In GitHub unter **Variables**
`VITE_SUPABASE_URL` und `VITE_SUPABASE_ANON_KEY` auf die Werte des **neuen** Projekts setzen und unter
**Actions → Deploy → Run workflow** neu veröffentlichen. In den **Secrets** `SUPABASE_DB_URL`, `SUPABASE_URL`
und `SUPABASE_SERVICE_ROLE_KEY` auf die neuen Werte setzen, damit die nächtliche Sicherung das neue
Projekt sichert. Die Passwörter der Benutzer sind unverändert (E-Mail und Passwort wie vorher).

**Schritt 5: Kontrolle.**

1. Als Anna anmelden. Die **Beleganzahl** (Belegliste, ohne Filter) mit dem Wert vor dem Ausfall vergleichen (zum Beispiel aus dem Export oder der Zahl
   „receipts“ in der Ausgabe von Schritt 3).
2. Einen Beleg mit Foto öffnen: Das **Bild muss erscheinen**.
3. Als Viktor anmelden: Oberfläche auf Russisch, Belege sichtbar.
4. Den Lauf **Actions → Backup → Run workflow** starten: grün, und die Zahl der Dateien im Drive stimmt.

**Wenn nur wenige Dateien fehlen** (Meldung „Datei(en) fehlen“): Die Datenbank ist trotzdem
vollständig geladen. Die fehlenden Pfade stehen in der Meldung; oft hilft es, den Ordner `files` aus dem Drive
erneut vollständig zu laden und `./scripts/restore.sh` mit einem **neuen leeren** Projekt zu wiederholen.

**Wichtig:** `restore.sh` läuft nur in ein **leeres** Projekt (ohne Benutzer, ohne Belege). Es überschreibt
nie ein Projekt mit Daten. Um es zu wiederholen, ein weiteres leeres Projekt anlegen (oder das erste
löschen und neu anlegen).

---

## 7. Das Gratisprojekt wach halten

**Was Supabase dazu sagt** (Quelle: [Supabase: Project Pausing](https://supabase.com/docs/guides/platform/free-project-pausing),
geprüft am 28.11.2026):

* Gratisprojekte werden pausiert, wenn sie **über 7 Tage zu wenig Aktivität** zeigen.
  „Eine Free-Plan-Projekt gilt als inaktiv, wenn es in der vergangenen Woche nicht genug **Datenbankaktivität
  von Benutzern** erhält.“ Als Faustregel nennt Supabase: **„ein paar Anfragen an die Datenbank pro Tag
  über die vorangegangene Woche genügen“.**
* Aktivität erzeugen: das Projekt im Dashboard besuchen oder **Anfragen über die API** an das Projekt
  senden (oder aus einer angebundenen Anwendung).
* Eine Woche vor der Pause kommt eine **Warn-E-Mail**, bei der Pause eine Bestätigung, jeweils an den
  Projektbesitzer.
* Ein pausiertes Projekt lässt sich **bis zu 1 Jahr lang** im Dashboard mit **Resume project**
  wiederherstellen (mit Daten und Einstellungen). Danach nicht mehr.

**Ob die nächtliche Sicherung allein ausreicht, steht in der Dokumentation nicht eindeutig.** Es wird nicht
gesagt, ob eine Verbindung wie die von `pg_dump` als „Benutzeraktivität“ zählt. Deshalb ruft die
Sicherung **zusätzlich jede Nacht einmal die Daten-Schnittstelle (REST) mit dem Schlüssel auf** und liest
dabei eine Zeile aus der Datenbank (Zeile „Supabase erreichbar (REST-Lesezugriff ok)“ im Protokoll). Das
entspricht genau dem, was Supabase nennt (API-Aufruf, der die Datenbank liest). Zusammen mit dem Betrieb
der App sollte das genügen. Antwortet Supabase nicht, wird die Sicherung **rot**, Sie bekommen eine Mail, und
im Fehlerfall „Projekt pausiert?“ drücken Sie im Dashboard **Resume project**.

Ob diese Maßnahme in der Praxis genügt, lässt sich erst nach einigen Wochen sagen: Bleibt die Warn-E-Mail
von Supabase aus, genügt sie. Sicher wäre nur der kostenpflichtige Plan (Pro, ab 25 USD im Monat), dort
werden Projekte nicht pausiert.

---

## 8. Im Betrieb: Demo-Hinweis, Störungen

**Die App zeigt oben „Demo – Daten werden nicht gespeichert“.** Das darf in der veröffentlichten App
nicht vorkommen: Es bedeutet, dass sie ohne Supabase-Verbindung läuft und nichts speichert.
Normalerweise verhindert das der Ablauf „Deploy“ (er bricht dann rot ab). Wenn Sie es trotzdem sehen:

1. **Nichts erfassen**, was Sie behalten wollen (beim Neuladen ist alles weg).
2. Prüfen Sie in GitHub unter **Settings → Secrets and variables → Actions → Variables**, ob
   `VITE_SUPABASE_URL` und `VITE_SUPABASE_ANON_KEY` vorhanden und richtig geschrieben sind.
3. **Actions → Deploy → Run workflow.** Ist der Lauf grün, Seite mit „Neu laden“ öffnen (am Handy die App
   schließen und neu öffnen; gespeicherte Seitenteile werden beim nächsten Start erneuert).

**Die App meldet „Anmeldung fehlgeschlagen. Bitte E-Mail und Passwort prüfen.“ bei richtigem Passwort.** Meist fehlt die Profilzeile oder
„Auto Confirm User“ war nicht gesetzt (siehe `docs/supabase-einrichtung.md`, Abschnitt 7).

**Die ganze App lädt nicht / Fehler beim Laden der Daten.** Ist das Supabase-Projekt pausiert?
Dashboard öffnen: **Resume project** (Abschnitt 7). Hat Supabase eine Störung, hilft nur Abwarten
(status.supabase.com).

**Lücken in der laufenden Belegnummer.** Die Nummern werden nie doppelt vergeben, aber nicht jede Nummer
erscheint in der Belegliste: Verworfene Entwürfe der Stapelerfassung, gelöschte Belege und abgebrochene Speichervorgänge
verbrauchen eine Nummer. Lücken sind also normal und kein Hinweis auf fehlende Belege; sagen Sie das der
Steuerberatung, falls sie danach fragt.

**Die Veröffentlichung schlägt fehl (Deploy rot).** Die zuletzt veröffentlichte Version bleibt online.
Die Fehlerzeile im Lauf lesen: „Supabase-Werte fehlen“ (Schritt 2) oder ein fehlgeschlagener Test
(dann hat eine Änderung etwas kaputtgemacht; bleibt online, was vorher lief).

---

## 9. App auf dem Handy installieren

Adresse der App öffnen (Abschnitt 2, Schritt 3).

**iPhone (Safari; andere Browser können das nicht):**

1. Die Adresse in **Safari** öffnen und anmelden.
2. Unten auf **Teilen** tippen (Quadrat mit Pfeil nach oben).
3. Nach unten wischen, **Zum Home-Bildschirm** wählen, **Hinzufügen**.
4. Das Belegbuch-Symbol auf dem Home-Bildschirm öffnet die App ohne Adressleiste.

**Android (Chrome):**

1. Die Adresse in **Chrome** öffnen und anmelden.
2. Oben rechts das Menü **⋮** → **App installieren** (oder **Zum Startbildschirm hinzufügen**).
3. Bestätigen. Das Symbol erscheint im Startbildschirm und in der App-Liste.

Die Kamera („Erfassen“) fragt beim ersten Mal nach der Erlaubnis. Auf dem iPhone muss sie unter
**Einstellungen → Safari → Kamera** oder beim Dialog erlaubt werden. Die App funktioniert ohne Netz
nicht (Belege liegen in Supabase). Nach einer neuen Veröffentlichung aktualisiert sich die App beim
nächsten Start von selbst.

---

## 10. Gratisgrenzen

Stand der Prüfung: **28.11.2026**. Preise und Grenzen ändern sich; bei Zweifel auf den Seiten nachsehen.

| Dienst | Grenze (Gratis) | Bedeutung für Sie | Quelle |
| --- | --- | --- | --- |
| Supabase Datenbank | **500 MB** je Projekt | Belegzeilen sind winzig; das reicht für viele Jahre | [Pricing](https://supabase.com/pricing) |
| Supabase Dateispeicher | **1 GB** gesamt | **Das ist die engste Grenze.** Die App verkleinert Fotos vor dem Speichern auf höchstens 2000 Pixel Kantenlänge (JPEG); das ergibt meist einige hundert KB je Seite (Schätzung, nicht gemessen), also Platz für mehrere tausend Seiten. Beobachten Sie die Belegung unter Supabase **Storage** | [Pricing](https://supabase.com/pricing) |
| Supabase Dateigröße | **50 MB** je Datei | reicht | [Storage-Limits](https://supabase.com/docs/guides/storage/uploads/file-limits) |
| Supabase Datenverkehr (Egress) | **5 GB** im Monat | Die nächtliche Sicherung lädt nur **neue** Dateien herunter (nicht jede Nacht alle), das schont die Grenze | [Pricing](https://supabase.com/pricing) |
| Supabase Pausierung | nach 1 Woche Inaktivität, 1 Jahr rückholbar | Abschnitt 7 | [Project Pausing](https://supabase.com/docs/guides/platform/free-project-pausing) |
| GitHub Pages | Seite höchstens **1 GB**, Verkehr **100 GB/Monat** (weich), 10 Veröffentlichungen/Stunde (weich); Veröffentlichung für Gratis-Konten nur aus **öffentlichen** Repositories | reicht weit | [Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), [Pages Verfügbarkeit](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site) |
| GitHub Actions | In **öffentlichen** Repositories sind die Standard-Läufer **kostenlos**. In privaten Repositories enthält GitHub Free **12 US-Dollar** Rechenguthaben im Monat (laut GitHub bei 0,006 US-Dollar je Minute auf Linux rechnerisch rund 2000 Minuten) | Die Sicherung braucht rund 2 Minuten am Tag (etwa 60 im Monat), die Veröffentlichung wenige Minuten je Änderung: reicht | [Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions) |
| Cloudflare Pages (Alternative) | 20 000 Dateien, 25 MiB je Datei | reicht | [Limits](https://developers.cloudflare.com/pages/platform/limits/) |

Hinweis zu GitHub Pages: Die Nutzungsbedingungen verbieten Pages als Gratis-Hosting für „Online-Geschäft,
E-Commerce oder Software als Dienst, die vorrangig dem Handel dient“ (Seite „Pages limits“). Eine
Belegverwaltung für drei Personen ist das nicht; wer unsicher ist, nimmt Cloudflare Pages.

**Wenn der Dateispeicher (1 GB) voll wird:** Supabase meldet es per E-Mail. Dann entweder den kostenpflichtigen
Plan nehmen (Pro, 100 GB) oder alte Fotos komprimiert neu hochladen. Die Sicherung hat im Drive den Platz
Ihres Google-Kontos (15 GB gratis).

---

## 11. Abnahme mit echten Belegen

Einmal durchführen, **bevor** die App für alle freigegeben wird, mit **fünf Altbelegen**: **zwei
Handyfotos** und **drei Seiten eines Scanner-PDFs** (Ricoh). Haken setzen, was klappt; was nicht klappt,
mit Beleg und Gerät notieren.

- [ ] 1. **Erfassen:** Alle fünf Belege erfassen (die drei Scanner-Seiten über die Stapelerfassung oder als PDF). Lieferant,
      Datum, Betrag und Steuersatz stimmen mit dem Papierbeleg überein; ein Fehler der Texterkennung wird
      vor dem Speichern im Formular korrigiert.
- [ ] 2. **Prüfen:** Als Anna jeden der fünf Belege **prüfen**. Danach lassen sie sich als Viktor nicht mehr ändern.
- [ ] 3. **Foto sichtbar:** Bei jedem Beleg erscheint das Foto bzw. die PDF-Seite und lässt sich öffnen.
- [ ] 4. **Export:** In der Belegliste das richtige Jahr/Zeitraum einstellen, **Excel** und **ZIP** exportieren.
- [ ] 5. **Zeile gegen Datei:** ZIP auf dem Computer öffnen. Eine Zeile der Excel-Tabelle aussuchen und die
      zugehörige Datei im ZIP öffnen: Belegnummer, Lieferant und Betrag der Zeile passen zur Datei.
- [ ] 6. **Viktor auf Russisch:** Als Viktor anmelden und **jede** Seite durchklicken (Statistik, Belege, Erfassen,
      Stapelerfassung, Dokumente, Einstellungen, Fehlermeldungen provozieren, zum Beispiel ein leeres Formular
      speichern): **kein deutscher Text**.
- [ ] 7. **iPhone Safari:** Auf einem iPhone in Safari einen Beleg öffnen und die Datei (PDF) und den Export
      **herunterladen**: das Herunterladen funktioniert.
- [ ] 8. **Kamera:** Auf dem Handy „Erfassen“ öffnen: die **Kamera öffnet sich**, das Foto lässt sich aufnehmen
      und übernehmen. Auch „Zum Home-Bildschirm“ hinzufügen (Abschnitt 9) und die App von dort öffnen.
- [ ] 9. **Sicherung und Wiederherstellungsprobe:** Am nächsten Morgen: Sicherungslauf grün (Abschnitt 4), die
      fünf Dateien liegen im Drive. Dann **einmal** die Wiederherstellung (Abschnitt 6) in ein zweites,
      leeres Supabase-Projekt durchspielen und Beleganzahl und ein Bild vergleichen. Danach das
      Probeprojekt löschen.
- [ ] 10. **Demo-Hinweis:** In der veröffentlichten App erscheint **kein** Demo-Hinweis.

---

## 12. Was noch nicht ausprobiert wurde

Beim Schreiben standen **kein** Supabase-Projekt, **kein** Hosting-Konto und **kein** Google-Zugang zur
Verfügung. Deshalb ist Folgendes geschrieben, aber **nicht gegen die echten Dienste ausprobiert**:

* Veröffentlichen mit GitHub Pages (Ablauf `deploy.yml`) und die Alternative Cloudflare.
* Die nächtliche Sicherung (`backup.yml`) in GitHub, die Installation von `pg_dump` und `rclone` dort.
* Verbindung mit der echten Supabase-Datenbank über den Session pooler, der echte Dateispeicher (die
  Schnittstellen wurden nach dem Code von `supabase-js` nachgebildet, nicht gegen Supabase getestet),
  die Version von `pg_dump` gegen Supabases Postgres.
* **Google Drive** mit Dienstkonto oder OAuth (Schritt 4): hier wurde nur der Teil von rclone getestet,
  der in einen lokalen Ordner schreibt.
* Die Wiederherstellung in ein **echtes** zweites Supabase-Projekt (mit dem echten Datenbank-Benutzer
  `postgres`, der kein Administrator ist). Im Test lief sie als Administrator einer lokalen Datenbank.
* Die Abnahme mit echten Belegen (Abschnitt 11), das Installieren auf iPhone und Android, die Kamera.

Was **ausprobiert** wurde (lokal, wiederholbar mit `scripts/backup-selftest.sh`): siehe Abschnitt 13.

---

## 13. Für Entwickler

* **Tests:** `npm test` (App), `supabase/tests/run-local.sh` (Datenbankregeln).
* **Sicherung und Wiederherstellung lokal prüfen:** `scripts/backup-selftest.sh` startet eine lokale
  PostgreSQL, spielt die Migrationen ein, legt Benutzer und Belege über die eigenen Funktionen der App an,
  lässt `scripts/backup.sh` dreimal laufen (rclone auf einen lokalen Ordner, eine Attrappe der
  Supabase-Schnittstellen), provoziert Fehler (falscher Schlüssel, unerreichbare Datenbank, Drive ohne
  Zugang, falsch große Datei), spielt per `scripts/restore.sh` in eine zweite leere Datenbank ein und
  vergleicht Tabelleninhalte (Zeilenzahl und Prüfsumme) und Dateiprüfsummen. Braucht: PostgreSQL-16-Server,
  `rclone`, `node`, `jq`, `curl`.
* **Aufbau der Sicherung:** `scripts/backup.sh` (Einstellungen am Dateianfang), `scripts/lib/supabase-storage.sh`
  (gemeinsam mit `restore.sh`). Der Speicher ist austauschbar: `STORAGE_SOURCE=supabase` im Betrieb,
  `STORAGE_SOURCE=dir` mit einem lokalen Ordner für Tests. Das Ziel ist jeder rclone-Pfad (`BACKUP_DEST`).
  Die Sicherung prüft sich selbst: Datei nicht leer, gzip gültig, alle erwarteten Tabellen und beide
  Endmarken vorhanden, hochgeladene Größe gleich, **jedes** Objekt des Speichers im Drive mit gleicher
  Größe; erst dann meldet sie Erfolg. (Bewusst strenger als „gleiche Anzahl“: Im Drive dürfen mehr Dateien
  liegen, weil dort nie gelöscht wird.)
* **Unterpfad:** Die App läuft auch unter `https://name.github.io/Belegbuch/`. Der Pfad kommt aus
  `VITE_BASE_PATH` (Standard `/`; der Ablauf setzt `/<Repository-Name>/`). Er wirkt auf Vite (`base`), den
  Router, `start_url`/`scope` des Manifests, die OCR-Dateien (`tesseract/`) und den pdf.js-Worker.
* **Symbole:** `npm run icons` erzeugt die PNG-Symbole aus `public/icon.svg` (192, 512, maskierbar, Apple).
