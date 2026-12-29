# Uur-app G-Comp

Uren invullen op de gsm (fase 1) en per klant en maand factureren (fase 2) volgens `261201_Bouwplan_UurApp.md`.

## Factureren (fase 2)

Pagina **Facturen** (`/facturen.html`):

1. Kies de periode (een maand of een kwartaal) en een klant: je ziet de factuurregels per werktype en tarief (aantal = som van de per registratie afgeronde minuten).
2. **Factuur klaarzetten**: de open factureerbare uren gaan naar status `klaargezet` en kunnen niet meer gewist of op een tweede factuur gezet worden.
3. **Kopieer opdracht voor Claude** en plak die in Claude: de Billit-connector maakt er een concept van (er wordt niets verstuurd).
4. Download de **pdf-bijlage** (titel bv. "Werkuren 1ste kwartaal 2026"; datum, van, tot, duur, omschrijving; geen totalen, geen type werk en geen btw-nummer) en koppel die in Billit aan het concept.
5. Vul het factuurnummer uit Billit in en kies **Markeer als gefactureerd**. Of **Annuleer**: de uren staan dan weer open.

Uren die na het klaarzetten nog bijkomen, blijven open voor een volgende factuur.

**Per kwartaal**: zet bij de klant in Beheer *Facturatie* op *Per kwartaal*. De run per maand slaat die klant dan over;
op de laatste dag van maart, juni, september en december volgt na de maandrun een kwartaalrun voor die klanten.
Een kwartaalfactuur kan ook manueel: kies het kwartaal en zet de factuur klaar (of start de run voor het kwartaal,
die neemt alle klanten met open uren in dat kwartaal mee).

**Met de Billit-API** (als `BILLIT_API_KEY` en `BILLIT_PARTY_ID` ingesteld zijn) vervangen stap 3 tot 5 door één knop
**Maak concept in Billit**: de factuur komt in Billit met de pdf als extra bijlage en het Billit-ID komt terug in de app.
Billit verstuurt niets; je kijkt na en verstuurt zelf. **Run** doet dat voor alle klanten van de maand, en op de
laatste dag van de maand gebeurt het automatisch (GitHub Actions, `.github/workflows/maandrun.yml`).
Een herhaalde aanvraag maakt geen tweede factuur (Idempotency-Key = factuur-ID). Instellen: zie docs/INSTALLATIE.md.
**Uren importeren** (Beheer): plak een lijst uit Teamleader of Excel met kolomkoppen (Datum, Van, Tot, Type, Bedrijfsnaam,
Beschrijving, Factureerbaar, Gefactureerd, Uurprijs). Je krijgt eerst een controle per regel (klant, werktype, omschrijving,
dubbels) en kan ontbrekende gegevens aanvullen of regels overslaan. Standaard het tarief van het werktype.

**Aanpassen**: een open registratie pas je aan met **Wijzig** (bij Recent op de invoerpagina, of bij de registraties van een klant op Facturen). Het tarief blijft dat van toen, tenzij je een ander werktype kiest. Klaargezette of gefactureerde uren kunnen niet meer aangepast worden (annuleer eerst de factuur).

**CSV-export** per maand, per kwartaal of alles (puntkomma, opent rechtstreeks in Excel) dient als back-up.

## Tickets

Pagina **Tickets** (`/tickets.html`): telefoontickets invoeren en alle open tickets opvolgen (nieuw, bezig, wacht op klant, klaar).
Mails uit de supportmailbox komen binnen via een geplande taak op `POST /api/planning/tickets`, met een eigen sleutel
(`TICKET_SLEUTEL`) die alleen tickets kan aanmaken en bijwerken. Een mailconversatie is altijd een ticket; een antwoord
werkt het bij en heropent het als het op "wacht op klant" of "klaar" stond. De klant wordt herkend aan de
maildomeinen of adressen bij de klant (**Beheer**). Onbekend of dubbelzinnig: klant "onbekend", rood gemarkeerd.
Uren vul je zelf in op de pagina Invoer; daar kan je optioneel een ticket van die klant kiezen, ook meerdere
registraties voor hetzelfde ticket. Het ticket toont het totaal. Er worden nooit automatisch uren gemaakt. Zie [docs/TICKETS.md](docs/TICKETS.md).

- `src/` webapp (HTML/CSS/JS, geen build), `staticwebapp.config.json` met login en rol `eigenaar`
- `api/` ingebouwde Azure Functions (Node 22), opslag in Azure Table Storage
- `api/lib/rekenregels.js` afronding, tarief en factuurregels; `src/js/rekenregels.js` is een identieke kopie (test bewaakt dat)
- `api/lib/billit.js` Billit-API (standaard de sandbox)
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

Geen sleutels in de code of in Git. De databaseverbinding, de Billit-sleutel, de planningssleutel en de ticketsleutel staan alleen
in de application settings van de Static Web App. Het deploy-token staat alleen als GitHub-secret.
