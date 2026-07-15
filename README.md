# twilio-call-router

A sketch of an inbound call router for [Twilio Programmable Voice](https://www.twilio.com/docs/voice), written to work out the shape of an idea. It answers Twilio's incoming-call webhook and returns TwiML that decides what happens to the call, based on who is calling.

The goal is to let known callers through immediately while screening unsolicited sales calls, which are a persistent nuisance for small businesses in Japan. It only handles **inbound** calls — it never places outbound calls, and it does not use SMS.

Nothing here has run against a live call yet; see [Status](#status).

## How it works

```
Incoming call
      |
      v
Twilio  --POST-->  /incoming
                       |
      +----------------+----------------+
      |                |                |
 whitelisted      withheld or       everyone
   caller        blocked prefix        else
      |                |                |
      v                v                v
   <Dial>          <Say> +          <Gather> IVR menu
 straight        <Hangup/>               |
  through                          POST /menu
                                         |
                                    <Dial> or
                                    <Hangup/>
```

Three routing cases:

| Caller | Behaviour |
|---|---|
| On the whitelist | Connected straight through with `<Dial>`. No announcement, no menu. |
| Withheld caller ID, or a blocked prefix (e.g. toll-free ranges used by cold callers) | A short spoken notice, then `<Hangup/>`. The menu is not offered. |
| Anyone else | An IVR menu via `<Gather numDigits="1">`, so the call can be sorted by purpose. |

Configuration lives in `numbers.json`, keyed by the Twilio number that receives the call. Each entry holds the forwarding target, the whitelist, blocked prefixes, and the IVR script.

## Running it

No dependencies — Node's standard library only.

```bash
node server.js
# twilio-call-router listening on http://localhost:3000
```

Check it responds:

```bash
curl http://localhost:3000/
```

Simulate the three cases without placing a real call:

```bash
# whitelisted caller -> direct connect
curl -X POST http://localhost:3000/incoming \
  -d "To=+15550001000&From=+15550003000"

# withheld caller -> declined
curl -X POST http://localhost:3000/incoming \
  -d "To=+15550001000&From=anonymous"

# unknown caller -> IVR menu
curl -X POST http://localhost:3000/incoming \
  -d "To=+15550001000&From=+15550009999"

# after the caller presses 1
curl -X POST http://localhost:3000/menu \
  -d "To=+15550001000&Digits=1"
```

Taking a real call would mean exposing the port (`ngrok http 3000`) and pointing **A CALL COMES IN** on a Twilio number at `<public-url>/incoming` over HTTP POST. That step has not been done — no number has been provisioned, so this path is untested.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | Health check; lists configured numbers. |
| `POST` | `/incoming` | Twilio's incoming-call webhook. Returns routing TwiML. |
| `POST` | `/menu` | Target of the IVR `<Gather>`. Handles the pressed digit. |

## Status

**This has never handled a real phone call.** It is a sketch of what I want to build, not a working deployment.

No Twilio number has been provisioned yet, so the routing logic has only ever been exercised locally with the `curl` commands above, which post the same form fields Twilio would send. The numbers in `numbers.json` are placeholders from the reserved `555` range and do not dial anywhere.

This repository is published temporarily so the design can be reviewed during a Twilio account verification. It is not a released or supported project.

Operating a call-handling service of this kind for third parties in Japan requires a telecommunications business notification (電気通信事業の届出). Nothing here is offered as a service.

## Notes

- TwiML is written out by hand rather than pulled in via the Twilio helper library, to keep the dependency list empty.
- Twilio posts `application/x-www-form-urlencoded`, where `+` decodes to a space. E.164 numbers arrive as `From=+15551234567`, so the `+` is escaped before parsing — otherwise the number comparison silently fails.
