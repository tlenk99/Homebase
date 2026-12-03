# Homebase

A shared home app for two: calendar and work schedules, to-dos and repeating chores, groceries, bills, notes, a dog log for Mallie, date nights and memories, and the apartment's lights. Installs to the iPhone Home Screen and sends push alerts.

## How it's built
- **App:** plain HTML/JS in `index.html`, hosted on GitHub Pages. `platform.js` connects it to Supabase.
- **Data and sign-in:** Supabase (free plan). Only emails on the invite list can join the household; row-level security keeps everything private to the two of you.
- **Lights:** the Lights tab is `lights/`: a 3D model of the apartment with scenes, routines and a card per light. It talks to the `supabase/functions/lights` function, which switches the Govee lights through Govee's cloud, so it works from anywhere with no PC on. A job every minute reads the lights and runs each routine's "turn off after N minutes" (it also starts when Alexa sets the lights like the routine). The Govee API key is the Supabase secret `GOVEE_API_KEY`; the lights' device ids are only in the database.
- **Alerts:** `supabase/functions/notify` sends Web Push alerts. A database trigger calls it for new notes, tasks and date nights; a 15-minute scheduled job handles reminders (8 AM summary, Mallie at 10 AM and 7 PM, bills due tomorrow, date night, Monday check-in).

## Setup
1. Create a Supabase project, then run `supabase/setup.sh` with `PROJECT_REF`, `APP_URL` and `INVITES` set. It creates the database, invite list, alert keys and function, and writes `config.js`.
2. Turn on GitHub Pages for this repository (deploy from the `main` branch, root folder).
3. On each iPhone: open the site in Safari, create an account, Share → Add to Home Screen, open it from the icon and tap the bell to turn on alerts.

### Lights
1. Govee Home app → Profile → ⚙ Settings → **Apply for API Key** (it arrives by email). Supabase → Edge Functions → **Secrets** → add `GOVEE_API_KEY` with it.
2. Run the lights part of `supabase/schema.sql` and deploy the function: `./deploy-functions.sh lights`.
3. The lights themselves (names, rooms, Govee device ids), scenes, routines and layout are put in the database once, from the PC app (`tools/export-homebase.js` there). The shared page files in `lights/` are copied from the PC app with its `tools/sync-homebase.js`; `lights/api.js`, `lights/index.html` and `lights/homebase.css` belong to Homebase.

`config.js` holds only public values. The alert signing key and cron secret stay in Supabase secrets and are never committed.
