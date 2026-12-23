(() => {
  const $ = (id) => document.getElementById(id);
  const melding = $('melding');
  const form = $('fTelefoon');
  const STATUS = { nieuw: 'Nieuw', bezig: 'Bezig', wacht: 'Wacht op klant', klaar: 'Klaar' };
  const CATEGORIE = { m365: 'M365/e-mail', toestel: 'Toestel/printer', netwerk: 'Netwerk', overig: 'Overig' };
  let klanten = [];
  let tickets = [];

  const maak = (tag, eig = {}, ...kinderen) => { const e = Object.assign(document.createElement(tag), eig); e.append(...kinderen); return e; };
  const optie = (value, textContent) => maak('option', { value, textContent });
  const opties = (o) => Object.entries(o).map(([v, t]) => optie(v, t));
  const klantOpties = () => klanten.filter((k) => k.actief).map((k) => optie(k.id, k.naam));
  const tijd = (iso) => new Date(iso).toLocaleString('nl-BE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const fout = (e) => { Api.toonFout(melding, e); melding.scrollIntoView({ behavior: 'smooth' }); };

  async function wijzig(t, velden, tekst) {
    try {
      await Api.post('tickets/' + t.id, velden);
      Api.toonOk(melding, tekst);
    } catch (e) { fout(e); }
    await laadTickets().catch(fout); // ook na een fout: toon wat er echt bewaard is
  }

  function wijzigForm(t) {
    const klant = maak('select', { name: 'klantId', required: true }, optie('', '— kies klant —'), ...klantOpties());
    if (t.klantId && !klanten.some((k) => k.id === t.klantId && k.actief)) klant.append(optie(t.klantId, t.klantNaam));
    klant.value = t.klantId;
    const categorie = maak('select', { name: 'categorie' }, ...opties(CATEGORIE));
    categorie.value = t.categorie;
    const onderwerp = maak('input', { name: 'onderwerp', required: true, maxLength: 300, value: t.onderwerp });
    const f = maak('form', { className: 'stappen' },
      maak('label', {}, 'Klant', klant), maak('label', {}, 'Onderwerp', onderwerp), maak('label', {}, 'Categorie', categorie));
    // De samenvatting van een mail komt van de taak en wordt bij een antwoord vernieuwd; een telefoonnotitie is van jou.
    const notitie = maak('textarea', { rows: 3, maxLength: 2000, value: t.samenvatting });
    if (t.kanaal === 'telefoon') f.append(maak('label', {}, 'Notitie', notitie));
    f.append(maak('button', { className: 'knop', textContent: 'Bewaar' }));
    f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const velden = { klantId: klant.value, onderwerp: onderwerp.value, categorie: categorie.value };
      if (t.kanaal === 'telefoon') velden.samenvatting = notitie.value;
      wijzig(t, velden, 'Ticket bewaard.');
    });
    return maak('details', {}, maak('summary', { textContent: 'Wijzig' }), f);
  }

  function kaart(t) {
    const onbekend = !t.klantId;
    const kop = maak('div', { className: 'factuurkop' }, maak('strong', { textContent: t.onderwerp }));
    if (t.nieuwAntwoord) kop.append(maak('span', { className: 'etiket klaargezet', textContent: 'Nieuw antwoord' }));
    else if (onbekend) kop.append(maak('span', { className: 'etiket controleren', textContent: 'Nakijken' }));
    const meta = [onbekend ? 'Klant onbekend' : t.klantNaam, CATEGORIE[t.categorie], t.kanaal, tijd(t.ontvangen)];
    const status = maak('select', { ariaLabel: 'Status van ' + t.onderwerp }, ...opties(STATUS));
    status.value = t.status;
    status.addEventListener('change', () => wijzig(t, { status: status.value }, 'Status: ' + STATUS[status.value] + '.'));
    const li = maak('li', { className: 'factuur' + (onbekend ? ' onbekend' : '') }, kop, maak('div', { className: 'meta', textContent: meta.join(' · ') }));
    if (t.afzender) li.append(maak('div', { className: 'meta', textContent: t.afzender }));
    if (t.samenvatting) li.append(maak('p', { className: 'samenvatting', textContent: t.samenvatting }));
    li.append(status);
    if (t.mailLink) li.append(maak('a', { className: 'maillink', href: t.mailLink, target: '_blank', rel: 'noopener', textContent: 'Open mail in Outlook' }));
    if (t.uren.length) {
      const totaal = t.uren.reduce((s, u) => s + u.minuten, 0);
      li.append(maak('details', {}, maak('summary', { textContent: 'Uren: ' + Api.duur(totaal) + ' (' + t.uren.length + ')' }),
        ...t.uren.map((u) => maak('div', { className: 'meta', textContent: [new Date(u.datum + 'T00:00').toLocaleDateString('nl-BE') + ' ' + u.van + '–' + u.tot, Api.duur(u.minuten), u.omschrijving].filter(Boolean).join(' · ') }))));
    }
    if (!onbekend) li.append(maak('a', { className: 'maillink', href: '/?ticket=' + encodeURIComponent(t.id), textContent: 'Uren invullen' }));
    li.append(wijzigForm(t));
    return li;
  }

  function teken() {
    const rijen = $('filter').value === 'onbekend' ? tickets.filter((t) => !t.klantId) : tickets;
    $('aantal').textContent = '(' + rijen.length + ')';
    $('lijst').replaceChildren(...(rijen.length ? rijen.map(kaart) : [maak('li', { className: 'leeg', textContent: 'Geen tickets.' })]));
  }

  async function laadTickets() {
    tickets = await Api.get('tickets' + ($('filter').value === 'klaar' ? '?status=klaar' : ''));
    teken();
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const knop = form.querySelector('button');
    knop.disabled = true;
    try {
      const t = await Api.post('tickets', Object.fromEntries(new FormData(form)));
      form.reset();
      Api.toonOk(melding, 'Ticket opgeslagen: ' + t.klantNaam + ', ' + t.onderwerp);
      await laadTickets();
    } catch (e) { fout(e); }
    finally { knop.disabled = false; }
  });
  $('filter').addEventListener('change', () => laadTickets().catch(fout));

  (async () => {
    form.elements.categorie.replaceChildren(optie('', '— kies categorie —'), ...opties(CATEGORIE));
    klanten = (await Api.get('stamdata')).klanten;
    form.elements.klantId.replaceChildren(optie('', '— kies klant —'), ...klantOpties());
    await laadTickets();
  })().catch(fout);
})();
