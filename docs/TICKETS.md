# Tickets uit de supportmailbox

## Instellen
1. **Azure** (Static Web App > Settings > Environment variables, *Production*): `TICKET_SLEUTEL`, een lange willekeurige
   tekst van minstens 32 tekens. Gebruik een andere waarde dan `PLANNING_SLEUTEL`. Zonder deze instelling weigert de app alles.
   Aanmaken in PowerShell: `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 48 | ForEach-Object {[char]$_})`
2. **Beheer > Klanten**: vul per klant de maildomeinen of adressen in, bv. `klant.be, jan@gmail.com`.
   Algemene diensten zoals gmail.com kan je alleen als volledig adres invullen. Delen twee klanten een domein,
   zet dan bij elke klant de volledige adressen. Het kan ook met het importbestand: veld `mailAdressen` per klant.
3. **Geplande taak**: dezelfde sleutel als geheim bij de taak bewaren, nooit in Git of in een chat.

## Aanroep
`POST /api/planning/tickets` met header `x-ticket-sleutel` en 1 tot 50 mails:

```json
{ "mails": [ {
  "conversatieId": "AAQk...",
  "afzender": "info@klant.be",
  "onderwerp": "Outlook start niet",
  "samenvatting": "Outlook blijft hangen bij het opstarten.",
  "categorie": "m365",
  "ontvangen": "2026-12-23T09:00:00Z",
  "mailLink": "https://outlook.office365.com/..."
} ] }
```

`categorie`: `m365`, `toestel`, `netwerk` of `overig`. Het antwoord geeft per mail, in dezelfde volgorde,
`nieuw`, `bijgewerkt`, `ongewijzigd` of `fout`. HTTP 207 = minstens een mail had een fout; de rest is verwerkt.
Dezelfde mails opnieuw sturen is veilig. Een antwoordconcept hoort alleen bij `nieuw`.
