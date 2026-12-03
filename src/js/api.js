// Kleine fetch-helper. Een verlopen sessie geeft een redirect naar de login; die tonen we expliciet.
const Api = (() => {
  class SessieVerlopen extends Error {}
  async function roep(method, pad, body) {
    const res = await fetch('/api/' + pad, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
      credentials: 'same-origin',
    });
    if (res.type === 'opaqueredirect' || res.status === 401) throw new SessieVerlopen('Je sessie is verlopen.');
    if (res.status === 204) return null;
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : { fout: await res.text() };
    if (!res.ok) throw new Error(data.fout || ('Fout ' + res.status));
    return data;
  }
  function toonFout(el, e) {
    el.hidden = false;
    el.className = 'melding';
    if (e instanceof SessieVerlopen) {
      el.innerHTML = 'Je sessie is verlopen. <a href="/.auth/login/aad?post_login_redirect_uri=' +
        encodeURIComponent(location.pathname) + '">Opnieuw inloggen</a>';
    } else {
      el.textContent = e.message;
    }
  }
  function toonOk(el, tekst) {
    el.hidden = false; el.className = 'melding ok'; el.textContent = tekst;
  }
  const euro = (cent) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' }).format(cent / 100);
  const duur = (min) => Math.floor(min / 60) + 'u' + String(min % 60).padStart(2, '0');
  return {
    get: (p) => roep('GET', p), post: (p, b) => roep('POST', p, b), del: (p) => roep('DELETE', p),
    toonFout, toonOk, euro, duur,
  };
})();
