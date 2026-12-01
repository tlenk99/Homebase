# Homebase

A shared home app for two: calendar and work schedules, to-dos and repeating chores, groceries, bills, notes, a dog log for Mallie, date nights and memories. Installs to the iPhone Home Screen and sends push alerts.

## How it's built
- **App:** plain HTML/JS in `index.html`, hosted on GitHub Pages. `platform.js` connects it to Supabase.
- **Data and sign-in:** Supabase (free plan). Only emails on the invite list can join the household; row-level security keeps everything private to the two of you.
- **Alerts:** `supabase/functions/notify` sends Web Push alerts. A database trigger calls it for new notes, tasks and date nights; a 15-minute scheduled job handles reminders (8 AM summary, Mallie at 10 AM and 7 PM, bills due tomorrow, date night, Monday check-in).

## Setup
1. Create a Supabase project, then run `supabase/setup.sh` with `PROJECT_REF`, `APP_URL` and `INVITES` set. It creates the database, invite list, alert keys and function, and writes `config.js`.
2. Turn on GitHub Pages for this repository (deploy from the `main` branch, root folder).
3. On each iPhone: open the site in Safari, create an account, Share → Add to Home Screen, open it from the icon and tap the bell to turn on alerts.

`config.js` holds only public values. The alert signing key and cron secret stay in Supabase secrets and are never committed.
