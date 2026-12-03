// Framework-onafhankelijke handlers: (verzoek) => { status, jsonBody }.
const crypto = require('node:crypto');
const { tabel, lijst, zorgVoorTabellen } = require('./opslag');
const { heeftRol } = require('./auth');
const regels = require('./rekenregels');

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

// ---------- stamdata ----------
async function stamdata() {
  const [klanten, werktypes, omschrijvingen] = await Promise.all([
    lijst('klanten'), lijst('werktypes'), lijst('omschrijvingen'),
  ]);
  const opNaam = (a, b) => (a.naam || a.tekst).localeCompare(b.naam || b.tekst, 'nl');
  return {
    status: 200,
    jsonBody: {
      klanten: klanten.map(strip).sort(opNaam),
      werktypes: werktypes.map(strip).sort(opNaam),
      omschrijvingen: omschrijvingen.map(strip).sort(opNaam),
    },
  };
}

async function bewaarKlant(b) {
  const naam = tekst(b.naam, 'Naam', 120);
  if (!naam) throw new Fout(400, 'Naam is verplicht.');
  const standaardWerktypeId = tekst(b.standaardWerktypeId, 'Standaardtype', 60);
  if (standaardWerktypeId && !(await haal('werktypes', 'werktype', standaardWerktypeId))) {
    throw new Fout(400, 'Standaardtype bestaat niet.');
  }
  const id = b.id ? tekst(b.id, 'id', 60) : crypto.randomUUID();
  const bestaand = b.id ? await haal('klanten', 'klant', id) : null;
  const e = {
    partitionKey: 'klant', rowKey: id, naam,
    btwNummer: tekst(b.btwNummer, 'Btw-nummer', 30),
    adres: tekst(b.adres, 'Adres', 300),
    standaardWerktypeId, actief: b.actief !== false,
    billitPartyId: (bestaand && bestaand.billitPartyId) || '',
  };
  await tabel('klanten').upsertEntity(e, 'Replace');
  return { status: 200, jsonBody: strip(e) };
}

// Import uit Billit: zoekt bestaande klant op Billit-ID, dan btw-nummer, dan naam.
// Billit levert naam, btw-nummer en adres; standaardtype en actief blijven zoals in de app.
const normBtw = (v) => String(v || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
const normNaam = (v) => String(v || '').trim().toLowerCase();

async function importeerKlanten(b) {
  const lijstIn = b && b.klanten;
  if (!Array.isArray(lijstIn) || lijstIn.length === 0) throw new Fout(400, 'Verwacht {"klanten": [...]} met minstens 1 klant.');
  if (lijstIn.length > 500) throw new Fout(400, 'Maximaal 500 klanten per import.');
  const invoer = lijstIn.map((k, i) => {
    const naam = tekst(k && k.naam, 'Naam (rij ' + (i + 1) + ')', 120);
    if (!naam) throw new Fout(400, 'Rij ' + (i + 1) + ': naam ontbreekt.');
    return {
      naam,
      btwNummer: tekst(k.btwNummer, 'Btw-nummer (rij ' + (i + 1) + ')', 30),
      adres: tekst(k.adres, 'Adres (rij ' + (i + 1) + ')', 300),
      billitPartyId: tekst(k.billitPartyId, 'Billit-ID (rij ' + (i + 1) + ')', 30),
    };
  });
  const bestaand = (await lijst('klanten')).map(strip);
  const uit = { nieuw: [], bijgewerkt: [], ongewijzigd: [] };
  for (const k of invoer) {
    const match =
      (k.billitPartyId && bestaand.find((x) => x.billitPartyId === k.billitPartyId)) ||
      (k.btwNummer && bestaand.find((x) => normBtw(x.btwNummer) === normBtw(k.btwNummer))) ||
      bestaand.find((x) => normNaam(x.naam) === normNaam(k.naam));
    if (match) {
      const nieuw = { ...match, ...k, billitPartyId: k.billitPartyId || match.billitPartyId || '' };
      const veranderd = ['naam', 'btwNummer', 'adres', 'billitPartyId'].some((v) => (match[v] || '') !== (nieuw[v] || ''));
      if (!veranderd) { uit.ongewijzigd.push(k.naam); continue; }
      const { id, ...velden } = nieuw;
      await tabel('klanten').upsertEntity({ partitionKey: 'klant', rowKey: id, ...velden }, 'Replace');
      Object.assign(match, nieuw);
      uit.bijgewerkt.push(k.naam);
    } else {
      const id = k.billitPartyId ? 'billit-' + k.billitPartyId : crypto.randomUUID();
      const e = { partitionKey: 'klant', rowKey: id, ...k, standaardWerktypeId: '', actief: true };
      await tabel('klanten').upsertEntity(e, 'Replace');
      bestaand.push(strip(e));
      uit.nieuw.push(k.naam);
    }
  }
  return { status: 200, jsonBody: uit };
}

async function bewaarWerktype(b) {
  const naam = tekst(b.naam, 'Naam', 120);
  if (!naam) throw new Fout(400, 'Naam is verplicht.');
  const tariefCent = Math.round(Number(b.tarief) * 100);
  if (!Number.isFinite(tariefCent) || tariefCent < 0 || b.tarief === '' || b.tarief == null) {
    throw new Fout(400, 'Tarief moet een bedrag >= 0 zijn.');
  }
  const id = b.id ? tekst(b.id, 'id', 60) : crypto.randomUUID();
  const e = { partitionKey: 'werktype', rowKey: id, naam, tariefCent, actief: b.actief !== false };
  await tabel('werktypes').upsertEntity(e, 'Replace');
  return { status: 200, jsonBody: strip(e) };
}

async function bewaarOmschrijving(b) {
  const t = tekst(b.tekst, 'Tekst', 300);
  if (!t) throw new Fout(400, 'Tekst is verplicht.');
  const werktypeId = tekst(b.werktypeId, 'Werktype', 60);
  if (werktypeId && !(await haal('werktypes', 'werktype', werktypeId))) throw new Fout(400, 'Werktype bestaat niet.');
  const klantId = tekst(b.klantId, 'Klant', 60);
  if (klantId && !(await haal('klanten', 'klant', klantId))) throw new Fout(400, 'Klant bestaat niet.');
  const id = b.id ? tekst(b.id, 'id', 60) : crypto.randomUUID();
  const e = { partitionKey: 'omschrijving', rowKey: id, tekst: t, werktypeId, klantId };
  await tabel('omschrijvingen').upsertEntity(e, 'Replace');
  return { status: 200, jsonBody: strip(e) };
}

async function verwijderOmschrijving(id) {
  await tabel('omschrijvingen').deleteEntity('omschrijving', id);
  return { status: 204 };
}

// ---------- registraties ----------
const MAAND = /^\d{4}-(0[1-9]|1[0-2])$/;

async function registraties(maand) {
  if (!MAAND.test(maand || '')) throw new Fout(400, 'Parameter maand moet JJJJ-MM zijn.');
  const rijen = (await lijst('registraties', `PartitionKey eq '${maand}'`)).map((e) => ({ ...strip(e), maand }));
  rijen.sort((a, b) => (b.datum + b.van).localeCompare(a.datum + a.van));
  return { status: 200, jsonBody: rijen };
}

async function nieuweRegistratie(b) {
  const klant = b.klantId && (await haal('klanten', 'klant', String(b.klantId)));
  if (!klant) throw new Fout(400, 'Kies een bestaande klant.');
  const werktype = b.werktypeId && (await haal('werktypes', 'werktype', String(b.werktypeId)));
  if (!werktype) throw new Fout(400, 'Kies een bestaand werktype.');
  let reg;
  try {
    reg = regels.maakRegistratie({
      klant, werktype,
      invoer: {
        datum: b.datum, van: b.van, tot: b.tot,
        omschrijving: tekst(b.omschrijving, 'Omschrijving', 500),
        nietFactureren: b.nietFactureren === true,
      },
    });
  } catch (e) {
    if (e instanceof Fout) throw e;
    throw new Fout(400, e.message);
  }
  const maand = reg.datum.slice(0, 7);
  const id = crypto.randomUUID();
  await tabel('registraties').createEntity({ partitionKey: maand, rowKey: id, ...reg, billitOrderId: '' });

  if (b.bewaarOmschrijving === true) {
    const bestaand = await lijst('omschrijvingen');
    const dubbel = bestaand.some((o) => o.tekst === reg.omschrijving && o.werktypeId === reg.werktypeId);
    if (!dubbel) await bewaarOmschrijving({ tekst: reg.omschrijving, werktypeId: reg.werktypeId, klantId: '' });
  }
  return { status: 201, jsonBody: { id, maand, ...reg, bedragCent: regels.bedragCent(reg.afgerondeMinuten, reg.tariefCent) } };
}

async function verwijderRegistratie(maand, id) {
  if (!MAAND.test(maand || '')) throw new Fout(400, 'Ongeldige maand.');
  const reg = await haal('registraties', maand, id);
  if (!reg) throw new Fout(404, 'Registratie niet gevonden.');
  if (reg.status !== 'open') throw new Fout(409, 'Alleen open registraties kunnen weg (status: ' + reg.status + ').');
  await tabel('registraties').deleteEntity(maand, id, { etag: '*' });
  return { status: 204 };
}

// ---------- router ----------
const BEWAAR = { klanten: bewaarKlant, werktypes: bewaarWerktype, omschrijvingen: bewaarOmschrijving };

async function behandel({ method, pad, query, body, headers }) {
  if (!heeftRol(headers)) return { status: 403, jsonBody: { fout: 'Geen toegang: rol eigenaar vereist.' } };
  const delen = pad.split('/').filter(Boolean);
  try {
    await zorgVoorTabellen(); // eerst tabellen + startgegevens, ongeacht welke aanroep als eerste komt
    if (method === 'GET' && pad === 'stamdata') return await stamdata();
    if (method === 'POST' && pad === 'klanten/import') return await importeerKlanten(body);
    if (method === 'POST' && delen.length === 1 && BEWAAR[delen[0]]) return await BEWAAR[delen[0]](body || {});
    if (method === 'DELETE' && delen[0] === 'omschrijvingen' && delen.length === 2) return await verwijderOmschrijving(delen[1]);
    if (method === 'GET' && pad === 'registraties') return await registraties(query.maand);
    if (method === 'POST' && pad === 'registraties') return await nieuweRegistratie(body || {});
    if (method === 'DELETE' && delen[0] === 'registraties' && delen.length === 3) return await verwijderRegistratie(delen[1], delen[2]);
    return { status: 404, jsonBody: { fout: 'Onbekend adres.' } };
  } catch (e) {
    if (e instanceof Fout) return { status: e.status, jsonBody: { fout: e.message } };
    throw e; // onverwacht: laat de Functions-host het loggen en 500 geven
  }
}

module.exports = { behandel, Fout };
