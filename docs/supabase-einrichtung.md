# Belegbuch: Supabase einrichten

Diese Anleitung ist für Sie als Besitzer, ohne Programmierkenntnisse. Sie brauchen etwa 30 Minuten.
Am Ende speichert das Belegbuch Belege und Fotos in Ihrem eigenen Supabase-Projekt in Frankfurt.

Was Sie dafür brauchen: einen Computer mit Browser, eine E-Mail-Adresse für das Konto und die
Ordner `supabase/migrations` (drei SQL-Dateien) aus dem Belegbuch-Projekt.

> Solange diese Schritte nicht gemacht sind, läuft das Belegbuch als Demo. Es zeigt oben den Hinweis
> „Demo – Daten werden nicht gespeichert“, und beim Neuladen ist alles weg.

## 1. Konto und Projekt anlegen

1. Auf <https://supabase.com> mit „Start your project“ ein Konto anlegen und anmelden.
2. „New project“ wählen.
3. Eintragen:
   - **Name:** `Belegbuch`
   - **Database Password:** ein langes Passwort erzeugen lassen und in Ihrem Passwortmanager
     speichern. Das Belegbuch selbst braucht es nicht.
   - **Region:** **Central EU (Frankfurt)**. Das ist wichtig: Belege und Fotos bleiben damit in der EU.
   - Tarif: „Free“ genügt.
4. „Create new project“ und warten, bis das Projekt bereit ist (einige Minuten).

## 2. Selbstregistrierung ausschalten

Niemand außer Ihnen darf sich ein Konto anlegen können.

1. Links **Authentication** öffnen, dann **Sign In / Providers** (je nach Version auch „Providers“ oder „Settings“).
2. Bei **Allow new users to sign up** den Schalter **ausschalten** und speichern.
3. Der Anbieter **Email** bleibt eingeschaltet (damit die Anmeldung mit E-Mail und Passwort geht).

## 3. Die drei SQL-Dateien ausführen

Reihenfolge einhalten: 0001, dann 0002, dann 0003.

1. Links **SQL Editor** öffnen, **New query** wählen.
2. Den kompletten Inhalt von `supabase/migrations/0001_schema.sql` hineinkopieren und **Run** drücken.
   Erwartet wird „Success. No rows returned“. Fragt der Editor bei 0001 oder 0002 wegen einer „destructive operation“ nach, bestätigen Sie: Es werden dabei nur die eigenen Regeln und Auslöser des Belegbuchs neu gesetzt, keine Daten gelöscht.
3. Neue Abfrage, Inhalt von `0002_policies.sql` einfügen, **Run**.
4. Neue Abfrage, Inhalt von `0003_seed.sql` einfügen, **Run**.

Danach gibt es: die Tabellen, die Zugriffsregeln, den privaten Speicher `files` und die Startdaten
(Zahler Viktor, Anna, Bernd, die zwei Liegenschaften, die Steuersätze 20/13/10/0 und die zehn Kategorien).
Die Dateien dürfen ohne Schaden ein zweites Mal ausgeführt werden.

> **Hinweis:** Die Namen und Adressen im Repository (Anna, Bernd, Viktor, „Stadtwohnung“, „Landhaus“) sind
> **Beispiele**. Die echten Zahler und Liegenschaften tragen Sie in der App unter **Einstellungen** ein
> (Administratoren können dort Zahler und Liegenschaften umbenennen). Wer `0003_seed.sql` schon mit früheren
> Werten ausgeführt hat, behält die Werte in seiner Datenbank.

Von Hand legen Sie **nichts weiter** an: keine Tabellen, keinen Speicher („Storage bucket“), keine Regeln.

## 4. Die drei Benutzer anlegen

Zuerst die Anmeldekonten, dann die Profile.

**a) Anmeldekonten:** **Authentication → Users → Add user → Create new user**. Dreimal, jeweils mit
E-Mail-Adresse und Passwort der Person, und den Haken **Auto Confirm User** setzen:

| Person | Rolle |
| --- | --- |
| Anna | Administratorin |
| Bernd | Administrator |
| Viktor | Mitglied (russische Oberfläche) |

**b) Profile:** Ohne Profil kann sich niemand anmelden und nichts sehen. Im **SQL Editor** eine neue
Abfrage öffnen, den folgenden Text einfügen, die drei E-Mail-Adressen durch die echten ersetzen
(die Adressen aus Schritt a) und **Run** drücken:

```sql
insert into public.profiles (id, name, role, lang)
select id, 'Anna', 'admin', 'de' from auth.users where email = 'anna@example.test';

insert into public.profiles (id, name, role, lang)
select id, 'Bernd', 'admin', 'de' from auth.users where email = 'bernd@example.test';

insert into public.profiles (id, name, role, lang)
select id, 'Viktor', 'member', 'ru' from auth.users where email = 'viktor@example.test';
```

Kontrolle (muss drei Zeilen mit den richtigen Rollen zeigen):

```sql
select p.name, p.role, p.lang, u.email
from public.profiles p join auth.users u on u.id = p.id
order by p.name;
```

Passwort ändern oder jemanden sperren: unter **Authentication → Users** beim jeweiligen Konto.

## 5. Adresse und Schlüssel ins Belegbuch eintragen

1. In Supabase **Project Settings → API** öffnen (oder oben **Connect**).
2. Zwei Werte kopieren:
   - **Project URL**, sie sieht aus wie `https://abcdefgh.supabase.co`
   - **anon public** (in neueren Versionen: **Publishable key**), ein langer Schlüssel
3. Im Belegbuch-Ordner die Datei `.env.example` kopieren, die Kopie `.env.local` nennen und eintragen:

   ```
   VITE_SUPABASE_URL=https://abcdefgh.supabase.co
   VITE_SUPABASE_ANON_KEY=der-lange-anon-schluessel
   ```

4. Das Belegbuch neu starten (`npm run dev`). Der Demo-Hinweis verschwindet, die Anmeldung geht jetzt
   über Supabase.
5. Läuft das Belegbuch auf einem Webserver (Hosting), tragen Sie dieselben zwei Werte dort ein und bauen
   die Seite neu. Wie das mit GitHub Pages geht, steht in [`betrieb.md`](betrieb.md), Schritt 2 und 3.

### Wichtig: den service-role-Schlüssel niemals verwenden

Unter „API“ steht noch ein zweiter Schlüssel: **service_role** (neu: **Secret key**). Er hebt
**alle Zugriffsregeln auf**. Er darf **nie** ins Belegbuch, nie in `.env.local`, nie in eine Datei
im Projekt und nie in eine Nachricht. Wer ihn hat, kann alle Belege lesen und löschen. Das Belegbuch
weigert sich zu starten, wenn es erkennt, dass dieser Schlüssel eingetragen wurde. Der **anon**-Schlüssel
dagegen ist öffentlich gedacht: Er schützt nichts allein, die Regeln aus `0002_policies.sql` und die
Anmeldung schützen die Daten.

## 6. Ausprobieren

1. Als Anna anmelden: Statistik, Einstellungen (Zahler, Liegenschaften, Kategorien, Steuersätze) und
   „Erfassen“ stehen offen.
2. Einen Beleg mit Foto erfassen. Foto und Beleg müssen nach dem Neuladen noch da sein.
3. Als Viktor anmelden (anderes Browserfenster): Er sieht alle Belege, kann eigene ungeprüfte Belege
   ändern und löschen, aber keine geprüften, keine fremden und keine Einstellungen.
4. Anna prüft einen Beleg. Danach kann Viktor ihn nicht mehr ändern.

## 7. Gut zu wissen

- **Löschen:** Ein gelöschter Beleg wird nur ausgeblendet. Er bleibt mit Verlauf in der Datenbank.
- **Belegnummern** zählen immer weiter und werden nie wieder vergeben. Wird ein Speichern abgebrochen
  oder ein Beleg gelöscht, kann eine Nummer fehlen. Das ist gewollt.
- **Fotos** liegen in einem privaten Speicher. Angezeigt werden sie nur über Links, die nach etwa
  einer Minute ablaufen und nur für angemeldete Benutzer erzeugt werden.
- **Pausiert:** Im kostenlosen Tarif pausiert Supabase ein Projekt, das eine Woche lang kaum genutzt wurde.
  Dann im Supabase-Dashboard **Resume project** wählen (bis zu 1 Jahr lang möglich). Die tägliche
  Sicherung hält das Projekt zusätzlich wach, siehe [`betrieb.md`](betrieb.md), Abschnitt 7.
- **Anmeldung klappt nicht, obwohl das Passwort stimmt:** Meist fehlt die Profilzeile (Schritt 4b),
  oder beim Anlegen des Kontos war „Auto Confirm User“ nicht gesetzt.
- **Sicherung:** Der kostenlose Tarif enthält **keine** automatischen Sicherungen von Supabase. Die
  tägliche Sicherung in Ihren Google-Drive-Ordner und die Wiederherstellung beschreibt
  [`betrieb.md`](betrieb.md) (Abschnitte 2, 4 bis 6). Zusätzlich lässt sich jederzeit der Export
  (Excel/ZIP) des Belegbuchs ablegen.

## 8. Für Entwickler: Tests

- `npm test` läuft ohne Supabase. Die Tests mit dem echten Projekt werden dabei übersprungen.
- `supabase/tests/run-local.sh` spielt die drei SQL-Dateien in eine wegwerfbare lokale PostgreSQL ein
  (mit Attrappen für Supabase `auth` und `storage`) und prüft die Zugriffsregeln als Anna, Viktor,
  Bernd, Fremder und nicht angemeldet. Das ersetzt keinen Test gegen das echte Projekt.
- `npm run test:int` führt dieselben Verhaltenstests wie für den Demo-Speicher gegen ein **echtes**
  Supabase-Projekt aus. Dafür ein **eigenes Test-Projekt** anlegen (die Tests erzeugen Belege, Zahler,
  Kategorien und Dateien, die die App nicht mehr löschen kann), dort Schritte 2 bis 4 wiederholen und
  in `.env.test.local` eintragen: `SUPABASE_TEST_URL`, `SUPABASE_TEST_ANON_KEY`,
  `SUPABASE_TEST_ADMIN_EMAIL`, `SUPABASE_TEST_ADMIN_PASSWORD` (Anna), `SUPABASE_TEST_MEMBER_EMAIL`,
  `SUPABASE_TEST_MEMBER_PASSWORD` (Viktor).
