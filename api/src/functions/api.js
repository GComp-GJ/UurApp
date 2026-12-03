const { app } = require('@azure/functions');
const { behandel } = require('../../lib/handlers');

app.http('api', {
  methods: ['GET', 'POST', 'DELETE'],
  authLevel: 'anonymous', // toegang wordt geregeld door Static Web Apps (rol eigenaar) en in behandel()
  route: '{*pad}',
  handler: async (request, context) => {
    let body;
    if (request.method === 'POST') {
      try {
        body = await request.json();
      } catch {
        return { status: 400, jsonBody: { fout: 'Ongeldige JSON.' } };
      }
    }
    try {
      return await behandel({
        method: request.method,
        pad: request.params.pad || '',
        query: Object.fromEntries(request.query.entries()),
        body,
        headers: request.headers,
      });
    } catch (e) {
      context.error('Onverwachte fout', e);
      return { status: 500, jsonBody: { fout: 'Serverfout: ' + e.message } };
    }
  },
});
