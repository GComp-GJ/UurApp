const test = require('node:test');
const assert = require('node:assert/strict');
const { leesMailAdressen, zoekKlant } = require('../lib/klantmatch');

const klanten = [
  { id: 'a', actief: true, mailAdressen: 'alfa.be, jan@gmail.com' },
  { id: 'b', actief: true, mailAdressen: 'groep.be' },
  { id: 'c', actief: true, mailAdressen: 'groep.be, chef@alfa.be' },
  { id: 'd', actief: false, mailAdressen: 'oud.be' },
  { id: 'e', actief: true },
];
const wie = (adres) => (zoekKlant(adres, klanten) || {}).id;

test('maildomeinen worden genormaliseerd en ontdubbeld', () => {
  assert.deepEqual(leesMailAdressen(' Alfa.BE; @alfa.be\nJan@Gmail.com '), ['alfa.be', 'jan@gmail.com']);
  assert.deepEqual(leesMailAdressen(''), []);
});
test('foute waarden en algemene maildiensten worden geweigerd', () => {
  assert.throws(() => leesMailAdressen('geen domein'), /geen geldig domein/);
  assert.throws(() => leesMailAdressen('gmail.com'), /volledige adres/);
  assert.throws(() => leesMailAdressen('a@b@alfa.be'), /geen geldig/);
});
test('klant herkennen op domein en op volledig adres', () => {
  assert.equal(wie('Info@Alfa.be'), 'a');
  assert.equal(wie('jan@gmail.com'), 'a');
  assert.equal(wie('chef@alfa.be'), 'c'); // volledig adres gaat voor op het domein
});
test('onbekend, dubbelzinnig, inactief of lijkend domein geeft geen klant', () => {
  for (const a of ['piet@gmail.com', 'x@groep.be', 'x@oud.be', 'x@nietalfa.be', 'x@alfa.be.evil.com', '', 'alfa.be']) assert.equal(wie(a), undefined, a);
});
