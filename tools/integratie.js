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

    console.log(`\n${stappen} integratiestappen geslaagd`);
  } finally {
    stop();
  }
})().catch((e) => { console.error('MISLUKT:', e); process.exit(1); });
