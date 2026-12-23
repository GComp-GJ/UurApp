const test = require('node:test');
const assert = require('node:assert/strict');
const { verwerk, zoekKlant, zoekWerktype } = require('../lib/urenimport');

const LIJST = "Datum\tVan\tTot\tDuur (in minuten)\tDuration (in hours)\tGebruiker\tUurprijs\tPrijs\tType\tBedrijfsnaam\tNaam contact\tFase\tProject\tProject nr\tBeschrijving\tFactureerbaar\tGefactureerd\n2026-04-03\t15:45\t16:30\t45\t0,75\tGwen Janssen\t65,00\t48,75\t\tE-Primus\t\t\t\t\t\tJa\tNee\n2026-09-01\t17:45\t18:30\t45\t0,75\tGwen Janssen\t65,00\t48,75\tWerk Onsite 2\tBocken\t\t\t\t\t\tJa\tNee\n2026-10-08\t17:45\t18:00\t15\t0,25\tGwen Janssen\t65,00\t16,25\tWerk Onsite 2\tElweco\t\t\t\t\tProbleem printer\tJa\tNee\n2026-10-20\t21:15\t21:30\t15\t0,25\tGwen Janssen\t65,00\t16,25\tWerk Onsite 1\tOrange Immo\t\t\t\t\tUpdaten NAS & programma’s \tJa\tNee\n2026-10-20\t21:15\t21:30\t15\t0,25\tGwen Janssen\t65,00\t16,25\tWerk Onsite 1\tOrange Immo\t\t\t\t\tUpdaten NAS & programma’s \tJa\tNee\n2026-11-30\t20:30\t21:00\t30\t0,5\tGwen Janssen\t65,00\t32,50\tWerk kantoor remote\tOrange Beheer\t\t\t\t\tUpdate NAS\tJa\tNee\n2026-12-02\t16:45\t18:00\t75\t1,25\tGwen Janssen\t65,00\t81,25\tWerk Onsite 2\tConcept Building & Services\t\t\t\t\tBespreking Sharepoint mappenstructuur + diverse \tJa\tJa\n2026-12-03\t9u00\t10u00\t60\t1\tGwen Janssen\t65,00\t65,00\tWerk Onsite 2\tBocken Mazout\t\t\t\t\tTest\tNee\tNee";
const klanten = ['E-Primus', 'Bocken', 'Bocken Mazout', 'Elweco', 'Orange Immo', 'Orange Beheer', 'Concept Building & Services']
  .map((naam, i) => ({ id: 'k' + i, naam, actief: true, standaardWerktypeId: naam.startsWith('Orange') ? 'onsite-1' : '' }));
const werktypes = [
  { id: 'onsite-1', naam: 'Werkuren onsite 1', tariefCent: 5000, actief: true },
  { id: 'onsite-2', naam: 'Werkuren onsite 2', tariefCent: 6500, actief: true },
  { id: 'kantoor-remote', naam: 'Werkuren kantoor remote', tariefCent: 6500, actief: true },
  { id: 'kantoor-diverse', naam: 'Werkuren kantoor diverse', tariefCent: 6500, actief: true },
];
const basis = { tekst: LIJST, klanten, werktypes, bestaande: [] };

test('Teamleader-export: klanten en types herkend, tarief van het werktype', () => {
  const r = verwerk(basis);
  assert.equal(r.length, 8);
  const [eprimus, bocken, elweco, oi1, oi2, ob, cbs, mazout] = r;
  assert.equal(bocken.klantNaam, 'Bocken'); assert.equal(bocken.werktypeId, 'onsite-2');
  assert.deepEqual(bocken.fouten, []); assert.equal(bocken.registratie.omschrijving, '');
  assert.equal(mazout.klantNaam, 'Bocken Mazout');
  assert.equal(elweco.registratie.tariefCent, 6500); assert.equal(elweco.registratie.afgerondeMinuten, 15);
  assert.equal(oi1.werktypeId, 'onsite-1'); assert.equal(oi1.registratie.tariefCent, 5000);
  assert.match(oi1.opmerkingen.join(), /verschilt van het werktype/);
  assert.equal(oi1.omschrijving, 'Updaten NAS & programma’s');
  assert.equal(ob.werktypeId, 'kantoor-remote');
  assert.equal(cbs.klantNaam, 'Concept Building & Services');
  assert.equal(cbs.registratie.status, 'gefactureerd');
  assert.equal(mazout.van, '09:00'); assert.equal(mazout.registratie.factureerbaar, false);
  // E-Primus: geen type, geen standaardtype; geen omschrijving is geen fout
  assert.equal(eprimus.werktypeId, '');
  assert.ok(eprimus.fouten.some((f) => /kies een werktype/.test(f)));
  assert.ok(!eprimus.fouten.some((f) => /Omschrijving/.test(f)));
});

test('dubbele regel in de lijst wordt standaard overgeslagen', () => {
  const r = verwerk(basis);
  assert.equal(r[3].overslaan, false);
  assert.equal(r[4].overslaan, true); assert.match(r[4].opmerkingen.join(), /Zelfde als regel 5/);
});

test('keuzes van de gebruiker worden toegepast; uurprijs uit de lijst als optie', () => {
  const r = verwerk({ ...basis, tariefUitLijst: true, aanpassingen: [
    { rij: 2, werktypeId: 'kantoor-diverse', omschrijving: 'Diverse' },
    { rij: 3, omschrijving: 'Onderhoud' },
    { rij: 6, overslaan: false },
  ] });
  assert.deepEqual(r[0].fouten, []); assert.equal(r[0].registratie.werktypeNaam, 'Werkuren kantoor diverse');
  assert.deepEqual(r[1].fouten, []);
  assert.equal(r[3].registratie.tariefCent, 6500, 'uurprijs uit de lijst');
  assert.equal(r[4].overslaan, false);
});

test('bestaande registratie in de app wordt standaard overgeslagen', () => {
  const r = verwerk({ ...basis, bestaande: [{ datum: '2026-10-08', van: '17:45', tot: '18:00', klantId: 'k3' }] });
  assert.equal(r[2].overslaan, true); assert.match(r[2].opmerkingen.join(), /al in de app/);
});

test('onbekende klant en type geven een fout; zoeken negeert rechtsvorm', () => {
  const r = verwerk({ ...basis, tekst: 'Datum\tVan\tTot\tType\tBedrijfsnaam\tBeschrijving\n2026-12-01\t10:00\t11:00\tOnbekend\tNiemand\tx' });
  assert.ok(r[0].fouten.some((f) => /Niemand/.test(f)));
  assert.ok(r[0].fouten.some((f) => /Onbekend/.test(f)));
  assert.equal(zoekKlant('Elweco BV', klanten).naam, 'Elweco');
  assert.equal(zoekKlant('Bocken', klanten).naam, 'Bocken');
  assert.equal(zoekWerktype('Werk Onsite 2', werktypes).id, 'onsite-2');
  assert.throws(() => verwerk({ ...basis, tekst: 'a\tb\n1\t2' }), /Kolom "datum"/);
});
