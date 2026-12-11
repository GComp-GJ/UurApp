# Installatie in Azure (portal, ±15 minuten)

Kies overal dezelfde regio, bv. **West Europe**.

## 1. Storage account (database)
1. Portal → **Storage accounts** → **Create**.
2. Resourcegroep: die van de uur-app. Naam bv. `gcompuren` (kleine letters, uniek). Performance **Standard**, redundancy **LRS**.
3. Tab *Advanced*: laat "Require secure transfer" aan, minimum TLS 1.2, **Allow Blob anonymous access: uit**.
4. **Create**. Daarna: *Security + networking* → **Access keys** → **Show** bij *Connection string* van key1 → kopieer.
   Plak die nergens anders dan in stap 2.4.

## 2. Static Web App
1. Portal → **Static Web Apps** → **Create**.
2. Plan: **Free**. Naam bv. `uren-gcomp`. Regio voor de API: West Europe.
3. Deployment source: **Other** (niet GitHub: de workflow staat al in de repo). **Create**.
4. Open de app → *Settings* → **Environment variables** → *Production* → **Add**:
   naam `STORAGE_CONNECTION_STRING`, waarde = de connection string uit stap 1.4 → **Apply**.
5. *Overview* → **Manage deployment token** → kopieer het token.

## 3. GitHub
1. Repo → *Settings* → *Secrets and variables* → *Actions* → **New repository secret**:
   naam `AZURE_STATIC_WEB_APPS_API_TOKEN`, waarde = token uit stap 2.5.
2. *Actions* → workflow **Test en deploy** → **Run** opnieuw (of push iets naar `main`).
   De job *test* draait eerst de tests voor tarief en afronding; pas als die slagen wordt er gedeployed.

## 4. Alleen jouw account: rol `eigenaar`
1. Static Web App → *Settings* → **Role management** → **Invite**.
2. Authorization provider: **Microsoft Entra ID**. Invitee details: je eigen e-mailadres.
   Domain: het adres van je app (zie *Overview*, bv. `xxx.azurestaticapps.net`). Role: `eigenaar`. Expiration: bv. 24 uur.
3. **Generate** → open de link op je gsm, log in, geef toestemming.
4. Iedereen anders die inlogt krijgt "Geen toegang" (pagina's) en 403 (API).

## 5. Op het startscherm
- iPhone (Safari): deelknop → **Zet op beginscherm**.
- Android (Chrome): menu ⋮ → **Toevoegen aan startscherm**.

## Controle "alleen mijn account" (na deploy)
In een privévenster, niet ingelogd:
```bash
curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" https://<jouw-app>.azurestaticapps.net/api/stamdata
```
Verwacht: `302` naar `/.auth/login/aad`. Inloggen met een ander Microsoft-account dan het jouwe geeft "Geen toegang".

## De eerste keer
Bij de eerste aanroep maakt de app de tabellen aan en vult de startgegevens in:
4 werktypes (onsite 1 = € 50; onsite 2, kantoor remote, kantoor diverse = € 65, excl. btw)
en de klanten Orange Immo en Orange Beheer met standaardtype onsite 1.
Vul hun btw-nummer en adres in via **Beheer**.

## Billit-API en maandrun (fase 2)

**Eerst in Billit:** Instellingen > Algemeen > Geavanceerd: zet **"Facturen automatisch naar de klant versturen"** uit.
Staat die aan, dan verstuurt Billit elke dag om 9 uur alle nog niet verstuurde facturen, ook de concepten uit de app.

**Sleutel aanvragen:** vraag Billit Support om een API-sleutel, eerst voor de sandbox (https://my.sandbox.billit.be).
De PartyID van je bedrijf zie je in Billit. Sandbox en productie hebben elk een eigen sleutel en PartyID.

**In Azure** (Static Web App > Settings > Environment variables / Application settings), nooit in Git of in een chat:

| Naam | Waarde |
|---|---|
| `BILLIT_API_KEY` | sleutel uit Billit |
| `BILLIT_PARTY_ID` | PartyID van G-Comp |
| `BILLIT_API_URL` | leeg laten = sandbox. Pas na een goede test: `https://api.billit.be` |
| `BILLIT_BETAALTERMIJN_DAGEN` | optioneel, standaard `30` |
| `PLANNING_SLEUTEL` | lange willekeurige tekst (minstens 32 tekens), zelfde als het GitHub-secret hieronder |

Een `PLANNING_SLEUTEL` maak je bijvoorbeeld in PowerShell:
`-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 48 | ForEach-Object {[char]$_})`

**In GitHub** (repo > Settings > Secrets and variables > Actions):
- secret `PLANNING_SLEUTEL`: dezelfde waarde als in Azure;
- variable `APP_URL`: `https://brave-bay-0649cda03.8.azurestaticapps.net` (zonder `/` op het einde).

**Hoe de run werkt:** de workflow "Maandrun facturen" draait elke avond van dag 28 tot 31 om 18:00 UTC.
De app kijkt zelf of het in Brussel de laatste dag van de maand is en maakt dan voor elke klant met open
factureerbare uren een concept in Billit, met de pdf als bijlage en die dag als factuurdatum.
Mislukt er iets, dan faalt de workflow en krijg je een mail van GitHub; op de pagina Facturen zie je per run wat lukte.
Een manuele run start je op de pagina Facturen. Een run opnieuw doen is veilig: wat al in Billit staat, wordt niet opnieuw gemaakt.
