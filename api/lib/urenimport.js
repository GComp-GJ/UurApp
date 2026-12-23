// Uren importeren uit een geplakte lijst (bv. export uit Teamleader, gekopieerd uit Excel).
// Eerste regel = kolomkoppen. Herkende kolommen: Datum, Van, Tot, Uurprijs, Type, Bedrijfsnaam (of Klant),
// Beschrijving (of Omschrijving), Factureerbaar, Gefactureerd. Andere kolommen worden genegeerd.
const regels = require('./rekenregels');

const KOPPEN = {
  datum: ['datum', 'date'],
  van: ['van', 'start', 'begin'],
  tot: ['tot', 'einde', 'end'],
  uurprijs: ['uurprijs', 'tarief', 'hourly rate'],
  type: ['type', 'werktype', 'type werk'],
  klant: ['bedrijfsnaam', 'klant', 'bedrijf', 'company'],
  omschrijving: ['beschrijving', 'omschrijving', 'description'],
  factureerbaar: ['factureerbaar', 'billable'],
  gefactureerd: ['gefactureerd', 'invoiced'],
};

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[’'`]/g, '').replace(/&/g, ' en ').replace(/[^a-z0-9]+/g, ' ').trim();
const zonderRechtsvorm = (s) => norm(s).replace(/\b(bv|bvba|nv|vzw|cv|cvba|sa|srl|sprl|vof|comm v)\b/g, '').replace(/\s+/g, ' ').trim();
const kernType = (s) => norm(s).replace(/\b(werkuren|werk|uren)\b/g, '').replace(/\s+/g, ' ').trim();

function splitsRegels(tekst) {
  const lijnen = String(tekst || '').replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (lijnen.length < 2) throw new Error('Plak de kolomkoppen en minstens één regel.');
  const scheiding = lijnen[0].includes('\t') ? '\t' : ';';
  return lijnen.map((l) => l.split(scheiding).map((c) => c.trim()));
}

function kolommen(kop) {
  const idx = {};
  kop.forEach((k, i) => {
    const n = norm(k);
    for (const [veld, namen] of Object.entries(KOPPEN)) if (idx[veld] == null && namen.includes(n)) idx[veld] = i;
  });
  for (const v of ['datum', 'van', 'tot', 'klant']) {
    if (idx[v] == null) throw new Error('Kolom "' + KOPPEN[v][0] + '" niet gevonden in de eerste regel.');
  }
  return idx;
}

function datumIso(s) {
  const t = String(s).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  return t;
}
const tijd = (s) => { const m = /^(\d{1,2})[:.u](\d{2})$/.exec(String(s).trim()); return m ? m[1].padStart(2, '0') + ':' + m[2] : String(s).trim(); };
const jaNee = (s, standaard) => { const n = norm(s); if (!n) return standaard; return ['ja', 'yes', 'j', 'y', 'true', '1', 'x'].includes(n); };
const bedragCent = (s) => { const t = String(s || '').replace(/[€\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'); const n = Number(t); return t && Number.isFinite(n) ? Math.round(n * 100) : null; };

function zoekKlant(naam, klanten) {
  const n = norm(naam);
  if (!n) return null;
  return klanten.find((k) => norm(k.naam) === n) ||
    klanten.find((k) => zonderRechtsvorm(k.naam) === zonderRechtsvorm(naam)) ||
    (() => {
      const z = zonderRechtsvorm(naam);
      const kand = klanten.filter((k) => { const kz = zonderRechtsvorm(k.naam); return z.length >= 4 && kz.length >= 4 && (kz.startsWith(z + ' ') || z.startsWith(kz + ' ')); });
      return kand.length === 1 ? kand[0] : null;
    })();
}

function zoekWerktype(type, werktypes) {
  const k = kernType(type);
  if (!k) return null;
  return werktypes.find((w) => kernType(w.naam) === k) || null;
}

/**
 * Leest de lijst en bouwt per regel een voorstel. Past keuzes uit `aanpassingen` toe (per rijnummer).
 * Geeft rijen terug met fouten (blokkeren) en opmerkingen (ter info), en of ze standaard overgeslagen worden.
 */
function verwerk({ tekst, tariefUitLijst, aanpassingen = [], klanten, werktypes, bestaande }) {
  const [kop, ...data] = splitsRegels(tekst);
  if (data.length > 1000) throw new Error('Maximaal 1000 regels per import.');
  const idx = kolommen(kop);
  const cel = (r, v) => (idx[v] == null ? '' : r[idx[v]] || '');
  const aanp = new Map(aanpassingen.map((a) => [Number(a.rij), a]));
  const gezien = new Map();
  const bestaandSet = new Set(bestaande.map((r) => [r.datum, r.van, r.tot, r.klantId].join('|')));

  return data.map((r, i) => {
    const rij = i + 2;
    const a = aanp.get(rij) || {};
    const fouten = [];
    const opmerkingen = [];
    const bronKlant = cel(r, 'klant');
    const bronType = cel(r, 'type');
    let klant = a.klantId ? klanten.find((k) => k.id === a.klantId) : zoekKlant(bronKlant, klanten);
    if (!klant) fouten.push('Klant "' + bronKlant + '" niet gevonden: kies een klant of voeg ze toe in Beheer.');
    else if (!klant.actief) fouten.push('Klant "' + klant.naam + '" is niet actief.');
    let werktype = a.werktypeId ? werktypes.find((w) => w.id === a.werktypeId) : zoekWerktype(bronType, werktypes);
    if (!werktype && !bronType && klant && klant.standaardWerktypeId) {
      werktype = werktypes.find((w) => w.id === klant.standaardWerktypeId);
      if (werktype) opmerkingen.push('Geen type in de lijst: standaardtype van de klant gebruikt.');
    }
    if (!werktype) fouten.push(bronType ? 'Type "' + bronType + '" niet herkend: kies een werktype.' : 'Geen type in de lijst: kies een werktype.');
    const omschrijving = String(a.omschrijving != null ? a.omschrijving : cel(r, 'omschrijving')).trim();
    if (!omschrijving) fouten.push('Omschrijving ontbreekt.');
    const datum = datumIso(cel(r, 'datum'));
    const van = tijd(cel(r, 'van'));
    const tot = tijd(cel(r, 'tot'));
    let reg = null;
    if (klant && werktype && omschrijving) {
      try {
        reg = regels.maakRegistratie({
          klant: { ...klant, actief: true }, werktype: { ...werktype, actief: true },
          invoer: { datum, van, tot, omschrijving, nietFactureren: !jaNee(cel(r, 'factureerbaar'), true) },
        });
      } catch (e) { fouten.push(e.message); }
    } else {
      try { regels.controleerDatum(datum); regels.minutenTussen(van, tot); } catch (e) { fouten.push(e.message); }
    }
    const lijstPrijs = bedragCent(cel(r, 'uurprijs'));
    if (reg && tariefUitLijst) {
      if (lijstPrijs == null) fouten.push('Uurprijs ontbreekt in de lijst.');
      else reg.tariefCent = lijstPrijs;
    } else if (reg && lijstPrijs != null && lijstPrijs !== reg.tariefCent) {
      opmerkingen.push('Uurprijs in de lijst (' + (lijstPrijs / 100).toFixed(2).replace('.', ',') + ') verschilt van het werktype.');
    }
    const gefactureerd = jaNee(cel(r, 'gefactureerd'), false);
    if (reg && gefactureerd) { reg.status = 'gefactureerd'; reg.billitOrderId = 'import'; opmerkingen.push('Al gefactureerd: komt niet meer op een factuur.'); }

    let standaardOverslaan = false;
    const sleutel = [datum, van, tot, klant && klant.id, omschrijving].join('|');
    if (gezien.has(sleutel)) { standaardOverslaan = true; opmerkingen.push('Zelfde als regel ' + gezien.get(sleutel) + ' in de lijst.'); } else gezien.set(sleutel, rij);
    if (klant && bestaandSet.has([datum, van, tot, klant.id].join('|'))) { standaardOverslaan = true; opmerkingen.push('Staat al in de app.'); }
    const overslaan = a.overslaan != null ? !!a.overslaan : standaardOverslaan;

    return {
      rij, overslaan, fouten: overslaan ? [] : fouten, opmerkingen,
      bron: { klant: bronKlant, type: bronType, omschrijving: cel(r, 'omschrijving') },
      datum, van, tot, klantId: klant ? klant.id : '', klantNaam: klant ? klant.naam : '',
      werktypeId: werktype ? werktype.id : '', werktypeNaam: werktype ? werktype.naam : '', omschrijving,
      registratie: reg,
    };
  });
}

module.exports = { verwerk, zoekKlant, zoekWerktype, datumIso };
