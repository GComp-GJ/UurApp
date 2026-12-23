// Gedeelde hulpjes voor de handlers.
const { tabel } = require('./opslag');

class Fout extends Error {
  constructor(status, bericht) { super(bericht); this.status = status; }
}

const strip = ({ partitionKey, rowKey, etag, timestamp, 'odata.metadata': _m, ...rest }) => ({ id: rowKey, ...rest });

async function haal(soort, pk, id) {
  try {
    return strip(await tabel(soort).getEntity(pk, id));
  } catch (e) {
    if (e.statusCode === 404) return null;
    throw e;
  }
}

const tekst = (v, veld, max = 300) => {
  const s = String(v ?? '').trim();
  if (s.length > max) throw new Fout(400, veld + ' is te lang (max ' + max + ').');
  return s;
};

module.exports = { Fout, strip, haal, tekst };
