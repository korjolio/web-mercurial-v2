// www.mercurial.cl → 301 a mercurial.cl con la misma ruta y query (21-12-2026). Antes www respondía 200 con una copia del sitio.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const puertoLibre = () => new Promise((ok, mal) => {
  const s = net.createServer();
  s.once('error', mal);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

let proceso, puerto;
// http.request y no fetch: fetch no deja fijar la cabecera Host.
const pedir = (ruta, { host = 'www.mercurial.cl', method = 'GET', headers = {}, cuerpo } = {}) => new Promise((ok, mal) => {
  const r = http.request({ host: '127.0.0.1', port: puerto, path: ruta, method, headers: { Host: host, ...headers } }, res => {
    res.resume();
    res.on('end', () => ok({ status: res.statusCode, location: res.headers.location, cache: res.headers['cache-control'] }));
  });
  r.on('error', mal);
  r.end(cuerpo);
});

test.before(async () => {
  puerto = await puertoLibre();
  const env = { PATH: process.env.PATH, PORT: String(puerto), MAIL_DRY_RUN: '1', KOMMO_DRY_RUN: '1' };
  proceso = spawn(process.execPath, [path.join(RAIZ, 'server.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { await pedir('/robots.txt', { host: 'localhost' }); return; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server.js no levantó');
});
test.after(() => { if (proceso) proceso.kill(); });

test('www redirige 301 a mercurial.cl y conserva ruta y query', async () => {
  for (const ruta of ['/', '/seguros/flotas', '/seguro-auto?utm_source=meta&utm_campaign=as&fbclid=AbC_1-2', '/?gclid=x%20y', '/robots.txt', '/no-existe']) {
    for (const method of ['GET', 'HEAD']) {
      const r = await pedir(ruta, { method });
      assert.equal(r.status, 301, `${method} ${ruta}`);
      assert.equal(r.location, 'https://mercurial.cl' + ruta, `${method} ${ruta}`);
      assert.equal(r.cache, 'public, max-age=3600', `${method} ${ruta}`);
    }
  }
});

test('reconoce www por X-Forwarded-Host (Railway) y sin distinguir mayúsculas', async () => {
  const r = await pedir('/terminos', { host: 'interno:8080', headers: { 'X-Forwarded-Host': 'www.mercurial.cl' } });
  assert.equal(r.location, 'https://mercurial.cl/terminos');
  assert.equal((await pedir('/terminos', { host: 'WWW.Mercurial.cl' })).status, 301);
});

test('mercurial.cl, localhost y los dominios de prueba no se redirigen', async () => {
  for (const host of ['mercurial.cl', 'localhost', '127.0.0.1', 'web-pruebas.up.railway.app', 'www.mercurial.cl.example.com']) {
    assert.equal((await pedir('/seguros/flotas', { host })).status, 200, host);
  }
  // Railway manda el host pedido en X-Forwarded-Host: si es el dominio principal, no hay bucle.
  assert.equal((await pedir('/', { host: 'mercurial.cl', headers: { 'X-Forwarded-Host': 'mercurial.cl' } })).status, 200);
});

test('los formularios abiertos en www siguen enviando: la API y los POST no se redirigen', async () => {
  const cuerpo = JSON.stringify({ tipo: 'reclamo', nombre: 'Prueba Automática', correo: 'prueba@example.com', telefono: '+56 9 1234 5678', mensaje: 'Reclamo de prueba.' });
  const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(cuerpo), 'X-Forwarded-For': '10.9.0.1' };
  assert.equal((await pedir('/api/contacto', { method: 'POST', headers, cuerpo })).status, 200);
  assert.notEqual((await pedir('/api/contacto')).status, 301);
});

test('los archivos internos siguen bloqueados en www', async () => {
  for (const ruta of ['/server.js', '/.env']) assert.equal((await pedir(ruta)).status, 404, ruta);
});

test('canonical, Open Graph, sitemap y robots usan el dominio sin www', () => {
  const archivos = fs.readdirSync(RAIZ).filter(f => f.endsWith('.html')).concat('sitemap.xml', 'robots.txt', 'llms.txt', 'ai.txt');
  for (const f of archivos) assert.doesNotMatch(fs.readFileSync(path.join(RAIZ, f), 'utf8'), /www\.mercurial\.cl/i, f);
});
