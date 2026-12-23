// Tickets: mails uit de supportmailbox (via de geplande taak) en telefonische tickets.
const crypto = require('node:crypto');
const { tabel, lijst } = require('./opslag');
const { Fout, strip, haal, tekst } = require('./hulp');
const { zoekKlant, isAdres } = require('./klantmatch');

const PK = 'ticket';
const STATUSSEN = ['nieuw', 'bezig', 'wacht', 'klaar'];
const CATEGORIEEN = ['m365', 'toestel', 'netwerk', 'overig'];
const ONBEKEND = 'onbekend';
const MAX_MAILS = 50;
const POGINGEN = 4;

const uitLijst = (waarde, toegelaten, veld) => {
  if (!toegelaten.includes(waarde)) throw new Fout(400, veld + ' moet een van deze zijn: ' + toegelaten.join(', ') + '.');
  return waarde;
};

async function bestaandeKlant(id) {
  const klant = id && (await haal('klanten', 'klant', String(id)));
  if (!klant) throw new Fout(400, 'Kies een bestaande klant.');
  return klant;
}

function verplichtOnderwerp(v) {
  const onderwerp = tekst(v, 'Onderwerp', 300);
  if (!onderwerp) throw new Fout(400, 'Onderwerp is verplicht.');
  return onderwerp;
}

// ---------- koppeling met uren ----------
// Een registratie kan aan een ticket hangen (keuze van Gwen, nooit automatisch); een ticket kan veel registraties hebben.
async function koppelingVoor(ticketId, klantId) {
  if (!ticketId) return { ticketId: '', ticketOnderwerp: '' };
  const t = await haal('tickets', PK, tekst(ticketId, 'Ticket', 60));
  if (!t) throw new Fout(400, 'Ticket bestaat niet.');
  if (t.klantId !== klantId) throw new Fout(400, 'Dit ticket hoort bij een andere klant.');
  return { ticketId: t.id, ticketOnderwerp: t.onderwerp };
}

async function urenPerTicket() {
  const per = new Map();
  for (const e of await lijst('registraties', "ticketId gt ''")) {
    const u = { id: e.rowKey, datum: e.datum, van: e.van, tot: e.tot, minuten: e.afgerondeMinuten, omschrijving: e.omschrijving };
    per.set(e.ticketId, [...(per.get(e.ticketId) || []), u]);
  }
  for (const uren of per.values()) uren.sort((a, b) => (a.datum + a.van).localeCompare(b.datum + b.van));
  return per;
}

// ---------- scherm (rol eigenaar) ----------
// status: open (standaard), klaar, of keuze = open plus onlangs bijgewerkte klare tickets, om uren aan te koppelen.
const KEUZE_DAGEN = 30;
async function tickets(query) {
  const [ruw, uren] = await Promise.all([lijst('tickets', `PartitionKey eq '${PK}'`), urenPerTicket()]);
  const grens = new Date(Date.now() - KEUZE_DAGEN * 24 * 3600 * 1000).toISOString();
  const hoortErbij = {
    klaar: (t) => t.status === 'klaar',
    keuze: (t) => t.status !== 'klaar' || t.bijgewerkt >= grens,
  }[query.status] || ((t) => t.status !== 'klaar');
  const rijen = ruw.map(strip).filter(hoortErbij).map((t) => ({ ...t, uren: uren.get(t.id) || [] }));
  rijen.sort((a, b) => b.laatsteBericht.localeCompare(a.laatsteBericht));
  return { status: 200, jsonBody: rijen.slice(0, 200) };
}

async function nieuwTelefoonticket(b) {
  const klant = await bestaandeKlant(b.klantId);
  const nu = new Date().toISOString();
  const e = {
    partitionKey: PK, rowKey: crypto.randomUUID(), kanaal: 'telefoon', status: 'nieuw',
    klantId: klant.id, klantNaam: klant.naam,
    onderwerp: verplichtOnderwerp(b.onderwerp),
    samenvatting: tekst(b.samenvatting, 'Notitie', 2000),
    categorie: uitLijst(b.categorie, CATEGORIEEN, 'Categorie'),
    ontvangen: nu, laatsteBericht: nu, bijgewerkt: nu, mailLink: '', afzender: '', nieuwAntwoord: false,
  };
  await tabel('tickets').createEntity(e);
  return { status: 201, jsonBody: strip(e) };
}

// Alleen de meegegeven velden veranderen, zodat een intussen verwerkte mail niet overschreven wordt.
async function wijzigTicket(id, b) {
  if (!(await haal('tickets', PK, id))) throw new Fout(404, 'Ticket niet gevonden.');
  const velden = {};
  if (b.klantId !== undefined) {
    const klant = await bestaandeKlant(b.klantId);
    velden.klantId = klant.id; velden.klantNaam = klant.naam;
  }
  if (b.onderwerp !== undefined) velden.onderwerp = verplichtOnderwerp(b.onderwerp);
  if (b.samenvatting !== undefined) velden.samenvatting = tekst(b.samenvatting, 'Samenvatting', 2000);
  if (b.categorie !== undefined) velden.categorie = uitLijst(b.categorie, CATEGORIEEN, 'Categorie');
  if (b.status !== undefined) { velden.status = uitLijst(b.status, STATUSSEN, 'Status'); velden.nieuwAntwoord = false; }
  if (!Object.keys(velden).length) throw new Fout(400, 'Niets om te wijzigen.');
  await tabel('tickets').updateEntity({ partitionKey: PK, rowKey: id, ...velden, bijgewerkt: new Date().toISOString() }, 'Merge', { etag: '*' });
  return { status: 200, jsonBody: await haal('tickets', PK, id) };
}

// ---------- geplande taak (alleen met TICKET_SLEUTEL) ----------
function leesMail(m) {
  if (!m || typeof m !== 'object') throw new Fout(400, 'Geen geldige mail.');
  const conversatieId = tekst(m.conversatieId, 'conversatieId', 1000);
  if (!conversatieId) throw new Fout(400, 'conversatieId ontbreekt.');
  const afzender = tekst(m.afzender, 'afzender', 320).toLowerCase();
  if (!isAdres(afzender)) throw new Fout(400, 'afzender is geen e-mailadres.');
  const tijd = /^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(String(m.ontvangen)) ? new Date(m.ontvangen) : new Date(NaN);
  if (Number.isNaN(tijd.getTime())) throw new Fout(400, 'ontvangen moet een ISO-tijdstip met tijdzone zijn.');
  const mailLink = tekst(m.mailLink, 'mailLink', 2000);
  if (!/^https:\/\/outlook\.(office|office365|cloud\.microsoft|live)(\.com)?\//.test(mailLink)) throw new Fout(400, 'mailLink moet een Outlook-link zijn.');
  return {
    conversatieId, afzender, mailLink, ontvangen: tijd.toISOString(),
    onderwerp: String(m.onderwerp ?? '').trim().slice(0, 300) || '(geen onderwerp)',
    samenvatting: tekst(m.samenvatting, 'samenvatting', 2000),
    categorie: uitLijst(m.categorie, CATEGORIEEN, 'categorie'),
  };
}

// Een conversatie = een ticket: de sleutel is afgeleid van de conversatie, dus een tweede kan niet ontstaan.
async function verwerkMail(m, klanten) {
  const id = 'mail-' + crypto.createHash('sha256').update(m.conversatieId).digest('hex').slice(0, 40);
  for (let poging = 0; poging < POGINGEN; poging++) {
    const nu = new Date().toISOString();
    let oud = null;
    try { oud = await tabel('tickets').getEntity(PK, id); } catch (e) { if (e.statusCode !== 404) throw e; }
    try {
      if (!oud) {
        const klant = zoekKlant(m.afzender, klanten);
        await tabel('tickets').createEntity({
          partitionKey: PK, rowKey: id, kanaal: 'mail', status: 'nieuw',
          klantId: klant ? klant.id : '', klantNaam: klant ? klant.naam : ONBEKEND,
          onderwerp: m.onderwerp, samenvatting: m.samenvatting, categorie: m.categorie,
          ontvangen: m.ontvangen, laatsteBericht: m.ontvangen, bijgewerkt: nu,
          mailLink: m.mailLink, afzender: m.afzender, nieuwAntwoord: false,
        });
        return { id, resultaat: 'nieuw', klantNaam: klant ? klant.naam : ONBEKEND };
      }
      if (m.ontvangen <= oud.laatsteBericht) return { id, resultaat: 'ongewijzigd', klantNaam: oud.klantNaam };
      // Klant, onderwerp en categorie blijven zoals ze staan: die kan Gwen verbeterd hebben.
      await tabel('tickets').updateEntity({
        partitionKey: PK, rowKey: id, samenvatting: m.samenvatting || oud.samenvatting, laatsteBericht: m.ontvangen,
        mailLink: m.mailLink, bijgewerkt: nu, nieuwAntwoord: true, status: oud.status === 'nieuw' ? 'nieuw' : 'bezig',
      }, 'Merge', { etag: oud.etag });
      return { id, resultaat: 'bijgewerkt', klantNaam: oud.klantNaam };
    } catch (e) {
      if (e.statusCode !== 409 && e.statusCode !== 412) throw e; // intussen aangemaakt of gewijzigd: opnieuw lezen
    }
  }
  throw new Fout(409, 'Ticket werd tegelijk gewijzigd, probeer opnieuw.');
}

async function verwerkMails(b) {
  const mails = b && b.mails;
  if (!Array.isArray(mails) || !mails.length || mails.length > MAX_MAILS) throw new Fout(400, 'Verwacht {"mails": [...]} met 1 tot ' + MAX_MAILS + ' mails.');
  const klanten = (await lijst('klanten')).map(strip);
  const resultaten = new Array(mails.length);
  const geldig = [];
  mails.forEach((ruw, i) => {
    try { geldig.push({ i, mail: leesMail(ruw) }); } catch (e) {
      if (!(e instanceof Fout)) throw e;
      resultaten[i] = { resultaat: 'fout', fout: e.message };
    }
  });
  // Oudste eerst, zodat het eerste bericht van een conversatie het ticket maakt.
  geldig.sort((x, y) => x.mail.ontvangen.localeCompare(y.mail.ontvangen));
  for (const { i, mail } of geldig) {
    try { resultaten[i] = await verwerkMail(mail, klanten); } catch (e) {
      if (!(e instanceof Fout)) throw e;
      resultaten[i] = { resultaat: 'fout', fout: e.message };
    }
  }
  return { status: resultaten.some((r) => r.resultaat === 'fout') ? 207 : 200, jsonBody: { resultaten } };
}

module.exports = { koppelingVoor, tickets, nieuwTelefoonticket, wijzigTicket, verwerkMails, STATUSSEN, CATEGORIEEN };
