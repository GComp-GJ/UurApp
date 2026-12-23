const test = require('node:test');
const assert = require('node:assert/strict');
const r = require('../lib/rekenregels');

test('afronden naar boven op veelvoud van 15 minuten', () => {
  assert.equal(r.rondAf(1), 15);
  assert.equal(r.rondAf(15), 15);
  assert.equal(r.rondAf(16), 30);
  assert.equal(r.rondAf(61), 75);
  assert.equal(r.rondAf(60), 60);
  assert.equal(r.rondAf(480), 480);
});

test('afronden weigert 0, negatief en geen geheel getal', () => {
  assert.throws(() => r.rondAf(0), /groter dan 0/);
  assert.throws(() => r.rondAf(-5), /groter dan 0/);
  assert.throws(() => r.rondAf(1.5), /geheel/);
});

test('gewerkte minuten uit van/tot', () => {
  assert.equal(r.minutenTussen('09:00', '10:01'), 61);
  assert.equal(r.minutenTussen('08:45', '09:00'), 15);
  assert.throws(() => r.minutenTussen('10:00', '10:00'), /na het beginuur/);
  assert.throws(() => r.minutenTussen('10:00', '09:00'), /na het beginuur/);
  assert.throws(() => r.minutenTussen('9u', '10:00'), /UU:MM/);
  assert.throws(() => r.minutenTussen('24:00', '24:30'), /UU:MM/);
});

test('tarief komt van het gekozen werktype (in cent)', () => {
  assert.equal(r.tariefVan({ naam: 'Werkuren onsite 1', tariefCent: 5000, actief: true }), 5000);
  assert.equal(r.tariefVan({ naam: 'Werkuren onsite 2', tariefCent: 6500, actief: true }), 6500);
  assert.throws(() => r.tariefVan({ naam: 'Oud', tariefCent: 6500, actief: false }), /niet actief/);
  assert.throws(() => r.tariefVan({ naam: 'Fout', tariefCent: -1, actief: true }), /tarief/);
});

test('bedrag = afgeronde minuten / 60 x tarief', () => {
  assert.equal(r.bedragCent(15, 5000), 1250);  // 15 min onsite 1 = EUR 12,50
  assert.equal(r.bedragCent(75, 6500), 8125);  // 1u15 aan 65 = EUR 81,25
  assert.equal(r.bedragCent(120, 5000), 10000);
});

test('standaardtype van de klant staat vooraf ingevuld', () => {
  assert.equal(r.voorgesteldWerktype({ standaardWerktypeId: 'onsite-1' }), 'onsite-1');
  assert.equal(r.voorgesteldWerktype({ standaardWerktypeId: '' }), '');
  assert.equal(r.voorgesteldWerktype({}), '');
});

test('registratie zet het tarief vast: latere prijswijziging verandert niets', () => {
  const werktype = { id: 'onsite-1', naam: 'Werkuren onsite 1', tariefCent: 5000, actief: true };
  const klant = { id: 'k1', naam: 'Orange Immo', actief: true };
  const reg = r.maakRegistratie({
    klant, werktype,
    invoer: { datum: '2026-12-03', van: '09:00', tot: '10:01', omschrijving: 'Server nagekeken', nietFactureren: false },
  });
  assert.equal(reg.gewerkteMinuten, 61);
  assert.equal(reg.afgerondeMinuten, 75);
  assert.equal(reg.tariefCent, 5000);
  assert.equal(reg.factureerbaar, true);
  assert.equal(reg.status, 'open');
  werktype.tariefCent = 9900; // prijswijziging achteraf
  assert.equal(reg.tariefCent, 5000);
});

test('registratie: niet factureren, validatie', () => {
  const werktype = { id: 'remote', naam: 'Werkuren kantoor remote', tariefCent: 6500, actief: true };
  const klant = { id: 'k1', naam: 'X', actief: true };
  const ok = { datum: '2026-12-03', van: '09:00', tot: '09:10', omschrijving: 'Mail', nietFactureren: true };
  assert.equal(r.maakRegistratie({ klant, werktype, invoer: ok }).factureerbaar, false);
  assert.equal(r.maakRegistratie({ klant, werktype, invoer: { ...ok, omschrijving: '  ' } }).omschrijving, ''); // niet verplicht
  assert.throws(() => r.maakRegistratie({ klant, werktype, invoer: { ...ok, datum: '2026-02-30' } }), /datum/i);
  assert.throws(() => r.maakRegistratie({ klant: { ...klant, actief: false }, werktype, invoer: ok }), /klant/i);
});

test('factuurregels: per werktype en tarief, niet-factureerbaar telt niet mee', () => {
  const reg = (werktypeNaam, tariefCent, afgerondeMinuten, factureerbaar = true) => ({ werktypeNaam, tariefCent, afgerondeMinuten, factureerbaar });
  const regels = r.factuurRegels([
    reg('Werkuren onsite 1', 5000, 75),
    reg('Werkuren onsite 1', 5000, 15),
    reg('Werkuren onsite 1', 5500, 30),         // tarief intussen gewijzigd: eigen regel
    reg('Werkuren kantoor remote', 6500, 45),
    reg('Werkuren kantoor remote', 6500, 60, false), // niet factureren
  ]);
  assert.deepEqual(regels.map((x) => [x.werktypeNaam, x.tariefCent, x.minuten, x.uren, x.bedragCent, x.aantal]), [
    ['Werkuren kantoor remote', 6500, 45, 0.75, 4875, 1],
    ['Werkuren onsite 1', 5000, 90, 1.5, 7500, 2],
    ['Werkuren onsite 1', 5500, 30, 0.5, 2750, 1],
  ]);
});

test('factuurtotalen met 21% btw', () => {
  const t = r.factuurTotalen([{ bedragCent: 10000 }, { bedragCent: 4875 }]);
  assert.deepEqual(t, { exclCent: 14875, btwCent: 3124, inclCent: 17999 });
  assert.deepEqual(r.factuurTotalen([]), { exclCent: 0, btwCent: 0, inclCent: 0 });
});
