# Uur-app G-Comp

Uren invullen op de gsm (fase 1) en per klant en maand factureren (fase 2) volgens `261201_Bouwplan_UurApp.md`.

## Factureren (fase 2)

Pagina **Facturen** (`/facturen.html`):

1. Kies de maand en een klant: je ziet de factuurregels per werktype en tarief (aantal = som van de per registratie afgeronde minuten).
2. **Factuur klaarzetten**: de open factureerbare uren gaan naar status `klaargezet` en kunnen niet meer gewist of op een tweede factuur gezet worden.
3. **Kopieer opdracht voor Claude** en plak die in Claude: de Billit-connector maakt er een concept van (er wordt niets verstuurd).
4. Download de **pdf-bijlage** (datum, van, tot, duur, type werk, omschrijving; geen totalen) en koppel die in Billit aan het concept.
5. Vul het factuurnummer uit Billit in en kies **Markeer als gefactureerd**. Of **Annuleer**: de uren staan dan weer open.

Uren die na het klaarzetten nog bijkomen, blijven open voor een volgende factuur.
**CSV-export** per maand of alles (puntkomma, opent rechtstreeks in Excel) dient als back-up.

- `src/` webapp (HTML/CSS/JS, geen build), `staticwebapp.config.json` met login en rol `eigenaar`
- `api/` ingebouwde Azure Functions (Node 22), opslag in Azure Table Storage
- `api/lib/rekenregels.js` afronding, tarief en factuurregels; `src/js/rekenregels.js` is een identieke kopie (test bewaakt dat)
- `api/lib/pdf.js` pdf-bijlage (eigen kleine pdf-schrijver, geen extra pakketten)
- `tools/` lokale hulpmiddelen (Azurite, dev-server, iconen)

## Lokaal

```bash
npm install && npm install --prefix api
npm test                  # tarief, afronding, factuurregels, pdf
npm run test:integratie   # API tegen Azurite
npm run dev               # http://localhost:4280 (doet alsof je eigenaar bent)
```

Installatie in Azure: zie [docs/INSTALLATIE.md](docs/INSTALLATIE.md).

## Geheimen

Geen sleutels in de code of in Git. De databaseverbinding staat alleen in de application setting
`STORAGE_CONNECTION_STRING` van de Static Web App. Het deploy-token staat alleen als GitHub-secret.
