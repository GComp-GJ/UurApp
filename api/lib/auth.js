// Tweede slot naast staticwebapp.config.json: elke API-aanroep controleert zelf de rol.
const ROL = 'eigenaar';

function leesPrincipal(headers) {
  const ruw = headers.get ? headers.get('x-ms-client-principal') : headers['x-ms-client-principal'];
  if (!ruw) return null;
  try {
    return JSON.parse(Buffer.from(ruw, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

function heeftRol(headers) {
  const p = leesPrincipal(headers);
  return !!(p && Array.isArray(p.userRoles) && p.userRoles.includes(ROL));
}

module.exports = { ROL, leesPrincipal, heeftRol };
