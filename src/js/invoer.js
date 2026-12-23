(() => {
  const $ = (id) => document.getElementById(id);
  const melding = $('melding');
  const el = {
    form: $('invoer'), klant: $('klant'), datum: $('datum'), van: $('van'), tot: $('tot'),
    werktype: $('werktype'), omschrijving: $('omschrijving'), lijst: $('omschrijvingen'), chips: $('snelkeuze'),
    bewaar: $('bewaar'), nietFactureren: $('nietFactureren'), voorbeeld: $('voorbeeld'), opslaan: $('opslaan'),
    ticket: $('ticket'), ticketVeld: $('ticketVeld'), recent: $('recent'), maandlabel: $('maandlabel'),
  };
  let data = { klanten: [], werktypes: [], omschrijvingen: [] };
  let recent = [];
  let tickets = [];
  let bewaarAangeraakt = false;

  const opslag = {
    lees(k) { try { return localStorage.getItem(k); } catch { return null; } },
    schrijf(k, v) { try { localStorage.setItem(k, v); } catch { /* alleen gemak */ } },
  };
  const vandaag = () => new Date().toLocaleDateString('sv-SE');
  const nuAfgerond = () => {
    const d = new Date(); const m = Math.floor(d.getMinutes() / 5) * 5;
    return String(d.getHours()).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  };
  const optie = (waarde, tekst) => { const o = document.createElement('option'); o.value = waarde; o.textContent = tekst; return o; };
  const klantVan = (id) => data.klanten.find((k) => k.id === id);
  const werktypeVan = (id) => data.werktypes.find((w) => w.id === id);

  // Bij openen is er bewust geen klant gekozen: je kiest altijd zelf.
  function vulKeuzes() {
    el.klant.replaceChildren(optie('', '— kies klant —'),
      ...data.klanten.filter((k) => k.actief).map((k) => optie(k.id, k.naam)));
    el.werktype.replaceChildren(optie('', '— kies werktype —'),
      ...data.werktypes.filter((w) => w.actief).map((w) => optie(w.id, w.naam + ' · ' + Api.euro(w.tariefCent))));
    el.klant.value = '';
    klantGekozen();
  }

  // Tickets van de gekozen klant; nooit vooraf gekozen, behalve als je zelf vanuit een ticket komt.
  function vulTickets(gekozen = '') {
    const passend = tickets.filter((t) => t.klantId && t.klantId === el.klant.value);
    const datum = (t) => new Date(t.ontvangen).toLocaleDateString('nl-BE', { day: '2-digit', month: '2-digit' });
    el.ticket.replaceChildren(optie('', '— geen ticket —'),
      ...passend.map((t) => optie(t.id, t.onderwerp + ' · ' + datum(t) + (t.status === 'klaar' ? ' (klaar)' : ''))));
    el.ticket.value = passend.some((t) => t.id === gekozen) ? gekozen : '';
    el.ticketVeld.hidden = !passend.length;
  }

  function klantGekozen() {
    vulTickets();
    if (!el.klant.value) {
      el.werktype.value = '';
    } else {
      const k = klantVan(el.klant.value);
      const voorstel = Rekenregels.voorgesteldWerktype(k);
      const laatsteType = opslag.lees('laatsteType:' + el.klant.value);
      const kandidaat = [voorstel, laatsteType].find((id) => id && werktypeVan(id)?.actief);
      if (kandidaat) el.werktype.value = kandidaat;
    }
    vulOmschrijvingen();
  }

  function passendeOmschrijvingen() {
    const k = el.klant.value, w = el.werktype.value;
    return data.omschrijvingen
      .filter((o) => (!o.werktypeId || o.werktypeId === w) && (!o.klantId || o.klantId === k))
      .sort((a, b) => (b.klantId === k) - (a.klantId === k) || (b.werktypeId === w) - (a.werktypeId === w));
  }

  function vulOmschrijvingen() {
    const passend = passendeOmschrijvingen();
    el.lijst.replaceChildren(...passend.map((o) => optie(o.tekst, '')));
    el.chips.replaceChildren(...passend.slice(0, 6).map((o) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = o.tekst;
      b.addEventListener('click', () => { el.omschrijving.value = o.tekst; omschrijvingGewijzigd(); });
      return b;
    }));
    omschrijvingGewijzigd();
  }

  function omschrijvingGewijzigd() {
    if (!bewaarAangeraakt) {
      const t = el.omschrijving.value.trim();
      el.bewaar.checked = !!t && !data.omschrijvingen.some((o) => o.tekst === t);
    }
    voorbeeld();
  }

  function voorbeeld() {
    const w = werktypeVan(el.werktype.value);
    try {
      const gewerkt = Rekenregels.minutenTussen(el.van.value, el.tot.value);
      const af = Rekenregels.rondAf(gewerkt);
      const bedrag = el.nietFactureren.checked ? 'niet gefactureerd' : (w ? Api.euro(Rekenregels.bedragCent(af, w.tariefCent)) : '');
      el.voorbeeld.textContent = Api.duur(gewerkt) + ' gewerkt → ' + Api.duur(af) + ' aangerekend' + (bedrag ? ' · ' + bedrag : '');
    } catch (e) {
      el.voorbeeld.textContent = el.van.value && el.tot.value ? e.message : '';
    }
  }

  function standaardTijden() {
    el.datum.value = vandaag();
    const vandaagRegs = recent.filter((r) => r.datum === el.datum.value).sort((a, b) => b.tot.localeCompare(a.tot));
    el.van.value = vandaagRegs[0]?.tot || '';
    el.tot.value = nuAfgerond();
  }

  function toonRecent() {
    el.maandlabel.textContent = new Date().toLocaleDateString('nl-BE', { month: 'long', year: 'numeric' });
    if (!recent.length) {
      const li = document.createElement('li'); li.className = 'leeg'; li.textContent = 'Nog niets deze maand.';
      el.recent.replaceChildren(li); return;
    }
    el.recent.replaceChildren(...recent.slice(0, 25).map((r) => {
      const li = document.createElement('li');
      const links = document.createElement('div');
      const titel = document.createElement('div');
      titel.textContent = r.klantNaam + ' · ' + Api.duur(r.afgerondeMinuten);
      if (!r.factureerbaar) { const s = document.createElement('span'); s.className = 'gratis'; s.textContent = 'gratis'; titel.append(s); }
      const meta = document.createElement('div'); meta.className = 'meta';
      meta.textContent = new Date(r.datum + 'T00:00').toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short' }) +
        ' ' + r.van + '–' + r.tot + ' · ' + [r.werktypeNaam, r.omschrijving].filter(Boolean).join(' · ');
      links.append(titel, meta);
      li.append(links);
      if (r.ticketId) { const t = document.createElement('div'); t.className = 'meta'; t.textContent = 'Ticket: ' + r.ticketOnderwerp; links.append(t); }
      if (r.status === 'open') {
        const weg = document.createElement('button'); weg.type = 'button'; weg.textContent = 'Wis';
        weg.addEventListener('click', () => wis(r));
        li.append(weg);
      }
      return li;
    }));
  }

  async function wis(r) {
    if (!confirm('Registratie wissen?\n' + r.klantNaam + ', ' + r.datum + ' ' + r.van + '–' + r.tot)) return;
    try {
      await Api.del('registraties/' + r.maand + '/' + r.id);
      recent = recent.filter((x) => x.id !== r.id);
      toonRecent();
      Api.toonOk(melding, 'Gewist.');
    } catch (e) { Api.toonFout(melding, e); }
  }

  el.klant.addEventListener('change', klantGekozen);
  el.werktype.addEventListener('change', vulOmschrijvingen);
  el.omschrijving.addEventListener('input', omschrijvingGewijzigd);
  el.bewaar.addEventListener('change', () => { bewaarAangeraakt = true; });
  for (const i of [el.van, el.tot, el.nietFactureren]) i.addEventListener('input', voorbeeld);
  for (const i of [el.van, el.tot, el.nietFactureren]) i.addEventListener('change', voorbeeld);

  el.form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    el.opslaan.disabled = true;
    try {
      const reg = await Api.post('registraties', {
        ticketId: el.ticket.value,
        klantId: el.klant.value, werktypeId: el.werktype.value, datum: el.datum.value,
        van: el.van.value, tot: el.tot.value, omschrijving: el.omschrijving.value,
        nietFactureren: el.nietFactureren.checked, bewaarOmschrijving: el.bewaar.checked,
      });
      opslag.schrijf('laatsteType:' + reg.klantId, reg.werktypeId);
      Api.toonOk(melding, 'Opgeslagen: ' + reg.klantNaam + ', ' + Api.duur(reg.afgerondeMinuten) +
        (reg.factureerbaar ? ' → ' + Api.euro(reg.bedragCent) : ' (niet factureren)'));
      if (reg.maand === new Date().toLocaleDateString('sv-SE').slice(0, 7)) recent.unshift(reg);
      recent.sort((a, b) => (b.datum + b.van).localeCompare(a.datum + a.van));
      toonRecent();
      if (el.bewaar.checked) data = await Api.get('stamdata');
      el.omschrijving.value = ''; el.nietFactureren.checked = false; bewaarAangeraakt = false;
      el.ticket.value = '';
      el.van.value = reg.tot; el.tot.value = nuAfgerond();
      vulOmschrijvingen();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      Api.toonFout(melding, e);
    } finally {
      el.opslaan.disabled = false;
    }
  });

  (async () => {
    try {
      const maand = vandaag().slice(0, 7);
      [data, recent, tickets] = await Promise.all([
        Api.get('stamdata'), Api.get('registraties?maand=' + maand), Api.get('tickets?status=keuze'),
      ]);
      vulKeuzes();
      const vanTicket = tickets.find((t) => t.klantId && t.id === new URLSearchParams(location.search).get('ticket'));
      if (vanTicket && klantVan(vanTicket.klantId)?.actief) {
        el.klant.value = vanTicket.klantId; klantGekozen(); vulTickets(vanTicket.id);
      }
      standaardTijden();
      toonRecent();
      voorbeeld();
    } catch (e) { Api.toonFout(melding, e); }
  })();
})();
