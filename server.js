// Inbound call router for Twilio Programmable Voice.
//
// Twilio sends a webhook to /incoming when a call arrives. The handler looks up
// the receiving number (To) in a config file and routes the call based on who is
// calling (From):
//
//   Known caller (whitelist)      -> connected straight through with <Dial>, no
//                                    announcement, so regular callers are not
//                                    forced to sit through a menu.
//   Withheld number or blocked
//   prefix                        -> a short spoken notice, then <Hangup/>.
//   Anyone else                   -> an IVR menu via <Gather> to sort the call.
//
// No external dependencies; TwiML (XML) is written out by hand.
// Run: node server.js  -> http://localhost:3000
// Point "A CALL COMES IN" at <public-url>/incoming (HTTP POST). Expose a local
// port with ngrok or similar during development.

const http = require('http');
const fs = require('fs');
const { URLSearchParams } = require('url');

// Per-number configuration, keyed by the Twilio number that receives the call.
const CONFIG_FILE = process.env.CONFIG_FILE || `${__dirname}/numbers.json`;
const NUMBERS = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));

// Twilio reports withheld caller IDs as "anonymous" and similar, or omits From.
const isAnonymous = (from) =>
  !from || /^(anonymous|unknown|restricted|private|unavailable)$/i.test(from);

// ==== TwiML helpers ====
const xml = (body) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n${body}\n</Response>`;

const say = (text, lang) => `  <Say language="${lang}">${text}</Say>`;

// A call to a number that isn't configured. There is no forwarding target, so
// the call cannot be completed.
const unknownNumber = (to) => {
  console.log(`[incoming] To=${to} -> number not configured`);
  return xml(`${say('Sorry, this number is not in service.', 'en-US')}\n  <Hangup/>`);
};

// Entry point for an inbound call.
function handleIncoming(params) {
  const to = params.get('To') || '';
  const from = params.get('From') || '';
  const entry = NUMBERS[to];
  if (!entry) return unknownNumber(to);

  const lang = entry.language || 'en-US';

  if (entry.whitelist.includes(from)) {
    // Known caller: connect immediately and silently.
    console.log(`[incoming] ${entry.name}: ${from} -> whitelisted -> direct connect`);
    return xml(`  <Dial>${entry.forwardTo}</Dial>`);
  }

  if (isAnonymous(from) || entry.blockedPrefixes.some((p) => from.startsWith(p))) {
    // Withheld or blocked: decline without offering the menu.
    console.log(`[incoming] ${entry.name}: ${from || '(withheld)'} -> blocked -> declined`);
    return xml(`${say(entry.declineMessage, lang)}\n  <Hangup/>`);
  }

  // Everyone else: offer the IVR menu. A caller who presses nothing falls
  // through past </Gather> to the reprompt below.
  console.log(`[incoming] ${entry.name}: ${from} -> unknown caller -> IVR menu`);
  return xml(
    `  <Gather numDigits="1" action="/menu" method="POST" timeout="8">\n` +
    `  ${say(entry.ivr.greeting, lang)}\n` +
    `  </Gather>\n` +
    `${say(entry.ivr.noInput, lang)}`
  );
}

// Called after the caller presses a digit. Twilio posts To/From here too, so the
// number is identified the same way as above.
function handleMenu(params) {
  const to = params.get('To') || '';
  const digit = params.get('Digits') || '';
  const entry = NUMBERS[to];
  if (!entry) return unknownNumber(to);

  const lang = entry.language || 'en-US';
  console.log(`[menu] ${entry.name}: pressed=${digit}`);

  const item = entry.ivr.menu[digit];
  if (!item) {
    return xml(`${say(entry.ivr.noInput, lang)}\n  <Hangup/>`);
  }
  if (item.dial) {
    return xml(`${say(item.say, lang)}\n  <Dial>${item.dial}</Dial>`);
  }
  return xml(`${say(item.say, lang)}\n  <Hangup/>`);
}

// ==== HTTP server ====
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  // Health check, handy for confirming the tunnel is up.
  if (req.method === 'GET' && url === '/') {
    const lines = Object.entries(NUMBERS).map(
      ([num, c]) =>
        `  ${num} -> ${c.name} (whitelist ${c.whitelist.length}, IVR ${Object.keys(c.ivr.menu).length} options)`
    );
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`twilio-call-router: OK\nendpoints: POST /incoming, POST /menu\nnumbers:\n${lines.join('\n')}`);
    return;
  }

  if (req.method === 'POST' && (url === '/incoming' || url === '/menu')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      // In application/x-www-form-urlencoded, "+" means a space. Twilio sends
      // E.164 numbers such as From=+15551234567, so the leading "+" has to be
      // escaped before parsing or the number comparison breaks.
      const params = new URLSearchParams(body.replace(/\+/g, '%2B'));
      const twiml = url === '/incoming' ? handleIncoming(params) : handleMenu(params);
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
      res.end(twiml);
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`twilio-call-router listening on http://localhost:${PORT}`);
  for (const [num, c] of Object.entries(NUMBERS)) {
    console.log(`  ${num} -> ${c.name}: forwardTo=${c.forwardTo}, whitelist=${c.whitelist.join('/')}, blocked=${c.blockedPrefixes.join('/')}(+withheld)`);
  }
});
