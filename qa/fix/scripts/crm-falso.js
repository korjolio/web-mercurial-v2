// CRM falso para QA local: acepta POST /api/public/prospects y guarda cada cuerpo en /tmp/qa-fix/crm.jsonl.
// El código de respuesta sale de /tmp/qa-fix/crm-modo (201 por defecto; 400, 500 o "cuelga").
const http = require('http'), fs = require('fs');
fs.mkdirSync('/tmp/qa-fix', { recursive: true });
http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    fs.appendFileSync('/tmp/qa-fix/crm.jsonl', b + '\n');
    const modo = fs.existsSync('/tmp/qa-fix/crm-modo') ? fs.readFileSync('/tmp/qa-fix/crm-modo', 'utf8').trim() : '201';
    if (modo === 'cuelga') return;
    res.writeHead(Number(modo), { 'content-type': 'application/json' });
    res.end(JSON.stringify(modo === '201' ? { prospectId: 'p-qa', ok: true } : { error: 'fail' }));
  });
}).listen(3998, () => console.log('crm falso 3998'));
