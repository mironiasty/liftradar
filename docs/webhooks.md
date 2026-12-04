# LiftRadar webhooks

For projects that want LiftRadar's daily changes pushed to them. (How it works on our side: `DEVELOPMENT.md`
"Webhooks".)

## Subscribing

We give you the subscriptions' address, `https://liftradar.eu/webhooks/<…>/subscriptions`. Keep it to yourself:
it isn't published. Have your endpoint answer our challenge (below), then:

```sh
curl -X POST https://liftradar.eu/webhooks/<…>/subscriptions \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com/liftradar-hook", "countries": ["at", "ch"], "what": ["season", "reopen", "snow"]}'
```

- `url`: your endpoint, https with a domain name (no IP addresses or ports). At most 3 subscriptions per domain.
- `countries` (`"at"`), `resorts` (`"at/soelden"`, the `country/id` of `https://liftradar.eu/json/<country>/<id>.json`)
  and `what` (the kinds below) are optional filters: left out, you get everything. With both `countries` and
  `resorts`, an event of either comes.

Before adding it we `POST` this to your url:

```json
{ "type": "verify", "version": 1, "challenge": "9f2c4e…" }
```

Answer `2xx` within 10 seconds with `{"challenge": "9f2c4e…"}` (or the challenge as plain text). Then the answer to
your request (`201`) has your subscription:

```json
{
  "id": "0b8e5c1a-…",
  "url": "https://example.com/liftradar-hook",
  "countries": ["at", "ch"],
  "what": ["season", "reopen", "snow"],
  "secret": "4be1…",
  "added": "2026-12-04T15:02:11.000Z",
  "subscription": "https://liftradar.eu/webhooks/<…>/subscriptions/0b8e5c1a-…"
}
```

Keep `secret`: it signs what we send you, and it's the only way to manage the subscription. It isn't shown again.

- `GET <subscription>` with `Authorization: Bearer <secret>`: its settings and how the last deliveries went.
- `DELETE <subscription>`, the same way: unsubscribes. To change the url or the filters, unsubscribe and subscribe
  again.

Errors come as `{"error": "…"}`: `400` a bad request, `409` already subscribed or too many for the domain, `422` the
challenge wasn't answered, `429` too many attempts (try again in an hour).

## What you get

After each update of the data (about 08:20, 09:40 and 13:40 Vienna time; sometimes more often) we `POST` to your address
the changes of the day you haven't had yet: a resort opening for the season, opening again, closing, more or fewer
lifts open, fresh snow, and so on. They're the changes of the site's Today page (`https://liftradar.eu/changes/<day>`),
filtered by the countries, resorts and kinds of change you asked for. When nothing new happened, nothing is sent.

```http
POST /your/address HTTP/1.1
Content-Type: application/json
User-Agent: LiftRadar-Webhooks/1 (+https://liftradar.eu)
X-LiftRadar-Delivery: 5b0c3c1e-0d0e-4a51-9f8e-2b8f0f6d3a77
X-LiftRadar-Signature: t=1796370600,v1=3f1c…
```

```json
{
  "type": "changes",
  "version": 1,
  "day": "2026-12-04",
  "updated": "2026-12-04T08:40:12+01:00",
  "runs": 1,
  "events": [
    {
      "country": "at",
      "id": "soelden",
      "name": "Sölden",
      "region": "Tirol",
      "what": "season",
      "lifts": [12, 31],
      "slopes": [20, 64],
      "km": 48.5,
      "page": "https://liftradar.eu/resort/at/soelden"
    }
  ],
  "page": "https://liftradar.eu/changes/2026-12-04",
  "delivery": "5b0c3c1e-0d0e-4a51-9f8e-2b8f0f6d3a77"
}
```

- `day` is Vienna's calendar day; `updated` the time of its latest data; `runs` how many updates the day has had.
- Each event is a resort (`country` and `id`, as in `https://liftradar.eu/json/<country>/<id>.json`) and `what`
  happened:
  - `new`: in the data from this day (`open`: open on its first day);
  - `season`: opened for the season;
  - `reopen`: open again (`since`: its last open day before);
  - `closed`: closed after an open day; `closed_day`: closed for one day between open days (`before`: the open
    lifts and slopes the day before; `since`: the first of the open days that ended);
  - `change`: more or fewer open (`change.lifts`, `change.slopes`; `best`: the season's most so far);
  - `list`: the resort's list of lifts or slopes changed (`list.what`, `list.from`, `list.to`);
  - `snow`: fresh snow, from 10 cm (`cm`);
  - `lifts`: the lifts that started and stopped (`started`, `stopped`: `name`, `type`), where the resort lists them.
- `lifts` and `slopes` are `[open, total]`, either `null` when the resort doesn't publish it; `km` the open slopes'
  length. `afternoon: true` marks an event that only the afternoon's update had.
- An event comes once a day per resort and `what`. If a later update the same day changes it (more lifts open by
  the afternoon), it comes again with `"update": true`: replace the one you had.
- Skip an event whose `what` you don't know: new kinds may be added, and fields too. An existing field keeps its
  meaning; a change of format gets a new `version`.
- `{"type": "ping", "version": 1}` is a test we send by hand: answer it as any other.

LiftRadar is not an official source: reports can be late or wrong. Link to the resort's page or its own website
rather than presenting the data as certain. What the values mean: <https://liftradar.eu/about.html>.

## Answering

Answer with any `2xx` within 10 seconds; do the work after answering if it takes longer. Anything else (an error,
a redirect, no answer) counts as failed, and the same events come again, with others since, at the next update.
Changes not delivered by the end of the day are dropped, and a subscription whose deliveries have all failed for 3
days is removed. Use `delivery` or the events' `country`/`id`/`what` to
ignore something you've already had.

## Checking the signature

Use the `secret` of your subscription. `X-LiftRadar-Signature` is `t=<unix time>,v1=<signature>`, where the signature
is the hex HMAC-SHA256, with your secret, of `<t>.<the request body exactly as received>`. Check it, and that `t` is
recent (within 5 minutes), before trusting the request:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(secret, header, rawBody) {
  const { t, v1 } = Object.fromEntries(header.split(",").map((part) => part.split("=")));
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
  return fresh && v1?.length === expected.length && timingSafeEqual(Buffer.from(v1), Buffer.from(expected));
}
```

```python
import hashlib, hmac, time

def verify(secret: str, header: str, raw_body: bytes) -> bool:
    parts = dict(part.split("=", 1) for part in header.split(","))
    expected = hmac.new(secret.encode(), f"{parts['t']}.".encode() + raw_body, hashlib.sha256).hexdigest()
    fresh = abs(time.time() - int(parts["t"])) < 300
    return fresh and hmac.compare_digest(parts.get("v1", ""), expected)
```

## Stopping

`DELETE` your subscription (above). If every delivery fails for 3 days, we remove it: subscribe again once your
endpoint is back.
