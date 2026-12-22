// Koppeling met de Billit-API (bouwplan deel 7, optie B).
// Maakt een verkoopfactuur aan met de pdf-bijlage als extra bijlage. Billit verstuurt ze NIET:
// versturen gebeurt pas na nakijken in Billit (let op de Billit-instelling "automatisch versturen").
//
// Application settings (nooit in Git):
//   BILLIT_API_KEY       sleutel uit Billit
//   BILLIT_PARTY_ID      PartyID van G-Comp in Billit (sandbox en productie verschillen)
//   BILLIT_API_URL       standaard de sandbox; https://api.billit.be alleen bewust instellen
//   BILLIT_BETAALTERMIJN_DAGEN  standaard 30

const SANDBOX = 'https://api.sandbox.billit.be';

class BillitFout extends Error {
  // soort: 'config' (niet ingesteld), 'geweigerd' (Billit wees af, niets aangemaakt),
  //        'bestaat' (idempotentiesleutel al gebruikt: factuur bestaat waarschijnlijk al),
  //        'onzeker' (time-out, netwerk, 5xx: onbekend of ze bestaat; opnieuw proberen is veilig)
  constructor(soort, bericht) { super(bericht); this.soort = soort; }
}

function config() {
  const sleutel = process.env.BILLIT_API_KEY;
  const partyId = process.env.BILLIT_PARTY_ID;
  if (!sleutel || !partyId) {
    throw new BillitFout('config', 'Billit is nog niet ingesteld: application settings BILLIT_API_KEY en BILLIT_PARTY_ID ontbreken.');
  }
  const basis = (process.env.BILLIT_API_URL || SANDBOX).replace(/\/+$/, '');
  const termijn = Number(process.env.BILLIT_BETAALTERMIJN_DAGEN || 30);
  return { sleutel, partyId, basis, termijn: Number.isInteger(termijn) && termijn >= 0 ? termijn : 30 };
}

const isSandbox = () => !process.env.BILLIT_API_URL || process.env.BILLIT_API_URL.includes('sandbox');

// "Rijksweg 427, 3630 Maasmechelen" -> adresvelden; lukt het niet, dan geen adres (Billit zoekt de klant ook op btw-nummer).
function splitsAdres(adres, naam, landcode) {
  const m = /^\s*(.+?)\s+(\d+\S*)\s*,\s*(?:([A-Z]{2})-?)?(\d{4,5})\s+(.+?)\s*$/.exec(String(adres || ''));
  if (!m) return null;
  return {
    AddressType: 'InvoiceAddress', Name: naam, Street: m[1], StreetNumber: m[2],
    Zipcode: m[4], City: m[5], CountryCode: m[3] || landcode || 'BE',
  };
}

const plusDagen = (iso, dagen) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dagen);
  return d.toISOString().slice(0, 10);
};

function bouwOrder({ factuur, klant, pdf, pdfNaam, factuurdatum, termijn }) {
  const btw = String(klant.btwNummer || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const land = /^[A-Z]{2}/.test(btw) ? btw.slice(0, 2) : 'BE';
  const adres = splitsAdres(klant.adres, klant.naam, land);
  const customer = { Name: klant.naam, PartyType: 'Customer' };
  if (btw) customer.VATNumber = btw;
  if (adres) customer.Addresses = [adres];
  return {
    OrderType: 'Invoice',
    OrderDirection: 'Income',
    OrderDate: factuurdatum,
    ExpiryDate: plusDagen(factuurdatum, termijn),
    OrderTitle: factuur.titel,
    Currency: 'EUR',
    Customer: customer,
    OrderLines: factuur.regels.map((r) => ({
      Quantity: Math.round(r.uren * 100) / 100,
      UnitPriceExcl: r.tariefCent / 100,
      Description: r.werktypeNaam,
      VATPercentage: 21,
    })),
    Attachments: [{ FileName: pdfNaam, FileContent: pdf.toString('base64') }],
  };
}

// Geeft het Billit OrderID terug (getal). Gooit BillitFout.
async function maakFactuur({ factuur, klant, pdf, pdfNaam, factuurdatum }) {
  const c = config();
  const order = bouwOrder({ factuur, klant, pdf, pdfNaam, factuurdatum, termijn: c.termijn });
  let res;
  try {
    res = await fetch(c.basis + '/v1/orders', {
      method: 'POST',
      headers: {
        apikey: c.sleutel,
        partyID: c.partyId,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        // Zelfde factuur = zelfde sleutel: een herhaalde aanvraag maakt geen tweede factuur.
        'Idempotency-Key': String(factuur.id).replace(/[^A-Za-z0-9]/g, ''),
      },
      body: JSON.stringify(order),
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    throw new BillitFout('onzeker', 'Geen antwoord van Billit (' + (e.name === 'TimeoutError' ? 'time-out' : e.message) + '). Opnieuw proberen is veilig.');
  }
  const tekst = await res.text();
  if (res.ok) {
    const id = Number(String(tekst).trim().replace(/^"|"$/g, ''));
    if (!Number.isInteger(id) || id <= 0) throw new BillitFout('onzeker', 'Billit gaf een onverwacht antwoord: ' + tekst.slice(0, 200));
    return id;
  }
  if (res.status === 409) {
    throw new BillitFout('bestaat', 'Billit meldt dat deze factuur al bestaat of nog verwerkt wordt. Kijk in Billit en vul het nummer zelf in.');
  }
  let detail = tekst.slice(0, 300);
  try {
    const j = JSON.parse(tekst);
    if (Array.isArray(j.errors)) detail = j.errors.map((e) => [e.Code, e.Description].filter(Boolean).join(': ')).join('; ');
  } catch { /* geen JSON */ }
  if (res.status === 401 || res.status === 403) throw new BillitFout('geweigerd', 'Billit weigert de sleutel of PartyID (' + res.status + '). ' + detail);
  if (res.status >= 500) throw new BillitFout('onzeker', 'Billit-fout ' + res.status + '. Opnieuw proberen is veilig. ' + detail);
  throw new BillitFout('geweigerd', 'Billit weigerde de factuur (' + res.status + '): ' + detail);
}

module.exports = { maakFactuur, bouwOrder, splitsAdres, config, BillitFout, isSandbox, SANDBOX };
