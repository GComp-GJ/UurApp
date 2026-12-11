// Pdf-bijlage bij een factuur (bouwplan deel 5, "Bijlage").
// Kleine eigen pdf-schrijver: A4, Helvetica, tabel met datum, van, tot, duur, type werk, omschrijving.
// Geen totalen per werktype: die staan op de factuur zelf.
const zlib = require('node:zlib');

// Breedtes (per 1000 em) van Helvetica voor tekens 32..126, uit de standaard AFM.
const BREEDTE = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const CP1252 = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97 };

function tekenBreedte(ch) {
  const c = ch.charCodeAt(0);
  if (c >= 32 && c <= 126) return BREEDTE[c - 32];
  const basis = ch.normalize('NFD')[0]; // é -> e
  const b = basis.charCodeAt(0);
  if (b >= 32 && b <= 126) return BREEDTE[b - 32];
  return 556;
}

function breedte(tekst, grootte, vet) {
  let w = 0;
  for (const ch of tekst) w += tekenBreedte(ch);
  return (w * grootte * (vet ? 1.06 : 1)) / 1000;
}

// Tekst naar WinAnsi-bytes (als latin1-string), met escapes voor pdf.
function pdfTekst(tekst) {
  let uit = '';
  for (const ch of String(tekst)) {
    const c = ch.codePointAt(0);
    let b;
    if (c >= 32 && c <= 126) b = c;
    else if (c >= 0xa0 && c <= 0xff) b = c;
    else if (CP1252[ch]) b = CP1252[ch];
    else if (ch === '\t' || ch === '\n' || ch === '\r') b = 32;
    else b = 63; // ?
    const s = String.fromCharCode(b);
    uit += s === '(' || s === ')' || s === '\\' ? '\\' + s : s;
  }
  return '(' + uit + ')';
}

// Breekt tekst af op woorden zodat elke regel binnen maxBreedte past; te lange woorden worden geknipt.
function breek(tekst, grootte, maxBreedte, vet) {
  const woorden = String(tekst).replace(/\s+/g, ' ').trim().split(' ');
  const regels = [];
  let huidig = '';
  for (let woord of woorden) {
    const kandidaat = huidig ? huidig + ' ' + woord : woord;
    if (breedte(kandidaat, grootte, vet) <= maxBreedte) { huidig = kandidaat; continue; }
    if (huidig) regels.push(huidig);
    while (breedte(woord, grootte, vet) > maxBreedte) {
      let n = woord.length - 1;
      while (n > 1 && breedte(woord.slice(0, n), grootte, vet) > maxBreedte) n--;
      regels.push(woord.slice(0, n));
      woord = woord.slice(n);
    }
    huidig = woord;
  }
  if (huidig || !regels.length) regels.push(huidig);
  return regels;
}

const A4 = { b: 595.28, h: 841.89 };
const MARGE = 40;
const KOLOMMEN = [
  { kop: 'Datum', breedte: 60 },
  { kop: 'Van', breedte: 34 },
  { kop: 'Tot', breedte: 34 },
  { kop: 'Duur*', breedte: 38 },
  { kop: 'Type werk', breedte: 112 },
  { kop: 'Omschrijving', breedte: A4.b - 2 * MARGE - (60 + 34 + 34 + 38 + 112) },
];
const OPVULLING = 4;
const GROOTTE = 9;
const REGELHOOGTE = 11.5;

const datumBE = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
const duurTekst = (min) => Math.floor(min / 60) + 'u' + String(min % 60).padStart(2, '0');

/**
 * @param {object} p
 * @param {string} p.titel        bv. "Werkuren december 2026"
 * @param {string} p.klantNaam
 * @param {string} [p.klantBtw]
 * @param {string} [p.afzender]   bv. "G-Comp BV"
 * @param {Array}  p.registraties {datum, van, tot, afgerondeMinuten, werktypeNaam, omschrijving}
 * @returns {Buffer}
 */
function maakBijlage({ titel, klantNaam, klantBtw, afzender, registraties }) {
  const rijen = [...registraties]
    .sort((a, b) => (a.datum + a.van).localeCompare(b.datum + b.van))
    .map((r) => {
      const cellen = [datumBE(r.datum), r.van, r.tot, duurTekst(r.afgerondeMinuten), r.werktypeNaam, r.omschrijving];
      const regels = cellen.map((c, i) => breek(c, GROOTTE, KOLOMMEN[i].breedte - 2 * OPVULLING));
      return { regels, hoogte: Math.max(...regels.map((l) => l.length)) * REGELHOOGTE + 2 * OPVULLING - 2 };
    });

  const paginas = [];
  let ops = null;
  let y = 0;
  const tekst = (x, yy, s, vet, grootte = GROOTTE) => ops.push(`BT /${vet ? 'F2' : 'F1'} ${grootte} Tf ${x.toFixed(2)} ${yy.toFixed(2)} Td ${pdfTekst(s)} Tj ET`);
  const lijn = (x1, y1, x2, y2) => ops.push(`${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);

  function kopRij() {
    const h = REGELHOOGTE + 2 * OPVULLING - 2;
    ops.push('0.93 0.95 0.97 rg');
    ops.push(`${MARGE} ${(y - h).toFixed(2)} ${(A4.b - 2 * MARGE).toFixed(2)} ${h.toFixed(2)} re f`);
    ops.push('0 0 0 rg');
    let x = MARGE;
    for (const k of KOLOMMEN) { tekst(x + OPVULLING, y - OPVULLING - GROOTTE + 1, k.kop, true); x += k.breedte; }
    y -= h;
    lijn(MARGE, y, A4.b - MARGE, y);
  }

  function nieuwePagina() {
    ops = ['0.6 0.6 0.6 RG 0.5 w'];
    paginas.push(ops);
    y = A4.h - MARGE;
    if (paginas.length === 1) {
      tekst(MARGE, y - 14, 'Bijlage bij factuur: ' + titel, true, 14);
      y -= 32;
      tekst(MARGE, y, 'Klant: ' + klantNaam + (klantBtw ? ' (' + klantBtw + ')' : ''), false, 10);
      y -= 14;
      if (afzender) { tekst(MARGE, y, 'Van: ' + afzender, false, 10); y -= 14; }
      tekst(MARGE, y, 'Overzicht van de gefactureerde prestaties.', false, 10);
      y -= 18;
    } else {
      tekst(MARGE, y - 10, 'Bijlage bij factuur: ' + titel + ' (vervolg)', true, 10);
      y -= 22;
    }
    kopRij();
  }

  nieuwePagina();
  const onderkant = MARGE + 30;
  for (const rij of rijen) {
    if (y - rij.hoogte < onderkant) nieuwePagina();
    let x = MARGE;
    rij.regels.forEach((celRegels, i) => {
      celRegels.forEach((t, n) => tekst(x + OPVULLING, y - OPVULLING - GROOTTE + 1 - n * REGELHOOGTE, t, false));
      x += KOLOMMEN[i].breedte;
    });
    y -= rij.hoogte;
    lijn(MARGE, y, A4.b - MARGE, y);
  }
  if (!rijen.length) { tekst(MARGE + OPVULLING, y - 14, 'Geen factureerbare registraties.', false); y -= 20; }
  if (y - 20 < MARGE + 14) nieuwePagina();
  tekst(MARGE, y - 16, '* Duur afgerond per begonnen kwartier.', false, 8);

  // Paginanummers
  paginas.forEach((p, i) => {
    ops = p;
    const s = 'Pagina ' + (i + 1) + ' van ' + paginas.length;
    tekst(A4.b - MARGE - breedte(s, 8), MARGE - 10, s, false, 8);
  });

  return schrijfPdf(paginas.map((p) => p.join('\n')));
}

function schrijfPdf(inhouden) {
  const objecten = [];
  const voegToe = (o) => { objecten.push(o); return objecten.length; };
  const catalogus = voegToe(null);
  const paginasObj = voegToe(null);
  const f1 = voegToe('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = voegToe('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kinderen = [];
  for (const inhoud of inhouden) {
    const data = zlib.deflateSync(Buffer.from(inhoud, 'latin1'));
    const stroom = voegToe({ kop: `<< /Length ${data.length} /Filter /FlateDecode >>`, data });
    kinderen.push(voegToe(`<< /Type /Page /Parent ${paginasObj} 0 R /MediaBox [0 0 ${A4.b} ${A4.h}] ` +
      `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${stroom} 0 R >>`));
  }
  objecten[catalogus - 1] = `<< /Type /Catalog /Pages ${paginasObj} 0 R >>`;
  objecten[paginasObj - 1] = `<< /Type /Pages /Kids [${kinderen.map((k) => k + ' 0 R').join(' ')}] /Count ${kinderen.length} >>`;

  const delen = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let pos = delen[0].length;
  const offsets = [];
  objecten.forEach((o, i) => {
    offsets.push(pos);
    const stukken = typeof o === 'string'
      ? [Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, 'latin1')]
      : [Buffer.from(`${i + 1} 0 obj\n${o.kop}\nstream\n`, 'latin1'), o.data, Buffer.from('\nendstream\nendobj\n', 'latin1')];
    for (const s of stukken) { delen.push(s); pos += s.length; }
  });
  const xref = ['xref', `0 ${objecten.length + 1}`, '0000000000 65535 f ',
    ...offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n '),
    'trailer', `<< /Size ${objecten.length + 1} /Root ${catalogus} 0 R >>`, 'startxref', String(pos), '%%EOF', ''].join('\n');
  delen.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(delen);
}

module.exports = { maakBijlage, breek, pdfTekst };
