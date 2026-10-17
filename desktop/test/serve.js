/* 浏览器 UI 自测静态服务器：node test/serve.js → http://localhost:8341/renderer/timer/timer.html */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8341;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.json': 'application/json'
};

http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/renderer/timer/timer.html';
  const file = path.join(ROOT, urlPath);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PORT, () => {
  console.log('UI self-test server: http://localhost:' + PORT + '/renderer/timer/timer.html');
  console.log('  panel : http://localhost:' + PORT + '/renderer/panel/panel.html');
  console.log('  overlay: http://localhost:' + PORT + '/renderer/overlay/overlay.html');
});
