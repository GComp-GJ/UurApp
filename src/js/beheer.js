(() => {
  const melding = document.getElementById('melding');
  let data = { klanten: [], werktypes: [], omschrijvingen: [] };
  const optie = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; };
  const naamVan = (lijst, id) => (lijst.find((x) => x.id === id) || {}).naam || '';

  const soorten = {
    klanten: {
      form: 'fKlant', lijst: 'lKlant',
      titel: (k) => k.naam + (k.actief ? '' : ' (inactief)'),
      meta: (k) => [naamVan(data.werktypes, k.standaardWerktypeId) || 'geen standaardtype', k.btwNummer, k.mailAdressen].filter(Boolean).join(' · '),
      naarForm: (k) => ({ ...k }),
    },
    werktypes: {
      form: 'fWerktype', lijst: 'lWerktype',
      titel: (w) => w.naam + (w.actief ? '' : ' (inactief)'),
      meta: (w) => Api.euro(w.tariefCent) + ' per uur',
      naarForm: (w) => ({ ...w, tarief: (w.tariefCent / 100).toFixed(2) }),
    },
    omschrijvingen: {
      form: 'fOmschrijving', lijst: 'lOmschrijving',
      titel: (o) => o.tekst,
      meta: (o) => [naamVan(data.werktypes, o.werktypeId) || 'alle werktypes', naamVan(data.klanten, o.klantId) || 'alle klanten'].join(' · '),
      naarForm: (o) => ({ ...o }),
      wisbaar: true,
    },
  };

  function vulForm(form, waarden) {
    for (const veld of form.elements) {
      if (!veld.name) continue;
      if (veld.type === 'checkbox') veld.checked = waarden[veld.name] !== false;
      else veld.value = waarden[veld.name] ?? '';
    }
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function leesForm(form) {
    const uit = {};
    for (const veld of form.elements) {
      if (!veld.name) continue;
      uit[veld.name] = veld.type === 'checkbox' ? veld.checked : veld.value;
    }
    if (!uit.id) delete uit.id;
    return uit;
  }

  function teken() {
    const typeOpties = (leeg) => [optie('', leeg), ...data.werktypes.filter((w) => w.actief).map((w) => optie(w.id, w.naam))];
    document.querySelector('#fKlant [name=standaardWerktypeId]').replaceChildren(...typeOpties('— geen —'));
    document.querySelector('#fOmschrijving [name=werktypeId]').replaceChildren(...typeOpties('— alle werktypes —'));
    document.querySelector('#fOmschrijving [name=klantId]').replaceChildren(optie('', '— alle klanten —'),
      ...data.klanten.filter((k) => k.actief).map((k) => optie(k.id, k.naam)));

    for (const [soort, s] of Object.entries(soorten)) {
      const ul = document.getElementById(s.lijst);
      const rijen = data[soort];
      if (!rijen.length) { const li = document.createElement('li'); li.className = 'leeg'; li.textContent = 'Nog niets.'; ul.replaceChildren(li); continue; }
      ul.replaceChildren(...rijen.map((rij) => {
        const li = document.createElement('li');
        const links = document.createElement('div');
        const t = document.createElement('div'); t.textContent = s.titel(rij);
        const m = document.createElement('div'); m.className = 'meta'; m.textContent = s.meta(rij);
        links.append(t, m);
        const knoppen = document.createElement('div');
        const wijzig = document.createElement('button'); wijzig.type = 'button'; wijzig.textContent = 'Wijzig';
        wijzig.addEventListener('click', () => vulForm(document.getElementById(s.form), s.naarForm(rij)));
        knoppen.append(wijzig);
        if (s.wisbaar) {
          const wis = document.createElement('button'); wis.type = 'button'; wis.textContent = 'Wis'; wis.style.marginLeft = '6px';
          wis.addEventListener('click', async () => {
            if (!confirm('Omschrijving wissen?\n' + rij.tekst)) return;
            try { await Api.del(soort + '/' + rij.id); await laad(); Api.toonOk(melding, 'Gewist.'); } catch (e) { Api.toonFout(melding, e); }
          });
          knoppen.append(wis);
        }
        li.append(links, knoppen);
        return li;
      }));
    }
  }

  async function laad() { data = await Api.get('stamdata'); teken(); }

  for (const [soort, s] of Object.entries(soorten)) {
    const form = document.getElementById(s.form);
    form.addEventListener('reset', () => setTimeout(() => { form.elements.id.value = ''; }));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const r = await Api.post(soort, leesForm(form));
        form.reset();
        await laad();
        Api.toonOk(melding, 'Bewaard: ' + s.titel(r));
        melding.scrollIntoView({ behavior: 'smooth' });
      } catch (e) { Api.toonFout(melding, e); melding.scrollIntoView({ behavior: 'smooth' }); }
    });
  }

  const fImport = document.getElementById('fImport');
  fImport.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const knop = fImport.querySelector('button');
    knop.disabled = true;
    try {
      const bestand = fImport.elements.bestand.files[0];
      if (!bestand) throw new Error('Kies eerst een bestand.');
      let inhoud;
      try { inhoud = JSON.parse(await bestand.text()); } catch { throw new Error('Dit bestand is geen geldige JSON.'); }
      const r = await Api.post('klanten/import', inhoud);
      fImport.reset();
      await laad();
      const deel = (titel, namen) => namen.length ? titel + ' (' + namen.length + '): ' + namen.join(', ') : titel + ': 0';
      Api.toonOk(melding, ['Import klaar.', deel('Nieuw', r.nieuw), deel('Bijgewerkt', r.bijgewerkt), 'Ongewijzigd: ' + r.ongewijzigd.length].join(' · '));
    } catch (e) { Api.toonFout(melding, e); }
    finally { knop.disabled = false; melding.scrollIntoView({ behavior: 'smooth' }); }
  });

  laad().catch((e) => Api.toonFout(melding, e));
})();
