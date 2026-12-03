const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('browserkopie van rekenregels is identiek aan api/lib', () => {
  const a = fs.readFileSync(path.join(__dirname, '../lib/rekenregels.js'), 'utf8');
  const b = fs.readFileSync(path.join(__dirname, '../../src/js/rekenregels.js'), 'utf8');
  assert.equal(b, a, 'Kopieer api/lib/rekenregels.js naar src/js/rekenregels.js');
});
