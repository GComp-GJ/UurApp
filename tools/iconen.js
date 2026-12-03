// Genereert de app-iconen (PNG) uit een SVG met Playwright. Eenmalig: node tools/iconen.js
const { chromium } = require('playwright');
const path = require('node:path');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#0f3d5e"/>
  <circle cx="256" cy="256" r="150" fill="none" stroke="#fff" stroke-width="30"/>
  <path d="M256 160v96l64 40" fill="none" stroke="#fff" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [naam, maat] of [['icon-512.png', 512], ['icon-192.png', 192], ['apple-touch-icon.png', 180]]) {
    await page.setViewportSize({ width: maat, height: maat });
    await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${maat}px;height:${maat}px}</style>${svg}`);
    await page.screenshot({ path: path.join(__dirname, '../src/icons', naam) });
  }
  await browser.close();
})();
