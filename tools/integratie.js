// Integratietest: API-handlers tegen Azurite. Gebruik: npm run test:integratie
const assert = require('node:assert/strict');
const http = require('node:http');
const { startAzurite } = require('./azurite');

const principal = (rollen) => ({
  'x-ms-client-principal': Buffer.from(JSON.stringify({ userId: 'x', userRoles: ['anonymous', 'authenticated', ...rollen] })).toString('base64'),
});
const EIGENAAR = principal(['eigenaar']);

(async () => {
  const stop = await startAzurite(10012);
  const { behandel } = require('../api/lib/handlers');
  const roep = (method, pad, { body, query = {}, headers = EIGENAAR } = {}) => behandel({ method, pad, body, query, headers });
  let stappen = 0;
  const stap = (t) => console.log(`ok ${++stappen} - ${t}`);
  try {
    let r = await roep('GET', 'stamdata', { headers: {} });
    assert.equal(r.status, 403); stap('zonder login: 403');
    r = await roep('GET', 'stamdata', { headers: principal([]) });
    assert.equal(r.status, 403); stap('ingelogd zonder rol eigenaar: 403');

    // Lege database: de pagina vraagt registraties en stamdata tegelijk op (bug 3/12: TableNotFound)
    const [regs, stam] = await Promise.all([roep('GET', 'registraties', { query: { maand: '2026-12' } }), roep('GET', 'stamdata')]);
    assert.equal(regs.status, 200, JSON.stringify(regs.jsonBody)); assert.deepEqual(regs.jsonBody, []);
    assert.equal(stam.status, 200);
    stap('lege database: registraties en stamdata tegelijk opvragen werkt');

    r = await roep('GET', 'stamdata');
    assert.equal(r.status, 200);
    const { klanten, werktypes } = r.jsonBody;
    assert.deepEqual(werktypes.map((w) => [w.naam, w.tariefCent]), [
      ['Werkuren kantoor diverse', 6500], ['Werkuren kantoor remote', 6500],
      ['Werkuren onsite 1', 5000], ['Werkuren onsite 2', 6500],
    ]);
    assert.deepEqual(klanten.map((k) => [k.naam, k.standaardWerktypeId]), [['Orange Beheer', 'onsite-1'], ['Orange Immo', 'onsite-1']]);
    stap('startgegevens: 4 werktypes met tarief, Orange Immo/Beheer met onsite 1');

    r = await roep('GET', 'stamdata');
    assert.equal(r.jsonBody.werktypes.length, 4); assert.equal(r.jsonBody.klanten.length, 2);
    stap('startgegevens worden niet dubbel aangemaakt');

    r = await roep('POST', 'registraties', { body: { klantId: 'orange-immo', werktypeId: 'onsite-1', datum: '2026-12-03', van: '09:00', tot: '10:01', omschrijving: 'Printer hersteld', bewaarOmschrijving: true } });
    assert.equal(r.status, 201, JSON.stringify(r.jsonBody));
    assert.equal(r.jsonBody.afgerondeMinuten, 75); assert.equal(r.jsonBody.tariefCent, 5000); assert.equal(r.jsonBody.bedragCent, 6250);
    const eerste = r.jsonBody;
    stap('registratie 61 min -> 75 min aan EUR 50 = EUR 62,50');

    r = await roep('GET', 'stamdata');
    assert.deepEqual(r.jsonBody.omschrijvingen.map((o) => o.tekst), ['Printer hersteld']);
    stap('omschrijving bewaard in de database');

    r = await roep('POST', 'werktypes', { body: { id: 'onsite-1', naam: 'Werkuren onsite 1', tarief: '55', actief: true } });
    assert.equal(r.status, 200); assert.equal(r.jsonBody.tariefCent, 5500);
    r = await roep('GET', 'registraties', { query: { maand: '2026-12' } });
    assert.equal(r.jsonBody[0].tariefCent, 5000);
    stap('tariefwijziging verandert bestaande registratie niet');

    r = await roep('POST', 'registraties', { body: { klantId: 'orange-immo', werktypeId: 'onsite-1', datum: '2026-12-03', van: '11:00', tot: '11:01', omschrijving: 'Telefoon', nietFactureren: true } });
    assert.equal(r.jsonBody.tariefCent, 5500); assert.equal(r.jsonBody.factureerbaar, false); assert.equal(r.jsonBody.afgerondeMinuten, 15);
    stap('nieuwe registratie krijgt nieuw tarief; niet factureren bewaard');

    r = await roep('POST', 'registraties', { body: { klantId: 'orange-immo', werktypeId: 'onsite-1', datum: '2026-12-03', van: '11:00', tot: '10:00', omschrijving: 'x' } });
    assert.equal(r.status, 400); assert.match(r.jsonBody.fout, /na het beginuur/);
    r = await roep('POST', 'registraties', { body: { klantId: 'bestaat-niet', werktypeId: 'onsite-1', datum: '2026-12-03', van: '10:00', tot: '11:00', omschrijving: 'x' } });
    assert.equal(r.status, 400);
    stap('foute invoer geeft 400 met duidelijke melding');

    r = await roep('POST', 'klanten', { body: { naam: 'Nieuwe klant', btwNummer: 'BE0123456789', adres: 'Straat 1', standaardWerktypeId: 'kantoor-remote' } });
    assert.equal(r.status, 200); assert.ok(r.jsonBody.id);
    r = await roep('POST', 'klanten', { body: { naam: 'Fout', standaardWerktypeId: 'nope' } });
    assert.equal(r.status, 400);
    stap('klant toevoegen met standaardtype; onbestaand type geweigerd');

    const imp = [
      { billitPartyId: '59864901', naam: 'Orange Immo', btwNummer: 'BE0880817012', adres: 'Rijksweg 427, 3630 Maasmechelen' },
      { billitPartyId: '59864895', naam: 'Patro Eisden Maasmechelen', btwNummer: 'BE0873882502', adres: 'Maaslaan 2, 3630 Maasmechelen' },
    ];
    r = await roep('POST', 'klanten/import', { body: { klanten: imp } });
    assert.equal(r.status, 200, JSON.stringify(r.jsonBody));
    assert.deepEqual([r.jsonBody.nieuw.length, r.jsonBody.bijgewerkt.length, r.jsonBody.ongewijzigd.length], [1, 1, 0]);
    let klantenNu = (await roep('GET', 'stamdata')).jsonBody.klanten;
    const oi = klantenNu.find((k) => k.naam === 'Orange Immo');
    assert.equal(oi.id, 'orange-immo'); assert.equal(oi.btwNummer, 'BE0880817012');
    assert.equal(oi.standaardWerktypeId, 'onsite-1'); assert.equal(oi.billitPartyId, '59864901');
    stap('import: bestaande klant aangevuld (standaardtype blijft), nieuwe klant aangemaakt');

    r = await roep('POST', 'klanten/import', { body: { klanten: imp } });
    assert.deepEqual([r.jsonBody.nieuw.length, r.jsonBody.bijgewerkt.length, r.jsonBody.ongewijzigd.length], [0, 0, 2]);
    assert.equal((await roep('GET', 'stamdata')).jsonBody.klanten.length, klantenNu.length);
    stap('import opnieuw: geen dubbels, niets gewijzigd');

    r = await roep('POST', 'klanten', { body: { id: 'orange-immo', naam: 'Orange Immo', btwNummer: 'BE0880817012', adres: 'x', standaardWerktypeId: 'onsite-1' } });
    klantenNu = (await roep('GET', 'stamdata')).jsonBody.klanten;
    assert.equal(klantenNu.find((k) => k.id === 'orange-immo').billitPartyId, '59864901');
    stap('klant wijzigen in Beheer bewaart het Billit-ID');

    r = await roep('POST', 'klanten/import', { body: { klanten: [{ naam: '' }] } });
    assert.equal(r.status, 400);
    stap('import met fout gegeven wordt geweigerd');

    r = await roep('DELETE', `registraties/2026-12/${eerste.id}`);
    assert.equal(r.status, 204);
    r = await roep('GET', 'registraties', { query: { maand: '2026-12' } });
    assert.equal(r.jsonBody.length, 1);
    stap('open registratie verwijderen');

    r = await roep('POST', 'registraties', { body: { klantId: 'orange-immo', werktypeId: 'onsite-1', datum: '2026-12-05', van: '09:00', tot: '10:00', omschrijving: 'Eerst' } });
    const tw = r.jsonBody; assert.equal(tw.tariefCent, 5500);
    await roep('POST', 'werktypes', { body: { id: 'onsite-1', naam: 'Werkuren onsite 1', tarief: '60', actief: true } });
    r = await roep('POST', `registraties/2026-12/${tw.id}`, { body: { klantId: 'orange-immo', werktypeId: 'onsite-1', datum: '2026-12-05', van: '09:00', tot: '10:20', omschrijving: 'Aangepast' } });
    assert.equal(r.status, 200, JSON.stringify(r.jsonBody));
    assert.equal(r.jsonBody.tariefCent, 5500); assert.equal(r.jsonBody.afgerondeMinuten, 90); assert.equal(r.jsonBody.omschrijving, 'Aangepast');
    r = await roep('GET', `registraties/2026-12/${tw.id}`);
    assert.equal(r.jsonBody.omschrijving, 'Aangepast'); assert.equal(r.jsonBody.status, 'open');
    r = await roep('POST', `registraties/2026-12/${tw.id}`, { body: { klantId: 'orange-immo', werktypeId: 'kantoor-remote', datum: '2026-11-30', van: '09:00', tot: '10:00', omschrijving: '', nietFactureren: true } });
    assert.equal(r.status, 200, JSON.stringify(r.jsonBody));
    assert.equal(r.jsonBody.maand, '2026-11'); assert.equal(r.jsonBody.tariefCent, 6500); assert.equal(r.jsonBody.factureerbaar, false);
    assert.equal((await roep('GET', `registraties/2026-12/${tw.id}`)).status, 404);
    r = await roep('POST', `registraties/2026-11/${tw.id}`, { body: { klantId: 'orange-immo', werktypeId: 'onsite-1', datum: '2026-11-30', van: '10:00', tot: '09:00' } });
    assert.equal(r.status, 400);
    assert.equal((await roep('DELETE', `registraties/2026-11/${tw.id}`)).status, 204);
    await roep('POST', 'werktypes', { body: { id: 'onsite-1', naam: 'Werkuren onsite 1', tarief: '55', actief: true } });
    stap('open registratie aanpassen: tarief blijft, ander werktype geeft nieuw tarief, andere maand verhuist');

    // ---------- tickets ----------
    const klantMail = { id: 'orange-immo', naam: 'Orange Immo', btwNummer: 'BE0880817012', adres: 'x', standaardWerktypeId: 'onsite-1' };
    r = await roep('POST', 'klanten', { body: { ...klantMail, mailAdressen: '@Orange-Immo.example; jan@gmail.com' } });
    assert.equal(r.jsonBody.mailAdressen, 'orange-immo.example, jan@gmail.com');
    r = await roep('POST', 'klanten', { body: klantMail });
    assert.equal(r.jsonBody.mailAdressen, 'orange-immo.example, jan@gmail.com');
    await roep('POST', 'klanten/import', { body: { klanten: imp } });
    assert.equal((await roep('GET', 'stamdata')).jsonBody.klanten.find((k) => k.id === 'orange-immo').mailAdressen, 'orange-immo.example, jan@gmail.com');
    r = await roep('POST', 'klanten', { body: { ...klantMail, mailAdressen: 'gmail.com' } });
    assert.equal(r.status, 400);
    r = await roep('POST', 'klanten/import', { body: { klanten: [{ naam: 'Orange Beheer', mailAdressen: 'orange-beheer.example' }] } });
    assert.equal(r.jsonBody.bijgewerkt.length, 1, JSON.stringify(r.jsonBody));
    stap('maildomeinen per klant: bewaard, behouden bij oude pagina en Billit-import, zelf ook te importeren');

    r = await roep('POST', 'tickets', { body: { klantId: 'orange-immo', onderwerp: 'Printer drukt niet', categorie: 'toestel' } });
    assert.equal(r.status, 201, JSON.stringify(r.jsonBody));
    const tel = r.jsonBody;
    assert.deepEqual([tel.kanaal, tel.status, tel.klantNaam], ['telefoon', 'nieuw', 'Orange Immo']);
    for (const fout of [{ onderwerp: '' }, { categorie: 'x' }, { klantId: 'nope' }]) {
      r = await roep('POST', 'tickets', { body: { klantId: 'orange-immo', onderwerp: 'x', categorie: 'overig', ...fout } });
      assert.equal(r.status, 400);
    }
    stap('telefoonticket aanmaken; foute invoer geweigerd');

    const TICKETSLEUTEL = { 'x-ticket-sleutel': 't'.repeat(40) };
    const mail = (extra) => ({ conversatieId: 'conv-1', afzender: 'Info@orange-immo.example', onderwerp: 'Outlook start niet', samenvatting: 'Outlook blijft hangen.', categorie: 'm365', ontvangen: '2026-12-23T09:00:00Z', mailLink: 'https://outlook.office365.com/owa/?ItemID=1', ...extra });
    const stuur = (mails, headers = TICKETSLEUTEL) => roep('POST', 'planning/tickets', { body: { mails }, headers });
    r = await stuur([mail()]);
    assert.equal(r.status, 403); // TICKET_SLEUTEL niet ingesteld
    process.env.TICKET_SLEUTEL = 't'.repeat(40); process.env.PLANNING_SLEUTEL = 'p'.repeat(40);
    for (const h of [{}, EIGENAAR, { 'x-ticket-sleutel': 'p'.repeat(40) }, { 'x-planning-sleutel': 'p'.repeat(40) }]) assert.equal((await stuur([mail()], h)).status, 403);
    for (const [m, pad] of [['GET', 'tickets'], ['POST', 'tickets'], ['POST', 'tickets/' + tel.id], ['GET', 'planning/tickets'], ['GET', 'stamdata'], ['POST', 'planning/maandrun']]) {
      assert.equal((await roep(m, pad, { body: {}, headers: TICKETSLEUTEL })).status, 403, m + ' ' + pad);
    }
    assert.equal((await roep('GET', 'tickets', { headers: principal([]) })).status, 403);
    assert.equal((await roep('GET', 'tickets')).jsonBody.length, 1);
    stap('ticketsleutel: werkt alleen op planning/tickets, andere sleutels en logins daar geweigerd');

    r = await stuur([
      mail({ ontvangen: '2026-12-23T10:00:00Z', samenvatting: 'Nu ook op de laptop.', mailLink: 'https://outlook.office365.com/owa/?ItemID=2' }),
      mail(), mail({ conversatieId: 'conv-2', afzender: 'wie@elders.example', onderwerp: '' }),
      mail({ conversatieId: 'conv-3', mailLink: 'javascript:alert(1)' }), null,
    ]);
    assert.equal(r.status, 207, JSON.stringify(r.jsonBody));
    assert.deepEqual(r.jsonBody.resultaten.map((x) => x.resultaat), ['bijgewerkt', 'nieuw', 'nieuw', 'fout', 'fout']);
    let lijstT = (await roep('GET', 'tickets')).jsonBody;
    assert.equal(lijstT.length, 3);
    let t1 = lijstT.find((t) => t.afzender === 'info@orange-immo.example');
    assert.deepEqual([t1.klantNaam, t1.onderwerp, t1.kanaal, t1.status, t1.ontvangen, t1.samenvatting, t1.nieuwAntwoord],
      ['Orange Immo', 'Outlook start niet', 'mail', 'nieuw', '2026-12-23T09:00:00.000Z', 'Nu ook op de laptop.', true]);
    const t2 = lijstT.find((t) => t.afzender === 'wie@elders.example');
    assert.deepEqual([t2.klantId, t2.klantNaam, t2.onderwerp], ['', 'onbekend', '(geen onderwerp)']);
    stap('mails: een ticket per conversatie, onbekende afzender gemarkeerd, foute mail houdt de rest niet tegen');

    r = await stuur([mail(), mail({ ontvangen: '2026-12-23T10:00:00Z' })]);
    assert.deepEqual(r.jsonBody.resultaten.map((x) => x.resultaat), ['ongewijzigd', 'ongewijzigd']);
    r = await Promise.all([1, 2, 3].map(() => stuur([mail({ conversatieId: 'conv-4' })])));
    assert.deepEqual(r.map((x) => x.jsonBody.resultaten[0].resultaat).sort(), ['nieuw', 'ongewijzigd', 'ongewijzigd']);
    stap('dezelfde mails opnieuw of tegelijk: geen dubbele tickets');

    r = await roep('POST', 'tickets/' + t2.id, { body: { klantId: 'orange-beheer', categorie: 'netwerk' } });
    assert.deepEqual([r.jsonBody.klantNaam, r.jsonBody.categorie, r.jsonBody.status], ['Orange Beheer', 'netwerk', 'nieuw']);
    r = await roep('POST', 'tickets/' + t1.id, { body: { status: 'klaar' } });
    assert.equal(r.jsonBody.nieuwAntwoord, false);
    assert.ok(!(await roep('GET', 'tickets')).jsonBody.some((t) => t.id === t1.id));
    assert.deepEqual((await roep('GET', 'tickets', { query: { status: 'klaar' } })).jsonBody.map((t) => t.id), [t1.id]);
    r = await stuur([mail({ ontvangen: '2026-12-24T08:00:00+01:00', categorie: 'overig' })]);
    t1 = (await roep('GET', 'tickets')).jsonBody.find((t) => t.id === t1.id);
    assert.deepEqual([t1.status, t1.nieuwAntwoord, t1.categorie, t1.laatsteBericht], ['bezig', true, 'm365', '2026-12-24T07:00:00.000Z']);
    assert.equal((await roep('POST', 'tickets/nope', { body: { status: 'klaar' } })).status, 404);
    assert.equal((await roep('POST', 'tickets/' + t2.id, { body: { status: 'weg' } })).status, 400);
    stap('ticket wijzigen; een antwoord op een afgerond ticket heropent het');

    const uur = (body) => roep('POST', 'registraties', { body: { klantId: 'orange-immo', werktypeId: 'onsite-1', datum: '2026-10-05', van: '09:00', tot: '09:20', omschrijving: 'Ticketwerk', nietFactureren: true, ...body } });
    assert.deepEqual((await roep('GET', 'tickets')).jsonBody.find((t) => t.id === tel.id).uren, []); // nooit automatisch
    const u1 = await uur({ ticketId: tel.id }); const u2 = await uur({ ticketId: tel.id, datum: '2026-10-06' }); const los = await uur({});
    assert.deepEqual([u1.status, u1.jsonBody.ticketOnderwerp, u2.status, los.jsonBody.ticketId], [201, 'Printer drukt niet', 201, '']);
    let metUren = (await roep('GET', 'tickets')).jsonBody.find((t) => t.id === tel.id);
    assert.deepEqual(metUren.uren.map((u) => [u.datum, u.minuten]), [['2026-10-05', 30], ['2026-10-06', 30]]);
    assert.equal((await uur({ ticketId: 'nope' })).status, 400);
    assert.match((await uur({ ticketId: t2.id })).jsonBody.fout, /andere klant/);
    await roep('POST', 'tickets/' + tel.id, { body: { status: 'klaar' } });
    assert.ok((await roep('GET', 'tickets', { query: { status: 'keuze' } })).jsonBody.some((t) => t.id === tel.id));
    assert.match((await roep('GET', 'export', { query: { maand: '2026-10' } })).body, /Printer drukt niet\r\n/);
    for (const x of [u1, u2, los]) assert.equal((await roep('DELETE', 'registraties/2026-10/' + x.jsonBody.id)).status, 204);
    metUren = (await roep('GET', 'tickets', { query: { status: 'klaar' } })).jsonBody.find((t) => t.id === tel.id);
    assert.deepEqual(metUren.uren, []);
    stap('uren aan een ticket koppelen: optioneel, meerdere per ticket, alleen van dezelfde klant');
    delete process.env.TICKET_SLEUTEL; delete process.env.PLANNING_SLEUTEL;

    // ---------- fase 2: facturatie ----------
    const nieuw = (body) => roep('POST', 'registraties', { body: { klantId: 'orange-immo', werktypeId: 'onsite-1', datum: '2026-12-04', ...body } });
    await roep('POST', 'werktypes', { body: { id: 'onsite-1', naam: 'Werkuren onsite 1', tarief: '50', actief: true } });
    assert.equal((await nieuw({ van: '09:00', tot: '10:01', omschrijving: 'Printer (toner) vervangen' })).status, 201); // 75 min
    assert.equal((await nieuw({ datum: '2026-12-02', van: '12:00', tot: '14:00', omschrijving: 'Probleem printer' })).status, 201); // 120 min
    assert.equal((await nieuw({ werktypeId: 'kantoor-remote', van: '15:00', tot: '15:20', omschrijving: 'Mailbox; "gedeeld" ingesteld' })).status, 201); // 30 min
    assert.equal((await roep('POST', 'registraties', { body: { klantId: 'orange-beheer', werktypeId: 'onsite-1', datum: '2026-12-04', van: '08:00', tot: '09:00', omschrijving: 'Andere klant' } })).status, 201);

    r = await roep('GET', 'facturatie', { query: { maand: '2026-12' } });
    assert.equal(r.status, 200, JSON.stringify(r.jsonBody));
    assert.equal(r.jsonBody.titel, 'Werkuren december 2026');
    const oiOverz = r.jsonBody.klanten.find((k) => k.klantId === 'orange-immo');
    assert.deepEqual(oiOverz.regels.map((x) => [x.werktypeNaam, x.tariefCent, x.minuten]), [
      ['Werkuren kantoor remote', 6500, 30], ['Werkuren onsite 1', 5000, 195],
    ]);
    assert.equal(oiOverz.totalen.exclCent, 3250 + 16250);
    assert.equal(oiOverz.nietFactureerbaar, 1);
    assert.equal(oiOverz.billitPartyId, '59864901');
    stap('maandoverzicht: regels per werktype, niet-factureerbaar apart geteld');

    r = await roep('POST', 'facturen', { body: { maand: '2026-12', klantId: 'orange-immo' } });
    assert.equal(r.status, 201, JSON.stringify(r.jsonBody));
    const factuur = r.jsonBody;
    assert.equal(factuur.status, 'klaargezet'); assert.equal(factuur.registraties.length, 3);
    assert.ok(factuur.registraties.every((x) => x.status === 'klaargezet' && x.factuurId === factuur.id));
    assert.match(factuur.opdracht, /Orange Immo \(Billit-ID 59864901, btw BE0880817012\)/);
    assert.match(factuur.opdracht, /Werkuren onsite 1: 3,25 uur x € 50,00/);
    assert.match(factuur.opdracht, /Werkuren kantoor remote: 0,5 uur x € 65,00/);
    assert.match(factuur.opdracht, /Niet versturen/);
    stap('factuur klaarzetten: 3 registraties klaargezet, opdracht voor Billit-connector klopt');

    r = await roep('POST', 'facturen', { body: { maand: '2026-12', klantId: 'orange-immo' } });
    assert.equal(r.status, 409); assert.match(r.jsonBody.fout, /al een factuur klaar/);
    r = await roep('GET', 'facturatie', { query: { maand: '2026-12', klantId: 'orange-immo' } });
    assert.equal(r.jsonBody.klanten[0].openFactureerbaar, 0);
    assert.equal(r.jsonBody.klanten[0].registraties.length, 4);
    stap('dubbel factureren: tweede keer klaarzetten geweigerd, uren niet meer open');

    r = await roep('DELETE', `registraties/2026-12/${factuur.registraties[0].id}`);
    assert.equal(r.status, 409);
    const kz = factuur.registraties[0];
    r = await roep('POST', `registraties/2026-12/${kz.id}`, { body: { klantId: kz.klantId, werktypeId: kz.werktypeId, datum: kz.datum, van: kz.van, tot: kz.tot, omschrijving: 'x' } });
    assert.equal(r.status, 409);
    stap('klaargezette registratie kan niet gewist of aangepast worden');

    r = await roep('GET', `facturen/2026-12/${factuur.id}/pdf`);
    assert.equal(r.status, 200); assert.equal(r.headers['content-type'], 'application/pdf');
    assert.equal(r.body.subarray(0, 5).toString(), '%PDF-');
    assert.match(r.headers['content-disposition'], /Bijlage_Orange_Immo_2026-12\.pdf/);
    stap('pdf-bijlage wordt gemaakt');

    r = await roep('POST', `facturen/2026-12/${factuur.id}/annuleer`, { body: {} });
    assert.equal(r.status, 200); assert.equal(r.jsonBody.status, 'geannuleerd');
    assert.ok(r.jsonBody.registraties.every((x) => x.status === 'open'));
    stap('annuleren zet de uren weer open');

    r = await roep('POST', 'facturen', { body: { maand: '2026-12', klantId: 'orange-immo' } });
    assert.equal(r.status, 201);
    const tweede = r.jsonBody;
    r = await roep('POST', `facturen/2026-12/${tweede.id}/gefactureerd`, { body: { billitReferentie: '' } });
    assert.equal(r.status, 400);
    r = await roep('POST', `facturen/2026-12/${tweede.id}/gefactureerd`, { body: { billitReferentie: 'VF-2026-001' } });
    assert.equal(r.status, 200); assert.equal(r.jsonBody.status, 'gefactureerd');
    assert.ok(r.jsonBody.registraties.every((x) => x.status === 'gefactureerd' && x.billitOrderId === 'VF-2026-001'));
    r = await roep('POST', `facturen/2026-12/${tweede.id}/annuleer`, { body: {} });
    assert.equal(r.status, 409);
    r = await roep('POST', 'facturen', { body: { maand: '2026-12', klantId: 'orange-immo' } });
    assert.equal(r.status, 400); assert.match(r.jsonBody.fout, /Geen open factureerbare uren/);
    stap('gefactureerd met Billit-referentie; daarna geen annuleren en geen nieuwe factuur voor dezelfde uren');

    assert.equal((await nieuw({ datum: '2026-12-10', van: '10:00', tot: '10:10', omschrijving: 'Nagekomen' })).status, 201);
    r = await roep('GET', 'facturatie', { query: { maand: '2026-12', klantId: 'orange-immo' } });
    assert.equal(r.jsonBody.klanten[0].openFactureerbaar, 1);
    assert.equal(r.jsonBody.facturen.filter((f) => f.status === 'gefactureerd').length, 1);
    stap('nagekomen uren na facturatie staan apart open');

    r = await roep('GET', 'export', { query: { maand: '2026-12' } });
    assert.equal(r.status, 200); assert.match(r.headers['content-type'], /text\/csv/);
    const lijnen = r.body.replace(/^\ufeff/, '').trim().split('\r\n');
    assert.equal(lijnen.length, 1 + 6);
    assert.ok(lijnen[0].startsWith('Datum;Van;Tot;Klant;Werktype'));
    assert.ok(lijnen.some((l) => l.includes('"Mailbox; ""gedeeld"" ingesteld"')));
    assert.ok(lijnen.some((l) => l.includes(';62,50;ja;gefactureerd;VF-2026-001;')));
    r = await roep('GET', 'export', { query: { maand: 'alles' } });
    assert.equal(r.status, 200);
    r = await roep('GET', 'export', { query: { maand: '2026-13' } });
    assert.equal(r.status, 400);
    stap('csv-export per maand en alles');

    r = await roep('GET', 'facturatie', { query: { maand: '2026-12' }, headers: principal([]) });
    assert.equal(r.status, 403);
    r = await roep('GET', `facturen/2026-12/${tweede.id}/pdf`, { headers: {} });
    assert.equal(r.status, 403);
    stap('facturatie, pdf en export alleen met rol eigenaar');

    await roep('POST', 'registraties', { body: { klantId: 'orange-beheer', werktypeId: 'onsite-1', datum: '2026-11-28', van: '09:00', tot: '11:00', omschrijving: 'November' } });
    r = await roep('GET', 'facturatie', { query: { maand: 'alles' } });
    assert.equal(r.status, 200, JSON.stringify(r.jsonBody));
    const ob = r.jsonBody.klanten.find((k) => k.klantId === 'orange-beheer');
    assert.equal(ob.regels[0].minuten, 60 + 120); // december (60) + november (120)
    assert.equal(r.jsonBody.totaal.klanten, 2);
    assert.equal(r.jsonBody.totaal.exclCent, r.jsonBody.klanten.reduce((t, k) => t + k.totalen.exclCent, 0));
    assert.deepEqual(r.jsonBody.facturen, []); assert.equal(r.jsonBody.runs, undefined);
    r = await roep('GET', 'facturatie', { query: { maand: 'alles', klantId: 'orange-beheer' } });
    assert.deepEqual(r.jsonBody.klanten[0].registraties.map((x) => x.maand), ['2026-11', '2026-12']);
    r = await roep('GET', 'facturatie', { query: { maand: '2026-12' } });
    assert.equal(r.jsonBody.totaal.klanten, 2);
    stap('overzicht alle maanden: openstaand per klant en totaal over maanden heen');

    const urenLijst = 'Datum\tVan\tTot\tUurprijs\tType\tBedrijfsnaam\tBeschrijving\tFactureerbaar\tGefactureerd\n' +
      '2026-10-20\t21:15\t21:30\t65,00\tWerk Onsite 1\tOrange Immo\tUpdaten NAS\tJa\tNee\n' +
      '2026-10-20\t21:15\t21:30\t65,00\tWerk Onsite 1\tOrange Immo\tUpdaten NAS\tJa\tNee\n' +
      '2026-09-01\t17:45\t18:30\t65,00\tWerk Onsite 2\tPatro Eisden Maasmechelen\t\tJa\tNee\n' +
      '2026-09-02\t17:45\t18:30\t65,00\tOnbekend type\tPatro Eisden Maasmechelen\tx\tJa\tNee\n';
    r = await roep('POST', 'registraties/import', { body: { tekst: urenLijst } });
    assert.equal(r.status, 200, JSON.stringify(r.jsonBody));
    assert.equal(r.jsonBody.teImporteren, 3); assert.equal(r.jsonBody.metFout, 1); assert.equal(r.jsonBody.opgeslagen, 0);
    r = await roep('POST', 'registraties/import', { body: { tekst: urenLijst, opslaan: true } });
    assert.equal(r.status, 400); assert.match(r.jsonBody.fout, /fout/);
    r = await roep('POST', 'registraties/import', { body: { tekst: urenLijst, opslaan: true, aanpassingen: [{ rij: 4, omschrijving: 'Netwerk nagekeken' }, { rij: 5, overslaan: true }] } });
    assert.equal(r.status, 200, JSON.stringify(r.jsonBody)); assert.equal(r.jsonBody.opgeslagen, 2);
    const okt = (await roep('GET', 'registraties', { query: { maand: '2026-10' } })).jsonBody;
    assert.equal(okt.length, 1); assert.equal(okt[0].tariefCent, 5000); assert.equal(okt[0].bron, 'import');
    assert.equal((await roep('GET', 'registraties', { query: { maand: '2026-09' } })).jsonBody[0].omschrijving, 'Netwerk nagekeken');
    r = await roep('POST', 'registraties/import', { body: { tekst: urenLijst } });
    assert.equal(r.jsonBody.teImporteren, 1); // alleen de overgeslagen regel met onbekend type
    stap('uren importeren: voorbeeld, fout blokkeert, opslaan per maand, opnieuw importeren maakt geen dubbels');

    // ---------- Billit-API (nep-Billit lokaal) en maandrun ----------
    const billitAanvragen = [];
    let billitModus = 'ok';
    let volgendId = 1000;
    const nep = http.createServer(async (req, res) => {
      let ruw = ''; for await (const c of req) ruw += c;
      billitAanvragen.push({ url: req.url, method: req.method, headers: req.headers, body: ruw ? JSON.parse(ruw) : null });
      if (billitModus === 'ok') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(String(++volgendId)); }
      if (billitModus === 'fout') { res.writeHead(400, { 'content-type': 'application/json' }); return res.end('{"errors":[{"Code":"InvalidVAT","Description":"Btw-nummer ongeldig"}]}'); }
      if (billitModus === 'bestaat') { res.writeHead(409); return res.end('Idempotent token already exists'); }
      res.writeHead(503); res.end('down');
    });
    await new Promise((ok) => nep.listen(10041, '127.0.0.1', ok));
    try {
      r = await roep('POST', 'facturatie/run', { body: { maand: '2026-12' } });
      assert.equal(r.status, 503); assert.match(r.jsonBody.fout, /niet ingesteld/);
      r = await roep('GET', 'facturatie', { query: { maand: '2026-12' } });
      assert.deepEqual(r.jsonBody.billit, { ingesteld: false });
      stap('zonder Billit-sleutel: duidelijke melding, geen run');

      process.env.BILLIT_API_KEY = 'testsleutel'; process.env.BILLIT_PARTY_ID = '424242';
      process.env.BILLIT_API_URL = 'http://127.0.0.1:10041';
      // Open uren klaarzetten en via de API naar Billit
      await roep('POST', 'registraties', { body: { klantId: 'orange-immo', werktypeId: 'kantoor-remote', datum: '2026-12-11', van: '13:00', tot: '14:00', omschrijving: 'Extra' } });
      r = await roep('POST', 'facturen', { body: { maand: '2026-12', klantId: 'orange-immo' } });
      const f3 = r.jsonBody;
      billitModus = 'fout';
      r = await roep('POST', `facturen/2026-12/${f3.id}/billit`, { body: {} });
      assert.equal(r.status, 502); assert.match(r.jsonBody.fout, /Btw-nummer ongeldig/);
      r = await roep('GET', `facturen/2026-12/${f3.id}`);
      assert.equal(r.jsonBody.status, 'klaargezet'); assert.match(r.jsonBody.laatsteFout, /Btw-nummer ongeldig/);
      stap('Billit weigert: factuur blijft klaargezet met de foutmelding');

      billitModus = 'ok';
      r = await roep('POST', `facturen/2026-12/${f3.id}/billit`, { body: {} });
      assert.equal(r.status, 200, JSON.stringify(r.jsonBody));
      assert.equal(r.jsonBody.status, 'inBillit'); assert.equal(r.jsonBody.billitOrderId, '1001'); assert.equal(r.jsonBody.billitOmgeving, 'productie');
      assert.ok(r.jsonBody.registraties.every((x) => x.status === 'gefactureerd' && x.billitOrderId === '1001'));
      const aanvraag = billitAanvragen.at(-1);
      assert.equal(aanvraag.method, 'POST'); assert.equal(aanvraag.url, '/v1/orders');
      assert.equal(aanvraag.headers.apikey, 'testsleutel'); assert.equal(aanvraag.headers.partyid, '424242');
      assert.equal(aanvraag.headers['idempotency-key'], f3.id.replace(/-/g, ''));
      assert.equal(billitAanvragen.at(-2).headers['idempotency-key'], aanvraag.headers['idempotency-key']);
      assert.equal(aanvraag.body.Customer.VATNumber, 'BE0880817012');
      assert.deepEqual(aanvraag.body.OrderLines, [
        { Quantity: 1, UnitPriceExcl: 65, Description: 'Werkuren kantoor remote', VATPercentage: 21 },
        { Quantity: 0.25, UnitPriceExcl: 50, Description: 'Werkuren onsite 1', VATPercentage: 21 },
      ]);
      assert.equal(aanvraag.body.Attachments.length, 1);
      assert.equal(Buffer.from(aanvraag.body.Attachments[0].FileContent, 'base64').subarray(0, 5).toString(), '%PDF-');
      stap('concept in Billit met pdf-bijlage, juiste headers en dezelfde idempotentiesleutel bij herhaling');

      r = await roep('POST', `facturen/2026-12/${f3.id}/billit`, { body: {} });
      assert.equal(r.status, 409);
      assert.equal(billitAanvragen.length, 2);
      stap('tweede keer naar Billit sturen wordt geweigerd zonder aanvraag');

      r = await roep('POST', `facturen/2026-12/${f3.id}/annuleer`, { body: {} });
      assert.equal(r.status, 200); assert.ok(r.jsonBody.registraties.every((x) => x.status === 'open' && !x.billitOrderId));
      stap('annuleren na Billit zet de uren weer open');

      // Manuele run: Orange Immo (open) en Orange Beheer (open) -> 2 concepten
      const voor = billitAanvragen.length;
      r = await roep('POST', 'facturatie/run', { body: { maand: '2026-12' } });
      assert.equal(r.status, 200, JSON.stringify(r.jsonBody));
      assert.equal(r.jsonBody.aantalOk, 2); assert.equal(r.jsonBody.aantalFout, 0);
      assert.equal(billitAanvragen.length, voor + 2);
      r = await roep('POST', 'facturatie/run', { body: { maand: '2026-12' } });
      assert.equal(r.jsonBody.resultaat.length, 0); assert.equal(billitAanvragen.length, voor + 2);
      r = await roep('GET', 'facturatie', { query: { maand: '2026-12' } });
      assert.equal(r.jsonBody.runs.length, 2); assert.equal(r.jsonBody.runs[1].aantalOk, 2);
      stap('manuele run: concept per klant, tweede run doet niets, runs worden bewaard');

      // 409 van Billit -> nakijken
      await roep('POST', 'registraties', { body: { klantId: 'orange-immo', werktypeId: 'onsite-1', datum: '2026-12-12', van: '09:00', tot: '09:30', omschrijving: 'x' } });
      billitModus = 'bestaat';
      r = await roep('POST', 'facturatie/run', { body: { maand: '2026-12' } });
      assert.equal(r.jsonBody.aantalFout, 1); assert.match(r.jsonBody.resultaat[0].fout, /al bestaat/);
      const fNak = (await roep('GET', 'facturatie', { query: { maand: '2026-12' } })).jsonBody.facturen.find((x) => x.status === 'controleren');
      assert.ok(fNak);
      r = await roep('POST', `facturen/2026-12/${fNak.id}/gefactureerd`, { body: { billitReferentie: 'VF-2026-009' } });
      assert.equal(r.jsonBody.status, 'gefactureerd');
      stap('Billit meldt "bestaat al": factuur op nakijken, daarna manueel afgerond');

      // Geplande run: alleen met sleutel, alleen op de laatste dag
      process.env.PLANNING_SLEUTEL = 'p'.repeat(40);
      const sleutel = { 'x-planning-sleutel': 'p'.repeat(40) };
      r = await roep('POST', 'planning/maandrun', { headers: {} });
      assert.equal(r.status, 403);
      r = await roep('POST', 'planning/maandrun', { headers: { 'x-planning-sleutel': 'p'.repeat(39) + 'q' } });
      assert.equal(r.status, 403);
      r = await roep('GET', 'planning/maandrun', { headers: sleutel });
      assert.equal(r.status, 403);
      r = await roep('GET', 'stamdata', { headers: sleutel });
      assert.equal(r.status, 403);
      stap('planningsroute: zonder of met foute sleutel 403; sleutel geeft geen toegang tot de rest');

      billitModus = 'ok';
      await roep('POST', 'registraties', { body: { klantId: 'orange-beheer', werktypeId: 'onsite-1', datum: '2026-12-20', van: '09:00', tot: '09:30', omschrijving: 'y' } });
      const n = billitAanvragen.length;
      r = await behandel({ method: 'POST', pad: 'planning/maandrun', headers: sleutel, query: {}, nu: new Date('2026-12-30T17:00:00Z') });
      assert.equal(r.status, 200); assert.equal(r.jsonBody.overgeslagen, true); assert.equal(billitAanvragen.length, n);
      r = await behandel({ method: 'POST', pad: 'planning/maandrun', headers: sleutel, query: {}, nu: new Date('2026-12-31T18:00:00Z') });
      assert.equal(r.status, 200, JSON.stringify(r.jsonBody));
      assert.equal(r.jsonBody.bron, 'gepland'); assert.equal(r.jsonBody.factuurdatum, '2026-12-31'); assert.equal(r.jsonBody.aantalOk, 1);
      assert.equal(billitAanvragen.at(-1).body.OrderDate, '2026-12-31');
      // 31/12 23:30 UTC is in Brussel al 1 januari: dan geen run
      r = await behandel({ method: 'POST', pad: 'planning/maandrun', headers: sleutel, query: {}, nu: new Date('2026-12-31T23:30:00Z') });
      assert.equal(r.jsonBody.overgeslagen, true);
      stap('geplande run: niets op 30/12, wel op 31/12 (Belgische tijd), factuurdatum = laatste dag');

      // Kwartaal: 31/12 is ook het einde van Q4. De geplande kwartaalrun doet alleen klanten per kwartaal (nog geen).
      let q4 = (await roep('GET', 'facturatie', { query: { maand: '2026-Q4' } })).jsonBody;
      assert.equal(q4.titel, 'Werkuren 4de kwartaal 2026'); assert.equal(q4.kwartaal, true);
      assert.equal(q4.facturen.length, 0); assert.equal(q4.runs.length, 1);
      assert.deepEqual(q4.runs[0].overgeslagen.sort(), ['Orange Beheer', 'Orange Immo']);

      const ob2 = (await roep('GET', 'stamdata')).jsonBody.klanten.find((k) => k.id === 'orange-beheer');
      r = await roep('POST', 'klanten', { body: { ...ob2, facturatie: 'kwartaal' } });
      assert.equal(r.status, 200); assert.equal(r.jsonBody.facturatie, 'kwartaal'); assert.equal(r.jsonBody.billitPartyId, ob2.billitPartyId || '');
      r = await behandel({ method: 'POST', pad: 'planning/maandrun', headers: sleutel, query: {}, nu: new Date('2026-12-31T18:00:00Z') });
      assert.equal(r.status, 200, JSON.stringify(r.jsonBody));
      assert.equal(r.jsonBody.aantalOk, 0); assert.equal(r.jsonBody.kwartaal.aantalOk, 1);
      assert.deepEqual(r.jsonBody.kwartaal.overgeslagen, ['Orange Immo']);
      q4 = (await roep('GET', 'facturatie', { query: { maand: '2026-Q4' } })).jsonBody;
      const fq = q4.facturen.find((x) => x.klantId === 'orange-beheer');
      assert.equal(fq.titel, 'Werkuren 4de kwartaal 2026');
      assert.equal(billitAanvragen.at(-1).body.OrderTitle, 'Werkuren 4de kwartaal 2026');
      r = await roep('GET', `facturen/2026-Q4/${fq.id}`);
      assert.deepEqual(r.jsonBody.registraties.map((x) => [x.maand, x.status]), [['2026-11', 'gefactureerd']]);
      r = await roep('POST', `facturen/2026-Q4/${fq.id}/annuleer`, { body: {} });
      assert.equal(r.status, 200);
      assert.equal((await roep('GET', 'registraties', { query: { maand: '2026-11' } })).jsonBody[0].status, 'open');
      stap('geplande run op 31/12: kwartaalrun voor klanten per kwartaal, factuur met uren uit andere maanden');

      await roep('POST', 'registraties', { body: { klantId: 'orange-beheer', werktypeId: 'onsite-1', datum: '2027-01-10', van: '09:00', tot: '10:00', omschrijving: 'Januari' } });
      await roep('POST', 'registraties', { body: { klantId: 'orange-immo', werktypeId: 'onsite-1', datum: '2027-01-11', van: '09:00', tot: '10:00', omschrijving: 'Januari' } });
      r = await roep('POST', 'facturatie/run', { body: { maand: '2027-01' } });
      assert.equal(r.status, 200, JSON.stringify(r.jsonBody));
      assert.deepEqual(r.jsonBody.resultaat.map((x) => x.klantNaam), ['Orange Immo']);
      assert.deepEqual(r.jsonBody.overgeslagen, ['Orange Beheer']);
      r = await roep('GET', 'facturatie', { query: { maand: '2027-01' } });
      assert.equal(r.jsonBody.klanten.find((k) => k.klantId === 'orange-beheer').facturatie, 'kwartaal');
      assert.deepEqual(r.jsonBody.runs[0].overgeslagen, ['Orange Beheer']);
      stap('maandrun slaat klanten over die per kwartaal gefactureerd worden');

      r = await roep('POST', 'facturen', { body: { maand: '2026-Q4', klantId: 'orange-beheer' } });
      assert.equal(r.status, 201, JSON.stringify(r.jsonBody));
      assert.equal(r.jsonBody.registraties.length, 1); assert.equal(r.jsonBody.registraties[0].status, 'klaargezet');
      r = await roep('GET', `facturen/2026-Q4/${r.jsonBody.id}/pdf`);
      assert.equal(r.status, 200); assert.match(r.headers['content-disposition'], /Bijlage_Orange_Beheer_2026-Q4\.pdf/);
      r = await roep('POST', 'facturen', { body: { maand: '2027-Q1', klantId: 'orange-immo' } });
      assert.equal(r.status, 400); assert.match(r.jsonBody.fout, /1ste kwartaal 2027/);
      r = await roep('GET', 'facturatie', { query: { maand: '2026-Q5' } });
      assert.equal(r.status, 400);
      r = await roep('GET', 'export', { query: { maand: '2027-Q1' } });
      assert.equal(r.status, 200); assert.equal(r.body.toString('utf8').trim().split('\n').length, 3);
      stap('kwartaal manueel klaarzetten, pdf en export per kwartaal; ongeldig kwartaal geweigerd');
    } finally {
      nep.close();
      for (const k of ['BILLIT_API_KEY', 'BILLIT_PARTY_ID', 'BILLIT_API_URL', 'PLANNING_SLEUTEL']) delete process.env[k];
    }

    console.log(`\n${stappen} integratiestappen geslaagd`);
  } finally {
    stop();
  }
})().catch((e) => { console.error('MISLUKT:', e); process.exit(1); });
