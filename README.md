# Uur-app G-Comp

Uren invullen op de gsm (fase 1 van `261201_Bouwplan_UurApp.md`).

- `src/` webapp (HTML/CSS/JS, geen build), `staticwebapp.config.json` met login en rol `eigenaar`
- `api/` ingebouwde Azure Functions (Node 22), opslag in Azure Table Storage
- `api/lib/rekenregels.js` afronding en tarief; `src/js/rekenregels.js` is een identieke kopie (test bewaakt dat)
- `tools/` lokale hulpmiddelen (Azurite, dev-server, iconen)

## Lokaal

```bash
npm install && npm install --prefix api
npm test                  # tarief en afronding
npm run test:integratie   # API tegen Azurite
npm run dev               # http://localhost:4280 (doet alsof je eigenaar bent)
```

Installatie in Azure: zie [docs/INSTALLATIE.md](docs/INSTALLATIE.md).

## Geheimen

Geen sleutels in de code of in Git. De databaseverbinding staat alleen in de application setting
`STORAGE_CONNECTION_STRING` van de Static Web App. Het deploy-token staat alleen als GitHub-secret.
