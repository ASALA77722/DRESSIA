// Outils communs aux scénarios de bout en bout : lancement de Chromium sans affichage,
// attente de texte, clic réel (souris) sur un libellé, saisie dans un champ, capture d'écran.
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.E2E_OUT ?? path.join(HERE, 'out');
fs.mkdirSync(OUT, { recursive: true });

/** Images de vêtements utilisées par les scénarios (jeu de données clothing-dataset, CC0). */
export const FIXTURES = {
  tshirt: path.join(HERE, 'fixtures', 'tshirt.jpg'),
  pantalon: path.join(HERE, 'fixtures', 'pantalon.jpg'),
  chaussures: path.join(HERE, 'fixtures', 'chaussures.jpg'),
  /** Silhouette de synthèse (aucune personne réelle) pour les essayages du scénario `essayage.mjs`. */
  personne: path.join(HERE, 'fixtures', 'personne.jpg'),
};

export const BASE = process.env.E2E_BASE ?? process.argv[2] ?? 'http://localhost:8081';
export const PASSWORD = process.env.E2E_PASSWORD ?? 'Test1234!test';

export async function launch(extraArgs = []) {
  const execPath = await chromium.executablePath();
  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox', ...extraArgs],
    defaultViewport: { width: 390, height: 844, deviceScaleFactor: 2 },
    executablePath: execPath,
    headless: true,
  });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (msg) => {
    const type = msg.type();
    if (type === 'error' || type === 'warning') logs.push(`[${type}] ${msg.text()}`);
  });
  page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
  page.on('requestfailed', (req) => logs.push(`[requestfailed] ${req.url()} ${req.failure()?.errorText ?? ''}`));
  page.on('response', (res) => {
    if (res.status() >= 400) logs.push(`[http ${res.status()}] ${res.url()}`);
  });
  return { browser, page, logs };
}

/** Exécute une étape, journalise le résultat et capture l'écran en cas d'échec. */
export function makeStep(page) {
  return async (name, fn) => {
    try {
      await fn();
      console.log(`OK   ${name}`);
    } catch (err) {
      console.log(`FAIL ${name}: ${err.message}`);
      console.log('  TEXTE:', (await bodyText(page)).slice(0, 900).replace(/\n+/g, ' | '));
      console.log('  capture', await shot(page, `echec-${name.replace(/[^a-z0-9]+/gi, '-')}`));
      throw err;
    }
  };
}

export function report(logs) {
  // La signature d'une URL de photo privée n'est jamais recopiée dans la sortie du scénario.
  const clean = [...new Set(logs)].map((line) => line.replace(/([?&](?:sig|exp)=)[^&\s]+/g, '$1***'));
  console.log('LOGS:', clean.length ? `\n${clean.slice(0, 40).join('\n')}` : 'aucun');
}

export async function waitForText(page, text, timeout = 120000) {
  await page.waitForFunction((t) => document.body && document.body.innerText.includes(t), { timeout }, text);
}

/** Clique réellement (souris) sur l'élément visible dont le texte ou l'aria-label correspond. */
export async function clickText(page, text, options = {}) {
  const { timeout = 30000, within = 'body', nth = 0 } = options;
  await page.waitForFunction(
    (t, w) => {
      const root = document.querySelector(w) ?? document.body;
      return [...root.querySelectorAll('*')].some((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && ((el.textContent ?? '').trim() === t || (el.getAttribute('aria-label') ?? '') === t);
      });
    },
    { timeout },
    text,
    within
  );
  const point = await page.evaluate(
    (t, w, nth) => {
      const root = document.querySelector(w) ?? document.body;
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const candidates = [...root.querySelectorAll('*')].filter(
        (el) => visible(el) && ((el.textContent ?? '').trim() === t || (el.getAttribute('aria-label') ?? '') === t)
      );
      const leaves = candidates.filter((el) => !candidates.some((other) => other !== el && el.contains(other)));
      const leaf = nth >= 0 ? leaves[nth] : leaves[leaves.length + nth];
      if (!leaf) return null;
      const target = leaf.closest('[role="button"],button,a,[role="tab"],[role="link"]') ?? leaf;
      target.scrollIntoView({ block: 'center', inline: 'center' });
      const r = target.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    },
    text,
    within,
    nth
  );
  if (!point) throw new Error(`Élément introuvable : ${text}`);
  await page.mouse.click(point.x, point.y);
}

/** Remplit un champ par son placeholder ou son aria-label (compatible React Native Web). */
export async function fillField(page, key, value) {
  const ok = await page.evaluate(
    (k, v) => {
      const el = [...document.querySelectorAll('input,textarea')].find((i) => i.placeholder === k || i.getAttribute('aria-label') === k);
      if (!el) return false;
      const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    key,
    value
  );
  if (!ok) throw new Error(`Champ introuvable : ${key}`);
}

export async function shot(page, name) {
  const file = `${OUT}/${name}.png`;
  await page.screenshot({ path: file });
  return file;
}

export async function bodyText(page) {
  return page.evaluate(() => document.body.innerText);
}
