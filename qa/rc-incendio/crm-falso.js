// CRM falso para la QA local: acepta POST /api/public/prospects y guarda lo recibido (nunca se usa el CRM real).
const http = require('http'), fs = require('fs');
const out = process.argv[2] || '/tmp/rc-qa-crm.jsonl';
const puerto = Number(process.argv[3] || 3996);
http.createServer((req, res) => {
  let b = ''; req.on('data', c => { b += c; }); req.on('end', () => {
    fs.appendFileSync(out, JSON.stringify({ url: req.url, idem: req.headers['idempotency-key'], cuerpo: JSON.parse(b || '{}') }) + '\n');
    res.writeHead(201, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'qa', ok: true }));
  });
}).listen(puerto, () => console.log('CRM falso en ' + puerto));
