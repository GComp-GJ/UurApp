(() => {
  const melding = document.getElementById('melding');
  let data = { klanten: [], werktypes: [], omschrijvingen: [] };
  const optie = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; };
  const naamVan = (lijst, id) => (lijst.find((x) => x.id === id) || {}).naam || '';

  const soorten = {
    klanten: {
      form: 'fKlant', lijst: 'lKlant',
      titel: (k) => k.naam + (k.actief ? '' : ' (inactief)'),
      meta: (k) => [naamVan(data.werktypes, k.standaardWerktypeId) || 'geen standaardtype', k.facturatie === 'kwartaal' && 'per kwartaal', k.btwNummer, k.mailAdressen].filter(Boolean).join(' · '),
      naarForm: (k) => ({ ...k, facturatie: k.facturatie || 'maand' }),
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

// ---------- uren importeren ----------
(() => {
  const melding = document.getElementById('melding');
  const form = document.getElementById('fUren');
  const vak = document.getElementById('urenVoorbeeld');
  const el = (tag, tekst, cls) => { const e = document.createElement(tag); if (tekst != null) e.textContent = tekst; if (cls) e.className = cls; return e; };
  const optie = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; };
  let stam = null;
  let aanpassingen = new Map();
  let laatste = null;

  const verzoek = (opslaan) => ({
    tekst: form.elements.tekst.value, tariefUitLijst: form.elements.tariefUitLijst.checked, opslaan,
    aanpassingen: [...aanpassingen.entries()].map(([rij, a]) => ({ rij, ...a })),
  });
  const pas = (rij, velden) => { aanpassingen.set(rij, { ...(aanpassingen.get(rij) || {}), ...velden }); controleer(); };

  function toon(r) {
    laatste = r;
    const lijst = el('ul', null, 'lijst');
    lijst.style.marginTop = '10px';
    for (const x of r.rijen) {
      const li = el('li', null, 'importrij' + (x.overslaan ? ' overgeslagen' : x.fouten.length ? ' fout' : ''));
      const kop = el('div', 'Regel ' + x.rij + ': ' + x.datum + ' ' + x.van + '–' + x.tot +
        (x.bedragCent != null && !x.overslaan ? ' · ' + Api.duur(x.afgerondeMinuten) + ' · ' + (x.factureerbaar ? Api.euro(x.bedragCent) : 'gratis') : ''));
      kop.className = 'importkop';
      const klant = document.createElement('select');
      klant.replaceChildren(optie('', '— klant: ' + (x.bron.klant || '?') + ' —'), ...stam.klanten.filter((k) => k.actief).map((k) => optie(k.id, k.naam)));
      klant.value = x.klantId;
      klant.addEventListener('change', () => pas(x.rij, { klantId: klant.value }));
      const type = document.createElement('select');
      type.replaceChildren(optie('', '— werktype' + (x.bron.type ? ': ' + x.bron.type : '') + ' —'), ...stam.werktypes.filter((w) => w.actief).map((w) => optie(w.id, w.naam + ' · ' + Api.euro(w.tariefCent))));
      type.value = x.werktypeId;
      type.addEventListener('change', () => pas(x.rij, { werktypeId: type.value }));
      const oms = document.createElement('input');
      oms.value = x.omschrijving; oms.placeholder = 'Omschrijving'; oms.maxLength = 500;
      oms.addEventListener('change', () => pas(x.rij, { omschrijving: oms.value }));
      const over = el('label', null, 'vinkje');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = x.overslaan;
      cb.addEventListener('change', () => pas(x.rij, { overslaan: cb.checked }));
      over.append(cb, ' Overslaan');
      li.append(kop, klant, type, oms, over);
      for (const f of x.fouten) li.append(el('div', f, 'importfout'));
      for (const o of x.opmerkingen) li.append(el('div', o, 'meta'));
      lijst.append(li);
    }
    const samen = el('p', r.teImporteren + ' regel(s) te importeren' + (r.metFout ? ', waarvan ' + r.metFout + ' met een fout.' : '.'), 'voorbeeld');
    const knop = el('button', 'Importeer ' + r.teImporteren + ' regel(s)', 'knop');
    knop.type = 'button';
    knop.disabled = !!r.metFout || !r.teImporteren;
    knop.addEventListener('click', importeer);
    vak.replaceChildren(lijst, samen, knop);
  }

  async function controleer() {
    try { toon(await Api.post('registraties/import', verzoek(false))); melding.hidden = true; }
    catch (e) { Api.toonFout(melding, e); melding.scrollIntoView({ behavior: 'smooth' }); }
  }

  async function importeer() {
    if (!confirm('Deze ' + laatste.teImporteren + ' regel(s) opslaan in de app?')) return;
    try {
      const r = await Api.post('registraties/import', verzoek(true));
      Api.toonOk(melding, r.opgeslagen + ' regel(s) geïmporteerd.');
      form.reset(); aanpassingen = new Map(); vak.replaceChildren();
    } catch (e) { Api.toonFout(melding, e); }
    melding.scrollIntoView({ behavior: 'smooth' });
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    aanpassingen = new Map();
    stam = await Api.get('stamdata');
    controleer();
  });
  form.elements.tariefUitLijst.addEventListener('change', () => { if (laatste) controleer(); });
})();
