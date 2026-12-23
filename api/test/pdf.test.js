const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { maakBijlage, breek, pdfTekst } = require('../lib/pdf');

const reg = (i, omschrijving) => ({
  datum: '2026-12-' + String((i % 28) + 1).padStart(2, '0'), van: '09:00', tot: '10:01',
  afgerondeMinuten: 75, werktypeNaam: 'Werkuren onsite 1', omschrijving,
});

function inhoud(buf) {
  const s = buf.toString('latin1');
  const stromen = [];
  const re = /stream\n([\s\S]*?)\nendstream/g;
  let m;
  while ((m = re.exec(s))) stromen.push(zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'));
  return { s, tekst: stromen.join('\n') };
}

test('pdf is geldig opgebouwd met kolommen en zonder totalen', () => {
  const pdf = maakBijlage({ titel: 'Werkuren 4de kwartaal 2026', klantNaam: 'Orange Immo', afzender: 'G-Comp BV', registraties: [reg(1, 'Probleem printer')] });
  const { s, tekst } = inhoud(pdf);
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(s.trimEnd().endsWith('%%EOF'));
  // xref-offsets wijzen naar de objecten
  const start = Number(/startxref\n(\d+)/.exec(s)[1]);
  assert.ok(s.slice(start).startsWith('xref'));
  const offsets = [...s.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => assert.ok(s.slice(o).startsWith(`${i + 1} 0 obj`), 'object ' + (i + 1)));
  for (const kop of ['(Bijlage bij factuur: Werkuren 4de kwartaal 2026)', '(Klant: Orange Immo)', '(Datum)', '(Van)', '(Tot)', '(Duur)', '(Omschrijving)', '(02/12/2026)', '(1u15)', '(Probleem printer)']) {
    assert.ok(tekst.includes(kop), kop);
  }
  assert.ok(!/totaal/i.test(tekst), 'geen totalen in de bijlage');
  assert.ok(!/BE0|btw/i.test(tekst), 'geen btw-nummer van de klant');
  assert.ok(!/Type werk|onsite|afgerond|kwartier\./i.test(tekst), 'geen type werk en geen vermelding over afronden');
});

test('lange lijsten lopen over meerdere pagina’s met paginanummer', () => {
  const regs = Array.from({ length: 120 }, (_, i) => reg(i, 'Taak ' + i));
  const { s, tekst } = inhoud(maakBijlage({ titel: 'T', klantNaam: 'K', registraties: regs }));
  const n = Number(/\/Count (\d+)/.exec(s)[1]);
  assert.ok(n >= 3);
  assert.ok(tekst.includes(`(Pagina ${n} van ${n})`));
  for (let i = 0; i < 120; i++) assert.ok(tekst.includes(`(Taak ${i})`), 'Taak ' + i);
});

test('afbreken van lange tekst en escapes', () => {
  const regels = breek('Een heel lange omschrijving die zeker niet op een enkele regel van de tabel past', 9, 100);
  assert.ok(regels.length > 1);
  assert.equal(regels.join(' '), 'Een heel lange omschrijving die zeker niet op een enkele regel van de tabel past');
  assert.ok(breek('x'.repeat(200), 9, 50).length > 1);
  assert.equal(pdfTekst('a(b)c\\'), '(a\\(b\\)c\\\\)');
  assert.equal(pdfTekst('é€'), '(\xe9\x80)');
  assert.equal(pdfTekst('😀'), '(?)');
});
