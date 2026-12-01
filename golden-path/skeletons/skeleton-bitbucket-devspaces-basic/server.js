const http = require('http');

const port = process.env.PORT || ${{ values.port }};
const appName = '${{ values.appName }}';

const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/health') {
    res.writeHead(200);
    res.end(JSON.stringify({ status: 'UP', service: appName }));
    return;
  }
  res.writeHead(200);
  res.end(JSON.stringify({
    service: appName,
    message: 'Scaffolded via RHDH Bitbucket + Dev Spaces basic template',
    timestamp: new Date().toISOString(),
  }));
});

server.listen(port, () => {
  console.log(`${appName} listening on port ${port}`);
});
