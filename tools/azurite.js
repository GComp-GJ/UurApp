// Start Azurite (alleen Table) in een tijdelijke map. Alleen voor lokaal testen.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

function wachtOpPoort(poort, ms = 15000) {
  const einde = Date.now() + ms;
  return new Promise((ok, nok) => {
    const probeer = () => {
      const s = net.connect(poort, '127.0.0.1', () => { s.end(); ok(); });
      s.on('error', () => (Date.now() > einde ? nok(new Error('Azurite start niet op poort ' + poort)) : setTimeout(probeer, 200)));
    };
    probeer();
  });
}

async function startAzurite(poort = 10002) {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), 'azurite-'));
  const bin = path.join(__dirname, '../node_modules/.bin/azurite-table');
  const proc = spawn(bin, ['--location', map, '--tableHost', '127.0.0.1', '--tablePort', String(poort), '--silent', '--skipApiVersionCheck'], { stdio: 'inherit' });
  await wachtOpPoort(poort);
  process.env.STORAGE_CONNECTION_STRING =
    'DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;' +
    'AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;' +
    `TableEndpoint=http://127.0.0.1:${poort}/devstoreaccount1;`;
  return () => { proc.kill(); fs.rmSync(map, { recursive: true, force: true }); };
}

module.exports = { startAzurite };
