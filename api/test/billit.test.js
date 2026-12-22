const test = require('node:test');
const assert = require('node:assert/strict');
const { bouwOrder, splitsAdres, config, isSandbox } = require('../lib/billit');

test('adres splitsen in Billit-velden', () => {
  assert.deepEqual(splitsAdres('Rijksweg 427, 3630 Maasmechelen', 'Orange Immo', 'BE'), {
    AddressType: 'InvoiceAddress', Name: 'Orange Immo', Street: 'Rijksweg', StreetNumber: '427', Zipcode: '3630', City: 'Maasmechelen', CountryCode: 'BE',
  });
  assert.equal(splitsAdres('Grote Baan 12B, 3500 Hasselt').StreetNumber, '12B');
  assert.equal(splitsAdres('Grote Baan 12B, 3500 Hasselt').Street, 'Grote Baan');
  assert.equal(splitsAdres('ergens'), null);
  assert.equal(splitsAdres(''), null);
});

test('order: verkoopfactuur met regels per werktype, 21% btw en pdf als extra bijlage', () => {
  const o = bouwOrder({
    factuur: { titel: 'Werkuren december 2026', regels: [
      { werktypeNaam: 'Werkuren kantoor remote', tariefCent: 6500, uren: 0.5 },
      { werktypeNaam: 'Werkuren onsite 1', tariefCent: 5000, uren: 3.25 },
    ] },
    klant: { naam: 'Orange Immo', btwNummer: 'BE 0880.817.012', adres: 'Rijksweg 427, 3630 Maasmechelen' },
    pdf: Buffer.from('%PDF-test'), pdfNaam: 'Bijlage.pdf', factuurdatum: '2026-12-31', termijn: 30,
  });
  assert.equal(o.OrderType, 'Invoice'); assert.equal(o.OrderDirection, 'Income');
  assert.equal(o.OrderDate, '2026-12-31'); assert.equal(o.ExpiryDate, '2027-01-30');
  assert.equal(o.Customer.VATNumber, 'BE0880817012'); assert.equal(o.Customer.PartyType, 'Customer');
  assert.equal(o.Customer.Addresses[0].City, 'Maasmechelen');
  assert.deepEqual(o.OrderLines, [
    { Quantity: 0.5, UnitPriceExcl: 65, Description: 'Werkuren kantoor remote', VATPercentage: 21 },
    { Quantity: 3.25, UnitPriceExcl: 50, Description: 'Werkuren onsite 1', VATPercentage: 21 },
  ]);
  assert.deepEqual(o.Attachments, [{ FileName: 'Bijlage.pdf', FileContent: Buffer.from('%PDF-test').toString('base64') }]);
  assert.equal(o.OrderPDF, undefined, 'eigen pdf vervangt de Billit-factuur niet');
  assert.equal(o.OrderNumber, undefined, 'Billit kiest het factuurnummer');
});

test('zonder sleutel geen Billit; standaard de sandbox', () => {
  const oud = { ...process.env };
  delete process.env.BILLIT_API_KEY; delete process.env.BILLIT_PARTY_ID; delete process.env.BILLIT_API_URL;
  assert.throws(() => config(), /niet ingesteld/);
  process.env.BILLIT_API_KEY = 'k'; process.env.BILLIT_PARTY_ID = '1';
  assert.equal(config().basis, 'https://api.sandbox.billit.be');
  assert.ok(isSandbox());
  process.env.BILLIT_API_URL = 'https://api.billit.be/';
  assert.equal(config().basis, 'https://api.billit.be');
  assert.ok(!isSandbox());
  process.env = oud;
});
