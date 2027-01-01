# Demo data

`demo-data.json` describes the demo city: users of every role and fictional Prishtina
restaurants with their menus. Names of restaurants are invented; streets are real.

Each service seeds only its own part on first start when `SEED_DEMO_DATA=true`:

| Service            | Reads                                                                    |
| ------------------ | ------------------------------------------------------------------------ |
| auth               | `users` (every demo account shares the password in `DEMO_USER_PASSWORD`) |
| restaurant         | `restaurants` with menus and opening hours                               |
| delivery simulator | the vehicle of each courier account in `users`                           |

The restaurant service keeps its own copy of the restaurants in
`services/restaurant/seed/restaurants.json`, so its Docker image can seed without the rest of
the repo. After changing `demo-data.json`, run `pnpm seed:sync` in `services/restaurant`; a test
fails while the copy is out of date.

Ids are fixed UUIDs so the same restaurant owner id appears in both the auth and
restaurant databases. Prices are in euro cents: `450` is €4.50.
Opening hours use `day` 0 (Sunday) to 6 (Saturday) in Prishtina local time; a `close`
earlier than `open` means the restaurant closes after midnight.
