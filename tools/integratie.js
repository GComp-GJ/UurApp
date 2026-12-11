// Integratietest: API-handlers tegen Azurite. Gebruik: npm run test:integratie
const assert = require('node:assert/strict');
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
    stap('klaargezette registratie kan niet gewist worden');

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

    console.log(`\n${stappen} integratiestappen geslaagd`);
  } finally {
    stop();
  }
})().catch((e) => { console.error('MISLUKT:', e); process.exit(1); });
