// Rekenregels uur-app (bouwplan deel 5).
// Dit bestand wordt ongewijzigd ook in de browser gebruikt (src/js/rekenregels.js);
// een test controleert dat beide kopieen identiek zijn.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Rekenregels = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KWARTIER = 15;
  const TIJD = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const DATUM = /^(\d{4})-(\d{2})-(\d{2})$/;

  function rondAf(minuten) {
    if (!Number.isInteger(minuten)) throw new Error('Minuten moeten een geheel getal zijn.');
    if (minuten <= 0) throw new Error('Gewerkte minuten moeten groter dan 0 zijn.');
    return Math.ceil(minuten / KWARTIER) * KWARTIER;
  }

  function naarMinuten(tijd) {
    const m = TIJD.exec(String(tijd));
    if (!m) throw new Error('Tijd "' + tijd + '" moet de vorm UU:MM hebben.');
    return Number(m[1]) * 60 + Number(m[2]);
  }

  function minutenTussen(van, tot) {
    const a = naarMinuten(van);
    const b = naarMinuten(tot);
    if (b <= a) throw new Error('Het einduur moet na het beginuur liggen.');
    return b - a;
  }

  function tariefVan(werktype) {
    if (!werktype) throw new Error('Geen werktype gekozen.');
    if (!werktype.actief) throw new Error('Werktype "' + werktype.naam + '" is niet actief.');
    if (!Number.isInteger(werktype.tariefCent) || werktype.tariefCent < 0) {
      throw new Error('Werktype "' + werktype.naam + '" heeft geen geldig tarief.');
    }
    return werktype.tariefCent;
  }

  function bedragCent(afgerondeMinuten, tariefCent) {
    return Math.round((afgerondeMinuten * tariefCent) / 60);
  }

  function voorgesteldWerktype(klant) {
    return (klant && klant.standaardWerktypeId) || '';
  }

  function controleerDatum(datum) {
    const m = DATUM.exec(String(datum));
    if (!m) throw new Error('Datum moet de vorm JJJJ-MM-DD hebben.');
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) {
      throw new Error('Datum ' + datum + ' bestaat niet.');
    }
    return datum;
  }

  function maakRegistratie({ klant, werktype, invoer }) {
    if (!klant) throw new Error('Geen klant gekozen.');
    if (!klant.actief) throw new Error('Klant "' + klant.naam + '" is niet actief.');
    const datum = controleerDatum(invoer.datum);
    const gewerkteMinuten = minutenTussen(invoer.van, invoer.tot);
    const omschrijving = String(invoer.omschrijving || '').trim();
    if (!omschrijving) throw new Error('Omschrijving is verplicht.');
    return {
      klantId: klant.id,
      klantNaam: klant.naam,
      datum,
      van: invoer.van,
      tot: invoer.tot,
      gewerkteMinuten,
      afgerondeMinuten: rondAf(gewerkteMinuten),
      werktypeId: werktype && werktype.id,
      werktypeNaam: werktype && werktype.naam,
      tariefCent: tariefVan(werktype),
      omschrijving,
      factureerbaar: !invoer.nietFactureren,
      status: 'open',
    };
  }

  // Factuuropbouw (bouwplan deel 5): een regel per werktype en tarief, alleen factureerbare uren.
  // Aantal = som van de per registratie afgeronde minuten / 60.
  function factuurRegels(registraties) {
    const groepen = new Map();
    for (const r of registraties) {
      if (!r.factureerbaar) continue;
      const sleutel = r.werktypeNaam + '|' + r.tariefCent;
      const g = groepen.get(sleutel) || { werktypeNaam: r.werktypeNaam, tariefCent: r.tariefCent, minuten: 0, aantal: 0 };
      g.minuten += r.afgerondeMinuten;
      g.aantal += 1;
      groepen.set(sleutel, g);
    }
    return [...groepen.values()]
      .map((g) => ({ ...g, uren: g.minuten / 60, bedragCent: bedragCent(g.minuten, g.tariefCent) }))
      .sort((a, b) => a.werktypeNaam.localeCompare(b.werktypeNaam, 'nl') || a.tariefCent - b.tariefCent);
  }

  function factuurTotalen(regels, btwProcent) {
    const pct = btwProcent == null ? 21 : btwProcent;
    const exclCent = regels.reduce((t, r) => t + r.bedragCent, 0);
    const btwCent = Math.round((exclCent * pct) / 100);
    return { exclCent, btwCent, inclCent: exclCent + btwCent };
  }

  return {
    rondAf, minutenTussen, tariefVan, bedragCent, voorgesteldWerktype, controleerDatum, maakRegistratie,
    factuurRegels, factuurTotalen,
  };
});
