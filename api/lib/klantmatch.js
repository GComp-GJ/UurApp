// Herkent de klant aan het afzenderadres (R3). Per klant staan er domeinen en/of volledige adressen.
const DOMEIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const LOKAAL = /^[^\s@<>,;"]+$/;
// Bij deze domeinen kan iedereen een adres hebben: daar telt alleen het volledige adres.
const OPENBAAR = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.be', 'hotmail.com', 'hotmail.be', 'live.com', 'live.be', 'msn.com',
  'icloud.com', 'me.com', 'yahoo.com', 'yahoo.fr', 'telenet.be', 'skynet.be', 'proximus.be', 'scarlet.be', 'pandora.be',
  'ziggo.nl', 'kpnmail.nl', 'gmx.com', 'gmx.net', 'proton.me', 'protonmail.com',
]);

function splits(waarde) {
  const i = waarde.lastIndexOf('@');
  return i < 0 ? { lokaal: '', domein: waarde } : { lokaal: waarde.slice(0, i), domein: waarde.slice(i + 1) };
}

const isAdres = (v) => { const { lokaal, domein } = splits(v); return LOKAAL.test(lokaal) && DOMEIN.test(domein); };

// "Klant.be; @klant.be, jan@gmail.com" -> ["klant.be", "jan@gmail.com"]. Gooit Error bij een foute waarde.
function leesMailAdressen(ruw) {
  const uit = [];
  for (const deel of String(ruw ?? '').toLowerCase().split(/[\s,;]+/).filter(Boolean)) {
    const v = deel.replace(/^@/, '');
    if (!v.includes('@')) {
      if (!DOMEIN.test(v)) throw new Error('"' + deel + '" is geen geldig domein of e-mailadres.');
      if (OPENBAAR.has(v)) throw new Error(v + ' is een algemene maildienst: vul het volledige adres in.');
    } else if (!isAdres(v)) throw new Error('"' + deel + '" is geen geldig domein of e-mailadres.');
    if (!uit.includes(v)) uit.push(v);
  }
  return uit;
}

// Volledig adres gaat voor op domein. Past het op meer dan een klant, dan kiezen we niet: null.
function zoekKlant(afzender, klanten) {
  const adres = String(afzender || '').trim().toLowerCase();
  if (!isAdres(adres)) return null;
  const { domein } = splits(adres);
  const actief = klanten.filter((k) => k.actief !== false).map((k) => ({ klant: k, lijst: String(k.mailAdressen || '').split(', ') }));
  for (const waarde of [adres, domein]) {
    const raak = actief.filter((k) => k.lijst.includes(waarde));
    if (raak.length) return raak.length === 1 ? raak[0].klant : null;
  }
  return null;
}

module.exports = { leesMailAdressen, zoekKlant, isAdres };
