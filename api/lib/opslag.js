const { TableClient } = require('@azure/data-tables');

const TABELLEN = {
  klanten: 'Klanten',
  werktypes: 'Werktypes',
  omschrijvingen: 'Omschrijvingen',
  registraties: 'Registraties',
  facturen: 'Facturen',
  runs: 'Runs',
  tickets: 'Tickets',
};

const clients = {};
let klaar = null;

function verbinding() {
  const cs = process.env.STORAGE_CONNECTION_STRING;
  if (!cs) throw new Error('Application setting STORAGE_CONNECTION_STRING ontbreekt.');
  return cs;
}

function tabel(soort) {
  const naam = TABELLEN[soort];
  if (!naam) throw new Error('Onbekende tabel: ' + soort);
  if (!clients[soort]) {
    const cs = verbinding();
    const opties = /UseDevelopmentStorage=true|=http:\/\//.test(cs) ? { allowInsecureConnection: true } : {};
    clients[soort] = TableClient.fromConnectionString(cs, naam, opties);
  }
  return clients[soort];
}

async function lijst(soort, filter) {
  const uit = [];
  const opties = filter ? { queryOptions: { filter } } : undefined;
  for await (const e of tabel(soort).listEntities(opties)) uit.push(e);
  return uit;
}

const STARTWERKTYPES = [
  { rowKey: 'onsite-1', naam: 'Werkuren onsite 1', tariefCent: 5000 },
  { rowKey: 'onsite-2', naam: 'Werkuren onsite 2', tariefCent: 6500 },
  { rowKey: 'kantoor-remote', naam: 'Werkuren kantoor remote', tariefCent: 6500 },
  { rowKey: 'kantoor-diverse', naam: 'Werkuren kantoor diverse', tariefCent: 6500 },
];
const STARTKLANTEN = [
  { rowKey: 'orange-immo', naam: 'Orange Immo' },
  { rowKey: 'orange-beheer', naam: 'Orange Beheer' },
];

// Maakt de tabellen aan en vult startgegevens in als een tabel nog leeg is.
async function zorgVoorTabellen() {
  if (!klaar) {
    klaar = (async () => {
      for (const soort of Object.keys(TABELLEN)) await tabel(soort).createTable();
      if ((await lijst('werktypes')).length === 0) {
        for (const w of STARTWERKTYPES) {
          await tabel('werktypes').upsertEntity({ partitionKey: 'werktype', ...w, actief: true }, 'Replace');
        }
      }
      if ((await lijst('klanten')).length === 0) {
        for (const k of STARTKLANTEN) {
          await tabel('klanten').upsertEntity(
            { partitionKey: 'klant', ...k, btwNummer: '', adres: '', standaardWerktypeId: 'onsite-1', actief: true },
            'Replace',
          );
        }
      }
    })().catch((e) => {
      klaar = null; // volgende aanroep probeert opnieuw; de fout zelf gaat naar de gebruiker
      throw e;
    });
  }
  return klaar;
}

module.exports = { tabel, lijst, zorgVoorTabellen, STARTWERKTYPES, STARTKLANTEN };
