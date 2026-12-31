(() => {
  const $ = (id) => document.getElementById(id);
  const melding = $('melding');
  const el = (tag, tekst, cls) => { const e = document.createElement(tag); if (tekst != null) e.textContent = tekst; if (cls) e.className = cls; return e; };
  const knop = (tekst, actie) => { const b = el('button', tekst); b.type = 'button'; b.addEventListener('click', actie); return b; };
  const uren = (n) => new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 2 }).format(n) + ' u';
  const datumKort = (iso) => new Date(iso + 'T00:00').toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short' });
  const STATUS = {
    klaargezet: 'klaargezet', gefactureerd: 'gefactureerd', geannuleerd: 'geannuleerd', open: 'open',
    inBillit: 'in Billit', controleren: 'nakijken', verzenden: 'bezig',
  };

  let overzicht = null;
  let gekozenKlant = '';

  const isAlles = () => $('maand').value === 'alles';

  const RANG = ['1ste', '2de', '3de', '4de'];
  const periodeLabel = () => $('maand').selectedOptions[0].textContent;

  // Gewone keuzelijst (werkt in elke browser): deze maand en 12 maanden terug,
  // dit kwartaal en 4 kwartalen terug, plus "alle maanden".
  function vulMaanden() {
    const maanden = el('optgroup'); maanden.label = 'Maand';
    const d = new Date(); d.setDate(1);
    for (let i = 0; i <= 12; i++) {
      const o = el('option', d.toLocaleDateString('nl-BE', { month: 'long', year: 'numeric' }));
      o.value = d.toLocaleDateString('sv-SE').slice(0, 7);
      maanden.append(o);
      d.setMonth(d.getMonth() - 1);
    }
    const kwartalen = el('optgroup'); kwartalen.label = 'Kwartaal';
    const nu = new Date();
    let jaar = nu.getFullYear(); let k = Math.floor(nu.getMonth() / 3) + 1;
    for (let i = 0; i <= 4; i++) {
      const o = el('option', RANG[k - 1] + ' kwartaal ' + jaar); o.value = jaar + '-Q' + k;
      kwartalen.append(o);
      k -= 1; if (!k) { k = 4; jaar -= 1; }
    }
    const alle = el('option', 'Alle maanden'); alle.value = 'alles';
    $('maand').replaceChildren(maanden, kwartalen, alle);
    $('maand').value = maanden.firstChild.value;
  }

  async function vulKlanten() {
    const stam = await Api.get('stamdata');
    const sel = $('klantKeuze');
    const alle = el('option', 'Alle klanten'); alle.value = '';
    sel.replaceChildren(alle, ...stam.klanten.map((k) => { const o = el('option', k.naam + (k.actief ? '' : ' (inactief)')); o.value = k.id; return o; }));
  }

  function leeg(ul, tekst) { ul.replaceChildren(el('li', tekst, 'leeg')); }

  function toonKlanten() {
    const ul = $('lKlanten');
    $('maandlabel').textContent = isAlles() ? 'alle maanden' : overzicht.titel.replace('Werkuren ', '');
    const t = overzicht.totaal;
    $('totaal').textContent = t && t.minuten
      ? 'Totaal: ' + uren(t.minuten / 60) + ' · ' + Api.euro(t.exclCent) + ' excl. btw (' + Api.euro(t.inclCent) + ' incl.) bij ' + t.klanten + (t.klanten === 1 ? ' klant' : ' klanten')
      : 'Niets openstaand.';
    const rijen = overzicht.klanten.filter((k) => k.openFactureerbaar || (!isAlles() && (k.klaargezet || k.gefactureerd || k.nietFactureerbaar)));
    if (!rijen.length) return leeg(ul, isAlles() ? 'Geen openstaande uren.' : 'Geen uren in deze periode.');
    ul.replaceChildren(...rijen.map((k) => {
      const li = el('li');
      const links = el('div');
      const titel = el('div', k.klantNaam + (k.openFactureerbaar ? ' · ' + Api.euro(k.totalen.exclCent) : ''));
      const delen = [];
      if (k.openFactureerbaar) delen.push(k.openFactureerbaar + ' open');
      if (k.klaargezet) delen.push(k.klaargezet + ' klaargezet');
      if (k.gefactureerd) delen.push(k.gefactureerd + ' gefactureerd');
      if (k.nietFactureerbaar) delen.push(k.nietFactureerbaar + ' gratis');
      if (k.facturatie === 'kwartaal') delen.push('per kwartaal');
      if (!k.billitPartyId) delen.push('geen Billit-ID');
      links.append(titel, el('div', delen.join(' · '), 'meta'));
      li.append(links, knop('Bekijk', () => { $('klantKeuze').value = k.klantId; kiesKlant(k.klantId); }));
      return li;
    }));
  }

  async function kiesKlant(klantId) {
    gekozenKlant = klantId;
    try {
      const d = await Api.get('facturatie?maand=' + $('maand').value + '&klantId=' + encodeURIComponent(klantId));
      toonDetail(d.klanten[0] || { klantNaam: $('klantKeuze').selectedOptions[0].textContent, regels: [], registraties: [], totalen: {}, openFactureerbaar: 0 });
      $('detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { Api.toonFout(melding, e); }
  }

  function toonDetail(k) {
    const sec = $('detail');
    if (!k) { sec.hidden = true; return; }
    sec.hidden = false;
    $('dTitel').textContent = k.klantNaam;
    const tabel = $('dRegels');
    const kop = el('tr'); for (const t of ['Werktype', 'Aantal', 'Prijs', 'Bedrag']) kop.append(el('th', t));
    tabel.replaceChildren(kop, ...k.regels.map((r) => {
      const tr = el('tr');
      tr.append(el('td', r.werktypeNaam), el('td', uren(r.uren)), el('td', Api.euro(r.tariefCent)), el('td', Api.euro(r.bedragCent)));
      return tr;
    }));
    tabel.hidden = !k.regels.length;
    $('dTotaal').textContent = k.regels.length
      ? 'Excl. btw ' + Api.euro(k.totalen.exclCent) + ' · btw 21% ' + Api.euro(k.totalen.btwCent) + ' · incl. ' + Api.euro(k.totalen.inclCent)
      : 'Geen open factureerbare uren.';
    $('dRegs').replaceChildren(...k.registraties.map((r) => {
      const li = el('li');
      const links = el('div');
      const datum = isAlles() ? new Date(r.datum + 'T00:00').toLocaleDateString('nl-BE') : datumKort(r.datum);
      const t = el('div', datum + ' ' + r.van + '–' + r.tot + ' · ' + Api.duur(r.afgerondeMinuten));
      if (!r.factureerbaar) t.append(el('span', 'gratis', 'gratis'));
      links.append(t, el('div', [r.werktypeNaam, r.omschrijving].filter(Boolean).join(' · '), 'meta'));
      const rechts = el('div', null, 'knoppen');
      if (r.status === 'open') {
        const w = el('a', 'Wijzig', 'knopklein');
        w.href = '/?wijzig=' + encodeURIComponent(r.maand) + '/' + encodeURIComponent(r.id) + '&terug=facturen';
        const wis = knop('Wis', async () => {
          if (!confirm('Registratie wissen?\n' + new Date(r.datum + 'T00:00').toLocaleDateString('nl-BE') + ' ' + r.van + '–' + r.tot)) return;
          try { await Api.del('registraties/' + r.maand + '/' + r.id); await laad(); Api.toonOk(melding, 'Gewist.'); }
          catch (e) { Api.toonFout(melding, e); }
        });
        rechts.append(w, wis);
      } else {
        rechts.append(el('span', STATUS[r.status] || r.status, 'etiket ' + r.status));
      }
      li.append(links, rechts);
      return li;
    }));
    $('klaarzetten').hidden = !k.openFactureerbaar || isAlles();
  }

  function toonFacturen() {
    const ul = $('lFacturen');
    if (!overzicht.facturen.length) return leeg(ul, 'Nog geen facturen voor deze periode.');
    ul.replaceChildren(...overzicht.facturen.map((f) => {
      const li = el('li', null, 'factuur');
      const kop = el('div', null, 'factuurkop');
      const links = el('div');
      links.append(el('div', f.klantNaam + ' · ' + Api.euro(f.exclCent) + ' excl.'),
        el('div', f.titel + ' · ' + f.aantalRegistraties + ' registraties' + (f.billitReferentie ? ' · Billit ' + f.billitReferentie : ''), 'meta'));
      kop.append(links, el('span', STATUS[f.status] || f.status, 'etiket ' + f.status));
      li.append(kop);
      if (f.laatsteFout && f.status !== 'inBillit' && f.status !== 'gefactureerd') li.append(el('div', f.laatsteFout, 'melding'));
      if (f.status === 'klaargezet') li.append(stappen(f));
      else if (f.status === 'controleren') li.append(nakijken(f));
      else if (f.status === 'inBillit') li.append(inBillit(f));
      else if (f.status === 'gefactureerd') li.append(pdfLink(f));
      return li;
    }));
  }

  // Als geïnstalleerde app (iPhone/iPad, Windows) is er geen terugknop: de pdf opent dan in een venster
  // binnen de pagina, met Sluiten en Delen/opslaan. In een gewone browser: nieuw tabblad.
  const alsApp = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  function pdfLink(f) {
    const a = el('a', 'Pdf-bijlage', 'knop tweede link');
    a.href = '/api/facturen/' + f.maand + '/' + f.id + '/pdf';
    a.target = '_blank'; a.rel = 'noopener';
    a.addEventListener('click', (ev) => {
      if (!alsApp()) return;
      ev.preventDefault();
      toonPdf(a.href, f).catch((e) => Api.toonFout(melding, e));
    });
    return a;
  }

  async function toonPdf(url, f) {
    const res = await fetch(url, { credentials: 'same-origin', redirect: 'manual' });
    if (!res.ok) throw new Error(res.type === 'opaqueredirect' ? 'Je sessie is verlopen. Herlaad de pagina.' : 'Pdf kon niet geladen worden (' + res.status + ').');
    const blob = await res.blob();
    const naam = ((/filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '') || [])[1]) || 'Bijlage.pdf';
    const blobUrl = URL.createObjectURL(blob);
    const venster = el('div', null, 'pdfvenster');
    const balk = el('div', null, 'pdfbalk');
    const sluit = knop('Sluiten', () => { venster.remove(); URL.revokeObjectURL(blobUrl); document.body.classList.remove('geenscroll'); });
    sluit.className = 'knop';
    balk.append(el('span', f.klantNaam), sluit);
    const bestand = new File([blob], naam, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [bestand] })) {
      const deel = knop('Delen / opslaan', () => navigator.share({ files: [bestand], title: naam }).catch(() => {}));
      deel.className = 'knop tweede';
      balk.insertBefore(deel, sluit);
    } else {
      const dl = el('a', 'Opslaan', 'knop tweede link'); dl.href = blobUrl; dl.download = naam;
      balk.insertBefore(dl, sluit);
    }
    const frame = el('iframe'); frame.src = blobUrl; frame.title = naam;
    venster.append(balk, frame);
    document.body.append(venster);
    document.body.classList.add('geenscroll');
  }

  function inBillit(f) {
    const blok = el('div', null, 'stappen');
    blok.append(el('p', 'Concept staat in Billit' + (f.billitOmgeving === 'sandbox' ? ' (sandbox)' : '') +
      ' met de pdf als bijlage. Kijk het na en verstuur het in Billit.', 'voorbeeld'), pdfLink(f));
    const annuleer = knop('Annuleer (uren weer open)', () => actie(f, 'annuleer', {},
      'Verwijder eerst het concept in Billit. Daarna de factuur hier annuleren? De uren komen weer open te staan.'));
    annuleer.className = 'knop tweede';
    blok.append(annuleer);
    return blok;
  }

  function nakijken(f) {
    const blok = el('div', null, 'stappen');
    const ref = el('input'); ref.placeholder = 'Factuurnummer uit Billit'; ref.maxLength = 60;
    const ok = knop('Markeer als gefactureerd', () => actie(f, 'gefactureerd', { billitReferentie: ref.value }, null));
    ok.className = 'knop';
    const annuleer = knop('Annuleer (uren weer open)', () => actie(f, 'annuleer', {}, 'Factuur annuleren? De uren komen weer open te staan.'));
    annuleer.className = 'knop tweede';
    blok.append(el('label', 'Bestaat de factuur in Billit? Vul dan het nummer in. Zo niet: annuleer en zet opnieuw klaar.'), ref, ok, annuleer, pdfLink(f));
    return blok;
  }

  function stappen(f) {
    const api = overzicht.billit && overzicht.billit.ingesteld;
    const wrap = el('div');
    if (api) {
      const blokApi = el('div', null, 'stappen');
      const stuur = knop('Maak concept in Billit (met pdf)', () => actie(f, 'billit', {}, null));
      stuur.className = 'knop';
      const annuleer = knop('Annuleer (uren weer open)', () => actie(f, 'annuleer', {}, 'Factuur annuleren? De uren komen weer open te staan.'));
      annuleer.className = 'knop tweede';
      blokApi.append(stuur, pdfLink(f), annuleer);
      wrap.append(blokApi);
    }
    const blok = el('div', null, 'stappen');
    if (api) { const d = el('details'); d.append(el('summary', 'Zonder API (via Claude)'), blok); wrap.append(d); } else wrap.append(blok);
    const opdracht = el('textarea'); opdracht.readOnly = true; opdracht.rows = 8; opdracht.placeholder = 'Opdracht laden…';
    Api.get('facturen/' + f.maand + '/' + f.id).then((d) => { opdracht.value = d.opdracht; }).catch((e) => Api.toonFout(melding, e));
    const kopieer = knop('Kopieer opdracht voor Claude', async () => {
      try { await navigator.clipboard.writeText(opdracht.value); Api.toonOk(melding, 'Gekopieerd. Plak het in Claude om het concept in Billit te maken.'); }
      catch { opdracht.select(); Api.toonOk(melding, 'Selecteer en kopieer de tekst zelf.'); }
    });
    kopieer.className = 'knop';
    const ref = el('input'); ref.placeholder = 'Factuurnummer of referentie uit Billit'; ref.maxLength = 60;
    const gefactureerd = knop('Markeer als gefactureerd', () => actie(f, 'gefactureerd', { billitReferentie: ref.value }, null));
    gefactureerd.className = 'knop';
    const annuleer = knop('Annuleer (uren weer open)', () => actie(f, 'annuleer', {}, 'Factuur annuleren? De uren komen weer open te staan.'));
    annuleer.className = 'knop tweede';
    blok.append(el('label', '1. Opdracht voor de Billit-connector'), opdracht, kopieer,
      el('label', '2. Pdf-bijlage koppelen aan het concept in Billit'), pdfLink(f),
      el('label', '3. Na nakijken in Billit'), ref, gefactureerd);
    if (!api) blok.append(annuleer);
    return wrap;
  }

  async function actie(f, soort, body, vraag) {
    if (vraag && !confirm(vraag)) return;
    try {
      await Api.post('facturen/' + f.maand + '/' + f.id + '/' + soort, body);
      await laad();
      Api.toonOk(melding, { annuleer: 'Geannuleerd: de uren staan weer open.', billit: 'Concept staat in Billit. Kijk het na en verstuur het daar.' }[soort] || 'Gefactureerd.');
    } catch (e) { Api.toonFout(melding, e); }
    melding.scrollIntoView({ behavior: 'smooth' });
  }

  async function laad() {
    const maand = $('maand').value;
    $('csvMaand').href = '/api/export?maand=' + maand;
    $('csvMaand').textContent = isAlles() ? 'CSV alle maanden' : 'CSV ' + periodeLabel();
    $('csvAlles').hidden = isAlles();
    overzicht = await Api.get('facturatie?maand=' + maand);
    toonKlanten();
    $('factuurBlok').hidden = isAlles();
    if (!isAlles()) toonFacturen();
    $('run').textContent = 'Run: alle klanten van ' + periodeLabel() + ' naar Billit';
    $('factuurKop').textContent = 'Facturen ' + periodeLabel();
    toonBillit();
    if (gekozenKlant) await kiesKlant(gekozenKlant); else toonDetail(null);
  }

  function toonBillit() {
    const b = overzicht.billit || {};
    $('billitStatus').textContent = b.ingesteld
      ? 'Billit-API: ' + (b.sandbox ? 'sandbox (testomgeving)' : 'productie') + '.'
      : 'Billit-API is nog niet ingesteld: gebruik de stappen via Claude.';
    $('run').hidden = !b.ingesteld || isAlles();
    const runs = overzicht.runs || [];
    $('runsBlok').hidden = !runs.length;
    $('lRuns').replaceChildren(...runs.map((r) => {
      const li = el('li');
      const links = el('div');
      links.append(el('div', new Date(r.id.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d+)Z$/, 'T$1:$2:$3.$4Z')).toLocaleString('nl-BE') + ' · ' + r.bron),
        el('div', r.aantalOk + ' gelukt, ' + r.aantalFout + ' mislukt' +
          (r.resultaat.filter((x) => !x.ok).map((x) => ' · ' + x.klantNaam + ': ' + x.fout).join('')) +
          (r.overgeslagen && r.overgeslagen.length ? ' · per kwartaal, overgeslagen: ' + r.overgeslagen.join(', ') : ''), 'meta'));
      li.append(links);
      return li;
    }));
  }

  $('run').addEventListener('click', async () => {
    const maand = $('maand').value;
    const extra = maand.includes('-Q') ? '' : '\nKlanten die per kwartaal gefactureerd worden, worden overgeslagen.';
    if (!confirm('Voor alle klanten met open uren in ' + periodeLabel() + ' een concept in Billit maken?' + extra)) return;
    const b = $('run'); b.disabled = true;
    try {
      const r = await Api.post('facturatie/run', { maand });
      await laad();
      const tekst = r.aantalOk + ' concept(en) in Billit, ' + r.aantalFout + ' mislukt.' +
        (r.overgeslagen && r.overgeslagen.length ? ' Per kwartaal, overgeslagen: ' + r.overgeslagen.join(', ') + '.' : '');
      if (r.aantalFout) Api.toonFout(melding, new Error(tekst + ' ' + r.resultaat.filter((x) => !x.ok).map((x) => x.klantNaam + ': ' + x.fout).join(' · ')));
      else Api.toonOk(melding, r.resultaat.length || (r.overgeslagen && r.overgeslagen.length) ? tekst : 'Geen open uren in deze periode.');
    } catch (e) { Api.toonFout(melding, e); }
    finally { b.disabled = false; melding.scrollIntoView({ behavior: 'smooth' }); }
  });

  $('klaarzetten').addEventListener('click', async () => {
    const b = $('klaarzetten'); b.disabled = true;
    try {
      await Api.post('facturen', { maand: $('maand').value, klantId: gekozenKlant });
      await laad();
      Api.toonOk(melding, 'Factuur klaargezet. Volg de stappen onder "' + $('factuurKop').textContent + '".');
      $('lFacturen').scrollIntoView({ behavior: 'smooth' });
    } catch (e) { Api.toonFout(melding, e); melding.scrollIntoView({ behavior: 'smooth' }); }
    finally { b.disabled = false; }
  });
  $('maand').addEventListener('change', () => { laad().catch((e) => Api.toonFout(melding, e)); });
  $('klantKeuze').addEventListener('change', () => {
    gekozenKlant = $('klantKeuze').value;
    if (gekozenKlant) kiesKlant(gekozenKlant); else toonDetail(null);
  });
  $('fMaand').addEventListener('submit', (ev) => ev.preventDefault());

  vulMaanden();
  Promise.all([vulKlanten(), laad()]).catch((e) => Api.toonFout(melding, e));
})();
