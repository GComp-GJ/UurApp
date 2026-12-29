// Framework-onafhankelijke handlers: (verzoek) => { status, jsonBody }.
const crypto = require('node:crypto');
const { tabel, lijst, zorgVoorTabellen } = require('./opslag');
const { heeftRol } = require('./auth');
const regels = require('./rekenregels');
const { maakBijlage } = require('./pdf');
const billit = require('./billit');
const { Fout, strip, haal, tekst } = require('./hulp');
const { leesMailAdressen } = require('./klantmatch');
const tickets = require('./tickets');
const urenimport = require('./urenimport');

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

// Genormaliseerd en met ', ' ertussen; dat formaat leest klantmatch.js.
function mailAdressen(ruw, waar = '') {
  try { return tekst(leesMailAdressen(ruw).join(', '), 'Maildomeinen' + waar, 1000); } catch (e) {
    throw e instanceof Fout ? e : new Fout(400, 'Maildomeinen' + waar + ': ' + e.message);
  }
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
    facturatie: b.facturatie === 'kwartaal' ? 'kwartaal' : 'maand',
    billitPartyId: (bestaand && bestaand.billitPartyId) || '',
    // Niet meegestuurd (bv. een oude pagina in de cache): houden wat er staat.
    mailAdressen: b.mailAdressen === undefined ? (bestaand && bestaand.mailAdressen) || '' : mailAdressen(b.mailAdressen),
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
      ...(k.mailAdressen === undefined ? {} : { mailAdressen: mailAdressen(k.mailAdressen, ' (rij ' + (i + 1) + ')') }),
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
      const veranderd = ['naam', 'btwNummer', 'adres', 'billitPartyId', 'mailAdressen'].some((v) => (match[v] || '') !== (nieuw[v] || ''));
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
  Object.assign(reg, await tickets.koppelingVoor(b.ticketId, klant.id));
  const maand = reg.datum.slice(0, 7);
  const id = crypto.randomUUID();
  await tabel('registraties').createEntity({ partitionKey: maand, rowKey: id, ...reg, billitOrderId: '' });

  if (b.bewaarOmschrijving === true && reg.omschrijving) {
    const bestaand = await lijst('omschrijvingen');
    const dubbel = bestaand.some((o) => o.tekst === reg.omschrijving && o.werktypeId === reg.werktypeId);
    if (!dubbel) await bewaarOmschrijving({ tekst: reg.omschrijving, werktypeId: reg.werktypeId, klantId: '' });
  }
  return { status: 201, jsonBody: { id, maand, ...reg, bedragCent: regels.bedragCent(reg.afgerondeMinuten, reg.tariefCent) } };
}

// Import van uren uit een geplakte lijst. Zonder opslaan: alleen controleren (voorbeeld).
async function importeerUren(b) {
  const tekstIn = String((b && b.tekst) || '');
  if (tekstIn.length > 500000) throw new Fout(400, 'De lijst is te lang.');
  const [klanten, werktypes, alleRegs] = await Promise.all([lijst('klanten'), lijst('werktypes'), lijst('registraties')]);
  let rijen;
  try {
    rijen = urenimport.verwerk({
      tekst: tekstIn, tariefUitLijst: b.tariefUitLijst === true,
      aanpassingen: Array.isArray(b.aanpassingen) ? b.aanpassingen : [],
      klanten: klanten.map(strip), werktypes: werktypes.map(strip), bestaande: alleRegs.map(strip),
    });
  } catch (e) { throw new Fout(400, e.message); }
  const teImporteren = rijen.filter((x) => !x.overslaan);
  const metFout = teImporteren.filter((x) => x.fouten.length);
  let opgeslagen = 0;
  if (b.opslaan === true) {
    if (metFout.length) throw new Fout(400, metFout.length + ' regel(s) hebben nog een fout. Los ze op of sla ze over.');
    for (const x of teImporteren) {
      const reg = { ...x.registratie, billitOrderId: x.registratie.billitOrderId || '', bron: 'import' };
      await tabel('registraties').createEntity({ partitionKey: reg.datum.slice(0, 7), rowKey: crypto.randomUUID(), ...reg });
      opgeslagen++;
    }
  }
  const uit = rijen.map(({ registratie, ...x }) => ({
    ...x,
    afgerondeMinuten: registratie ? registratie.afgerondeMinuten : null,
    tariefCent: registratie ? registratie.tariefCent : null,
    bedragCent: registratie ? regels.bedragCent(registratie.afgerondeMinuten, registratie.tariefCent) : null,
    factureerbaar: registratie ? registratie.factureerbaar : null,
    status: registratie ? registratie.status : null,
  }));
  return { status: 200, jsonBody: { rijen: uit, teImporteren: teImporteren.length, metFout: metFout.length, opgeslagen } };
}

// Een open registratie aanpassen. Het tarief blijft dat van toen, tenzij je een ander werktype kiest.
// Een andere maand: de registratie verhuist naar die maand (zelfde id).
async function wijzigRegistratie(maand, id, b) {
  if (!MAAND.test(maand || '')) throw new Fout(400, 'Ongeldige maand.');
  let oud;
  try { oud = await tabel('registraties').getEntity(maand, id); } catch (e) {
    if (e.statusCode === 404) throw new Fout(404, 'Registratie niet gevonden.');
    throw e;
  }
  if (oud.status !== 'open') throw new Fout(409, 'Alleen open registraties kunnen aangepast worden (status: ' + oud.status + ').');
  const klant = b.klantId && (await haal('klanten', 'klant', String(b.klantId)));
  if (!klant) throw new Fout(400, 'Kies een bestaande klant.');
  const werktype = b.werktypeId && (await haal('werktypes', 'werktype', String(b.werktypeId)));
  if (!werktype) throw new Fout(400, 'Kies een bestaand werktype.');
  const zelfdeType = werktype.id === oud.werktypeId;
  let reg;
  try {
    reg = regels.maakRegistratie({
      klant: klant.id === oud.klantId ? { ...klant, actief: true } : klant,
      werktype: zelfdeType ? { ...werktype, actief: true } : werktype,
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
  if (zelfdeType) reg.tariefCent = oud.tariefCent;
  Object.assign(reg, await tickets.koppelingVoor(b.ticketId, klant.id));
  const nieuw = { ...reg, billitOrderId: '', factuurId: '', bron: oud.bron || '', gewijzigd: new Date().toISOString() };
  const nieuweMaand = reg.datum.slice(0, 7);
  try {
    if (nieuweMaand === maand) {
      await tabel('registraties').updateEntity({ partitionKey: maand, rowKey: id, ...nieuw }, 'Replace', { etag: oud.etag });
    } else {
      await tabel('registraties').createEntity({ partitionKey: nieuweMaand, rowKey: id, ...nieuw });
      try { await tabel('registraties').deleteEntity(maand, id, { etag: oud.etag }); } catch (e) {
        await tabel('registraties').deleteEntity(nieuweMaand, id);
        throw e;
      }
    }
  } catch (e) {
    if (e.statusCode === 412) throw new Fout(409, 'De registratie werd intussen gewijzigd of op een factuur gezet. Vernieuw en probeer opnieuw.');
    throw e;
  }
  return { status: 200, jsonBody: { id, maand: nieuweMaand, ...nieuw, bedragCent: regels.bedragCent(reg.afgerondeMinuten, reg.tariefCent) } };
}

async function registratie(maand, id) {
  if (!MAAND.test(maand || '')) throw new Fout(400, 'Ongeldige maand.');
  const r = await haal('registraties', maand, id);
  if (!r) throw new Fout(404, 'Registratie niet gevonden.');
  return { status: 200, jsonBody: { ...r, maand } };
}

async function verwijderRegistratie(maand, id) {
  if (!MAAND.test(maand || '')) throw new Fout(400, 'Ongeldige maand.');
  const reg = await haal('registraties', maand, id);
  if (!reg) throw new Fout(404, 'Registratie niet gevonden.');
  if (reg.status !== 'open') throw new Fout(409, 'Alleen open registraties kunnen weg (status: ' + reg.status + ').');
  await tabel('registraties').deleteEntity(maand, id, { etag: '*' });
  return { status: 204 };
}

// ---------- facturatie (fase 2) ----------
// Statussen van een registratie: open -> klaargezet (op een factuur) -> gefactureerd.
// Een factuur: klaargezet -> gefactureerd, of klaargezet -> geannuleerd (uren weer open).
const AFZENDER = () => process.env.AFZENDER || 'G-Comp BV';
// Een periode is een maand (JJJJ-MM) of een kwartaal (JJJJ-Q1 tot JJJJ-Q4).
// Facturen en runs staan per periode; registraties blijven per maand opgeslagen.
const KWARTAAL = /^(\d{4})-Q([1-4])$/;
const isKwartaal = (p) => KWARTAAL.test(p || '');
const maandenVan = (p) => {
  const m = KWARTAAL.exec(p);
  if (!m) return [p];
  return [1, 2, 3].map((i) => m[1] + '-' + String((Number(m[2]) - 1) * 3 + i).padStart(2, '0'));
};
const kwartaalVan = (maand) => maand.slice(0, 4) + '-Q' + Math.ceil(Number(maand.slice(5, 7)) / 3);
const RANG = ['1ste', '2de', '3de', '4de'];
const maandNaam = (maand) => new Date(maand + '-01T12:00:00Z').toLocaleDateString('nl-BE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const periodeNaam = (p) => {
  const m = KWARTAAL.exec(p);
  return m ? RANG[Number(m[2]) - 1] + ' kwartaal ' + m[1] : maandNaam(p);
};
const titelVoor = (p) => 'Werkuren ' + periodeNaam(p);
const getal = (n) => new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 2 }).format(n);
const euro = (cent) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' }).format(cent / 100).replace(/\s/g, ' ');

function controleerMaand(p) {
  if (!MAAND.test(p || '') && !isKwartaal(p)) throw new Fout(400, 'Parameter maand moet JJJJ-MM of JJJJ-Q1 tot JJJJ-Q4 zijn.');
  return p;
}

const regsVanMaand = async (p) => (await Promise.all(maandenVan(p).map((m) => lijst('registraties', `PartitionKey eq '${m}'`)))).flat();
// Verwijzing naar een registratie op een factuur: "JJJJ-MM/id" (oudere facturen: alleen id, in de maand van de factuur).
const regRef = (e) => e.partitionKey + '/' + e.rowKey;
const leesRef = (f, ref) => (ref.includes('/') ? ref.split('/') : [f.maand, ref]);
const factuurUit = (e) => {
  const f = strip(e);
  return { ...f, maand: e.partitionKey, registratieIds: JSON.parse(f.registratieIds || '[]'), regels: JSON.parse(f.regels || '[]') };
};

// Tekst om in Claude te plakken; de Billit-connector maakt er een concept van.
function opdrachtVoorClaude(f, klant) {
  const k = klant || {};
  const id = [k.billitPartyId && 'Billit-ID ' + k.billitPartyId, k.btwNummer && 'btw ' + k.btwNummer].filter(Boolean).join(', ');
  return [
    'Maak in Billit een conceptfactuur aan. Niet versturen.',
    '- Klant: ' + f.klantNaam + (id ? ' (' + id + ')' : ''),
    '- Referentie: ' + f.titel,
    '- Regels (eenheidsprijs excl. btw, btw 21%):',
    ...f.regels.map((r, i) => '  ' + (i + 1) + '. ' + r.werktypeNaam + ': ' + getal(r.uren) + ' uur x ' + euro(r.tariefCent)),
    '- Verwacht totaal excl. btw: ' + euro(f.exclCent),
    '- Opmerking op de factuur: Details per prestatie in de bijlage.',
  ].join('\n');
}

// maand = 'alles': overzicht van wat over alle maanden heen nog openstaat (alleen lezen, geen facturen of runs).
async function facturatie(maand, klantId) {
  const alles = maand === 'alles';
  if (!alles) controleerMaand(maand);
  const [regs, facturen, klanten] = await Promise.all([
    alles ? lijst('registraties') : regsVanMaand(maand),
    alles ? [] : lijst('facturen', `PartitionKey eq '${maand}'`),
    lijst('klanten'),
  ]);
  const perKlant = new Map();
  for (const e of regs) {
    const r = strip(e);
    if (klantId && r.klantId !== klantId) continue;
    const k = perKlant.get(r.klantId) || { klantId: r.klantId, klantNaam: r.klantNaam, registraties: [] };
    k.registraties.push({ ...r, maand: e.partitionKey });
    perKlant.set(r.klantId, k);
  }
  const uit = [...perKlant.values()].map((k) => {
    const klant = klanten.find((x) => x.rowKey === k.klantId);
    const open = k.registraties.filter((r) => r.status === 'open');
    const regelsOpen = regels.factuurRegels(open);
    return {
      klantId: k.klantId,
      klantNaam: (klant && klant.naam) || k.klantNaam,
      facturatie: (klant && klant.facturatie) || 'maand',
      billitPartyId: (klant && klant.billitPartyId) || '',
      openFactureerbaar: open.filter((r) => r.factureerbaar).length,
      nietFactureerbaar: k.registraties.filter((r) => !r.factureerbaar).length,
      klaargezet: k.registraties.filter((r) => r.status === 'klaargezet').length,
      gefactureerd: k.registraties.filter((r) => r.status === 'gefactureerd').length,
      regels: regelsOpen,
      totalen: regels.factuurTotalen(regelsOpen),
      registraties: klantId ? k.registraties.sort((a, b) => (a.datum + a.van).localeCompare(b.datum + b.van)) : undefined,
    };
  }).sort((a, b) => a.klantNaam.localeCompare(b.klantNaam, 'nl'));
  const fl = facturen.map(factuurUit)
    .filter((f) => !klantId || f.klantId === klantId)
    .map(({ registratieIds, ...f }) => ({ ...f, aantalRegistraties: registratieIds.length }))
    .sort((a, b) => String(b.aangemaakt).localeCompare(String(a.aangemaakt)));
  let billitStatus;
  try { billit.config(); billitStatus = { ingesteld: true, sandbox: billit.isSandbox() }; } catch { billitStatus = { ingesteld: false }; }
  const openRegels = uit.flatMap((k) => k.regels);
  const totaal = { klanten: uit.filter((k) => k.openFactureerbaar).length, minuten: openRegels.reduce((t, x) => t + x.minuten, 0), ...regels.factuurTotalen(openRegels) };
  return {
    status: 200,
    jsonBody: {
      maand, titel: alles ? 'Openstaand, alle maanden' : titelVoor(maand), kwartaal: isKwartaal(maand), klanten: uit, facturen: fl, totaal,
      runs: klantId || alles ? undefined : await runs(maand), billit: billitStatus,
    },
  };
}

async function zetRegistratiesTerug(f, refs, velden) {
  for (const ref of refs) {
    const [pk, id] = leesRef(f, ref);
    await tabel('registraties').updateEntity({ partitionKey: pk, rowKey: id, ...velden }, 'Merge', { etag: '*' });
  }
}

async function zetFactuurKlaar(b) {
  const maand = controleerMaand(b.maand);
  const klant = b.klantId && (await haal('klanten', 'klant', String(b.klantId)));
  if (!klant) throw new Fout(400, 'Kies een bestaande klant.');
  const bestaande = (await lijst('facturen', `PartitionKey eq '${maand}'`))
    .find((f) => f.klantId === klant.id && f.status === 'klaargezet');
  if (bestaande) {
    throw new Fout(409, 'Er staat al een factuur klaar voor ' + klant.naam + ' (' + periodeNaam(maand) + '). Rond die eerst af of annuleer ze.');
  }
  const open = (await regsVanMaand(maand)).filter((e) => e.klantId === klant.id && e.status === 'open' && e.factureerbaar);
  if (!open.length) throw new Fout(400, 'Geen open factureerbare uren voor ' + klant.naam + ' in ' + periodeNaam(maand) + '.');

  const id = crypto.randomUUID();
  const r = regels.factuurRegels(open);
  const totalen = regels.factuurTotalen(r);
  const factuur = {
    partitionKey: maand, rowKey: id, klantId: klant.id, klantNaam: klant.naam, titel: titelVoor(maand),
    status: 'klaargezet', aangemaakt: new Date().toISOString(), billitReferentie: '',
    registratieIds: JSON.stringify(open.map(regRef)), regels: JSON.stringify(r), ...totalen,
  };
  await tabel('facturen').createEntity(factuur);

  // Elke registratie alleen omzetten als ze sinds het lezen niet veranderde (etag).
  // Lukt een ervan niet, dan alles terugdraaien: geen uren op twee facturen.
  const gedaan = [];
  try {
    for (const e of open) {
      await tabel('registraties').updateEntity(
        { partitionKey: e.partitionKey, rowKey: e.rowKey, status: 'klaargezet', factuurId: id }, 'Merge', { etag: e.etag },
      );
      gedaan.push(regRef(e));
    }
  } catch (fout) {
    await zetRegistratiesTerug({ maand }, gedaan, { status: 'open', factuurId: '' });
    await tabel('facturen').deleteEntity(maand, id);
    if (fout.statusCode === 412 || fout.statusCode === 404) {
      throw new Fout(409, 'Registraties werden intussen gewijzigd. Vernieuw de pagina en probeer opnieuw.');
    }
    throw fout;
  }
  return factuurDetail(maand, id, 201);
}

async function haalFactuur(maand, id) {
  controleerMaand(maand);
  try {
    return factuurUit(await tabel('facturen').getEntity(maand, id));
  } catch (e) {
    if (e.statusCode === 404) throw new Fout(404, 'Factuur niet gevonden.');
    throw e;
  }
}

async function registratiesVan(f) {
  const uit = [];
  for (const ref of f.registratieIds) {
    const [pk, id] = leesRef(f, ref);
    const r = await haal('registraties', pk, id);
    if (r) uit.push({ ...r, maand: pk });
  }
  return uit.sort((a, b) => (a.datum + a.van).localeCompare(b.datum + b.van));
}

async function factuurDetail(maand, id, status = 200) {
  const f = await haalFactuur(maand, id);
  const klant = await haal('klanten', 'klant', f.klantId);
  const registraties = await registratiesVan(f);
  return { status, jsonBody: { ...f, registraties, opdracht: opdrachtVoorClaude(f, klant) } };
}

async function factuurPdf(maand, id) {
  const f = await haalFactuur(maand, id);
  if (f.status === 'geannuleerd') throw new Fout(409, 'Deze factuur is geannuleerd.');
  const { pdf, bestandsnaam } = await bouwPdf(f);
  return {
    status: 200,
    body: pdf,
    headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${bestandsnaam}"`, 'cache-control': 'no-store' },
  };
}

async function markeerGefactureerd(maand, id, b) {
  const f = await haalFactuur(maand, id);
  const ref = tekst(b.billitReferentie, 'Billit-referentie', 60);
  if (!ref) throw new Fout(400, 'Vul het factuurnummer of de referentie uit Billit in.');
  if (f.status === 'gefactureerd') return factuurDetail(maand, id);
  if (!MAG_MANUEEL_GEFACTUREERD.includes(f.status)) throw new Fout(409, 'Deze factuur kan niet manueel op gefactureerd (status: ' + f.status + ').');
  await zetRegistratiesTerug(f, f.registratieIds, { status: 'gefactureerd', billitOrderId: ref });
  await tabel('facturen').updateEntity({ partitionKey: maand, rowKey: id, status: 'gefactureerd', billitReferentie: ref, laatsteFout: '', gefactureerdOp: new Date().toISOString() }, 'Merge', { etag: '*' });
  return factuurDetail(maand, id);
}

async function annuleerFactuur(maand, id) {
  const f = await haalFactuur(maand, id);
  if (!MAG_ANNULEREN.includes(f.status)) throw new Fout(409, 'Deze factuur kan niet geannuleerd worden (status: ' + f.status + ').');
  await zetRegistratiesTerug(f, f.registratieIds, { status: 'open', factuurId: '', billitOrderId: '' });
  await tabel('facturen').updateEntity({ partitionKey: maand, rowKey: id, status: 'geannuleerd' }, 'Merge', { etag: '*' });
  return factuurDetail(maand, id);
}

// ---------- Billit-API en maandrun ----------
const MAG_ANNULEREN = ['klaargezet', 'controleren', 'inBillit'];
const MAG_MANUEEL_GEFACTUREERD = ['klaargezet', 'controleren'];
const VASTGELOPEN_MS = 2 * 60 * 1000;

const vandaagBrussel = (nu = new Date()) => nu.toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });

async function bouwPdf(f) {
  const klant = await haal('klanten', 'klant', f.klantId);
  const registraties = await registratiesVan(f);
  const pdf = maakBijlage({
    titel: f.titel, klantNaam: f.klantNaam, afzender: AFZENDER(), registraties,
  });
  const bestandsnaam = ('Bijlage ' + f.klantNaam + ' ' + f.maand).normalize('NFD').replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '_') + '.pdf';
  return { pdf, bestandsnaam, klant };
}

async function zetFactuur(maand, id, velden, etag) {
  await tabel('facturen').updateEntity({ partitionKey: maand, rowKey: id, ...velden }, 'Merge', { etag: etag || '*' });
}

// Maakt de factuur aan in Billit. Gooit Fout bij mislukken; de toestand is dan altijd bewaard.
async function stuurNaarBillit(maand, id, factuurdatum) {
  const ruw = await (async () => {
    try { return await tabel('facturen').getEntity(controleerMaand(maand), id); } catch (e) {
      if (e.statusCode === 404) throw new Fout(404, 'Factuur niet gevonden.');
      throw e;
    }
  })();
  const vastgelopen = ruw.status === 'verzenden' && Date.now() - Date.parse(ruw.verzendenSinds || 0) > VASTGELOPEN_MS;
  if (ruw.status !== 'klaargezet' && !vastgelopen) {
    throw new Fout(409, 'Alleen een klaargezette factuur kan naar Billit (status: ' + ruw.status + ').');
  }
  billit.config(); // meteen een duidelijke fout als Billit niet ingesteld is
  // Eerst op "verzenden" zetten (met etag): twee gelijktijdige klikken sturen maar één aanvraag.
  try {
    await zetFactuur(maand, id, { status: 'verzenden', verzendenSinds: new Date().toISOString() }, ruw.etag);
  } catch (e) {
    if (e.statusCode === 412) throw new Fout(409, 'Deze factuur wordt al naar Billit gestuurd.');
    throw e;
  }
  const f = factuurUit(ruw);
  try {
    const { pdf, bestandsnaam, klant } = await bouwPdf(f);
    const orderId = await billit.maakFactuur({
      factuur: f, klant: klant || { naam: f.klantNaam }, pdf, pdfNaam: bestandsnaam,
      factuurdatum: factuurdatum || vandaagBrussel(),
    });
    const ref = String(orderId);
    await zetRegistratiesTerug(f, f.registratieIds, { status: 'gefactureerd', billitOrderId: ref });
    await zetFactuur(maand, id, {
      status: 'inBillit', billitOrderId: ref, billitReferentie: ref, laatsteFout: '',
      gefactureerdOp: new Date().toISOString(), billitOmgeving: billit.isSandbox() ? 'sandbox' : 'productie',
    });
    return factuurDetail(maand, id);
  } catch (e) {
    const soort = e instanceof billit.BillitFout ? e.soort : 'onzeker';
    await zetFactuur(maand, id, { status: soort === 'bestaat' ? 'controleren' : 'klaargezet', laatsteFout: e.message });
    throw new Fout(soort === 'config' ? 503 : 502, e.message);
  }
}

// Een run: voor elke klant met open factureerbare uren (of een klaargezette factuur) een factuur in Billit.
// Een run per maand slaat klanten over die per kwartaal gefactureerd worden; die komen in de kwartaalrun.
// De geplande kwartaalrun doet alleen die kwartaalklanten; een manuele kwartaalrun doet iedereen met open uren.
async function maandrun(maand, bron, factuurdatum, { alleenKwartaalklanten = false } = {}) {
  controleerMaand(maand);
  billit.config();
  const kwartaalKlanten = new Set((await lijst('klanten')).filter((k) => k.facturatie === 'kwartaal').map((k) => k.rowKey));
  const doen = (klantId) => (isKwartaal(maand) ? !alleenKwartaalklanten || kwartaalKlanten.has(klantId) : !kwartaalKlanten.has(klantId));
  const alleRegs = (await regsVanMaand(maand)).filter((e) => e.status === 'open' && e.factureerbaar);
  const regs = alleRegs.filter((e) => doen(e.klantId));
  const overgeslagen = [...new Set(alleRegs.filter((e) => !doen(e.klantId)).map((e) => e.klantNaam))];
  const facturen = (await lijst('facturen', `PartitionKey eq '${maand}'`)).filter((f) => f.status === 'klaargezet');
  const klantIds = [...new Set([...regs.map((e) => e.klantId), ...facturen.map((f) => f.klantId)])];
  const resultaat = [];
  for (const klantId of klantIds) {
    let naam = (regs.find((e) => e.klantId === klantId) || facturen.find((f) => f.klantId === klantId)).klantNaam;
    try {
      let f = facturen.find((x) => x.klantId === klantId);
      const id = f ? f.rowKey : (await zetFactuurKlaar({ maand, klantId })).jsonBody.id;
      const r = await stuurNaarBillit(maand, id, factuurdatum);
      naam = r.jsonBody.klantNaam;
      resultaat.push({ klantNaam: naam, ok: true, billitOrderId: r.jsonBody.billitOrderId, exclCent: r.jsonBody.exclCent });
    } catch (e) {
      if (!(e instanceof Fout)) throw e;
      resultaat.push({ klantNaam: naam, ok: false, fout: e.message });
    }
  }
  const run = {
    partitionKey: maand, rowKey: new Date().toISOString().replace(/[:.]/g, '-'), bron, factuurdatum,
    aantalOk: resultaat.filter((r) => r.ok).length, aantalFout: resultaat.filter((r) => !r.ok).length,
    resultaat: JSON.stringify(resultaat), overgeslagen: JSON.stringify(overgeslagen),
  };
  await tabel('runs').createEntity(run);
  return { maand, bron, factuurdatum, aantalOk: run.aantalOk, aantalFout: run.aantalFout, resultaat, overgeslagen };
}

async function manueleRun(b) {
  const maand = controleerMaand(b.maand);
  const r = await maandrun(maand, 'manueel', vandaagBrussel());
  return { status: 200, jsonBody: r };
}

// Geplande run (GitHub Actions, elke avond van dag 28 tot 31): doet alleen iets op de laatste dag van de maand.
// Op de laatste dag van maart, juni, september en december volgt ook de kwartaalrun.
async function geplandeRun(nu = new Date()) {
  const vandaag = vandaagBrussel(nu);
  const morgen = vandaagBrussel(new Date(nu.getTime() + 24 * 3600 * 1000));
  if (morgen.slice(8) !== '01') return { status: 200, jsonBody: { overgeslagen: true, reden: vandaag + ' is niet de laatste dag van de maand.' } };
  const maand = vandaag.slice(0, 7);
  const r = await maandrun(maand, 'gepland', vandaag);
  if (Number(maand.slice(5)) % 3 !== 0) return { status: r.aantalFout ? 207 : 200, jsonBody: r };
  const k = await maandrun(kwartaalVan(maand), 'gepland', vandaag, { alleenKwartaalklanten: true });
  return { status: r.aantalFout || k.aantalFout ? 207 : 200, jsonBody: { ...r, kwartaal: k } };
}

async function runs(maand) {
  controleerMaand(maand);
  const lijstRuns = (await lijst('runs', `PartitionKey eq '${maand}'`))
    .map((e) => ({ ...strip(e), resultaat: JSON.parse(e.resultaat || '[]'), overgeslagen: JSON.parse(e.overgeslagen || '[]') }));
  lijstRuns.sort((a, b) => b.id.localeCompare(a.id));
  return lijstRuns;
}

// Toegang zonder login voor geplande taken: elke taak heeft een eigen sleutel die maar op een route werkt.
function sleutelKlopt(headers, header, instelling) {
  const verwacht = process.env[instelling] || '';
  if (verwacht.length < 32) return false; // niet (goed) ingesteld: altijd weigeren
  const gekregen = String((headers.get ? headers.get(header) : headers[header]) || '');
  const a = Buffer.from(gekregen); const b = Buffer.from(verwacht);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const PLANNING = {
  'planning/maandrun': { header: 'x-planning-sleutel', instelling: 'PLANNING_SLEUTEL', doe: ({ nu }) => geplandeRun(nu) },
  'planning/tickets': { header: 'x-ticket-sleutel', instelling: 'TICKET_SLEUTEL', doe: ({ body }) => tickets.verwerkMails(body) },
};

// CSV-export (back-up): puntkomma en BOM, zodat Excel in het Nederlands het meteen goed opent.
const CSV_KOLOMMEN = [
  ['datum', 'Datum'], ['van', 'Van'], ['tot', 'Tot'], ['klantNaam', 'Klant'], ['werktypeNaam', 'Werktype'],
  ['gewerkteMinuten', 'Gewerkte minuten'], ['afgerondeMinuten', 'Afgeronde minuten'], ['tarief', 'Tarief (EUR/u excl.)'],
  ['bedrag', 'Bedrag (EUR excl.)'], ['factureerbaar', 'Factureerbaar'], ['status', 'Status'],
  ['billitOrderId', 'Billit-referentie'], ['omschrijving', 'Omschrijving'], ['klantId', 'Klant-ID'], ['id', 'Registratie-ID'],
  ['ticketOnderwerp', 'Ticket'],
];
const csvVeld = (v) => {
  const s = String(v ?? '');
  const veilig = /^[=+\-@\t\r]/.test(s) ? "'" + s : s; // geen formules in Excel
  return /[;"\n\r]/.test(veilig) ? '"' + veilig.replace(/"/g, '""') + '"' : veilig;
};
const komma = (cent) => (cent / 100).toFixed(2).replace('.', ',');

async function exportCsv(maand) {
  const alles = maand === 'alles';
  if (!alles) controleerMaand(maand);
  const ruw = alles ? await lijst('registraties') : await regsVanMaand(maand);
  const rijen = ruw.map(strip).sort((a, b) => (a.datum + a.van).localeCompare(b.datum + b.van)).map((r) => ({
    ...r,
    tarief: komma(r.tariefCent),
    bedrag: komma(regels.bedragCent(r.afgerondeMinuten, r.tariefCent)),
    factureerbaar: r.factureerbaar ? 'ja' : 'nee',
  }));
  const csv = '﻿' + [CSV_KOLOMMEN.map((k) => k[1]), ...rijen.map((r) => CSV_KOLOMMEN.map(([v]) => r[v]))]
    .map((rij) => rij.map(csvVeld).join(';')).join('\r\n') + '\r\n';
  return {
    status: 200,
    body: csv,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="uren_${alles ? 'alles' : maand}.csv"`,
      'cache-control': 'no-store',
    },
  };
}

// ---------- router ----------
const BEWAAR = { klanten: bewaarKlant, werktypes: bewaarWerktype, omschrijvingen: bewaarOmschrijving };

async function behandel({ method, pad, query, body, headers, nu }) {
  if (Object.hasOwn(PLANNING, pad)) {
    // Enige routes zonder login: alleen met de eigen geheime sleutel, en elk voor een enkele taak.
    const { header, instelling, doe } = PLANNING[pad];
    if (method !== 'POST' || !sleutelKlopt(headers, header, instelling)) return { status: 403, jsonBody: { fout: 'Geen toegang.' } };
    try {
      await zorgVoorTabellen();
      return await doe({ body, nu });
    } catch (e) {
      if (e instanceof Fout || e instanceof billit.BillitFout) return { status: e.status || 503, jsonBody: { fout: e.message } };
      throw e;
    }
  }
  if (!heeftRol(headers)) return { status: 403, jsonBody: { fout: 'Geen toegang: rol eigenaar vereist.' } };
  const delen = pad.split('/').filter(Boolean);
  try {
    await zorgVoorTabellen(); // eerst tabellen + startgegevens, ongeacht welke aanroep als eerste komt
    if (method === 'GET' && pad === 'stamdata') return await stamdata();
    if (method === 'POST' && pad === 'klanten/import') return await importeerKlanten(body);
    if (method === 'POST' && pad === 'registraties/import') return await importeerUren(body || {});
    if (method === 'POST' && delen.length === 1 && BEWAAR[delen[0]]) return await BEWAAR[delen[0]](body || {});
    if (method === 'DELETE' && delen[0] === 'omschrijvingen' && delen.length === 2) return await verwijderOmschrijving(delen[1]);
    if (method === 'GET' && pad === 'registraties') return await registraties(query.maand);
    if (method === 'POST' && pad === 'registraties') return await nieuweRegistratie(body || {});
    if (method === 'DELETE' && delen[0] === 'registraties' && delen.length === 3) return await verwijderRegistratie(delen[1], delen[2]);
    if (method === 'GET' && delen[0] === 'registraties' && delen.length === 3) return await registratie(delen[1], delen[2]);
    if (method === 'POST' && delen[0] === 'registraties' && delen.length === 3 && delen[1] !== 'import') return await wijzigRegistratie(delen[1], delen[2], body || {});
    if (method === 'GET' && pad === 'tickets') return await tickets.tickets(query);
    if (method === 'POST' && pad === 'tickets') return await tickets.nieuwTelefoonticket(body || {});
    if (method === 'POST' && delen[0] === 'tickets' && delen.length === 2) return await tickets.wijzigTicket(delen[1], body || {});
    if (method === 'GET' && pad === 'facturatie') return await facturatie(query.maand, query.klantId);
    if (method === 'POST' && pad === 'facturen') return await zetFactuurKlaar(body || {});
    if (delen[0] === 'facturen' && delen.length >= 3) {
      const [, maand, id, actie] = delen;
      if (method === 'GET' && delen.length === 3) return await factuurDetail(maand, id);
      if (method === 'GET' && actie === 'pdf' && delen.length === 4) return await factuurPdf(maand, id);
      if (method === 'POST' && actie === 'gefactureerd' && delen.length === 4) return await markeerGefactureerd(maand, id, body || {});
      if (method === 'POST' && actie === 'annuleer' && delen.length === 4) return await annuleerFactuur(maand, id);
      if (method === 'POST' && actie === 'billit' && delen.length === 4) return await stuurNaarBillit(maand, id);
    }
    if (method === 'GET' && pad === 'export') return await exportCsv(query.maand);
    if (method === 'POST' && pad === 'facturatie/run') return await manueleRun(body || {});
    return { status: 404, jsonBody: { fout: 'Onbekend adres.' } };
  } catch (e) {
    if (e instanceof Fout) return { status: e.status, jsonBody: { fout: e.message } };
    if (e instanceof billit.BillitFout) return { status: 503, jsonBody: { fout: e.message } };
    throw e; // onverwacht: laat de Functions-host het loggen en 500 geven
  }
}

module.exports = { behandel, Fout };
