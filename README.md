# Homebase

A shared home app for two: calendar and work schedules, to-dos and repeating chores, groceries, bills, notes, a dog log for Mallie, date nights and memories, and the apartment's lights. Installs to the iPhone Home Screen and sends push alerts.

## How it's built
Since 2026-12-07 this app runs **the same code as the friends app** ([Homebase-friends](https://github.com/tlenk99/Homebase-friends)), so both get every feature and update. Only `config.js` is this app's own: its Supabase project, and `ownApp: true` (one home, no sign-up, feedback or host tools, its own storage names on the shared github.io address).

- **Updating:** make the change in Homebase-friends, then run `tools/sync-own-app.sh ../homebase` there, commit and push both repos, and redeploy this project's edge functions with `PROJECT_REF=ibofyuvpcjibjozmndns supabase/deploy-functions.sh`.
- **Data and sign-in:** Supabase (free plan); row-level security keeps everything private to this home.
- **Lights:** the Lights tab, through the `lights` function (Govee, LIFX, Philips Hue, Alexa routine buttons, routines with timers, the 3D home with floor plan and rooms). Keys are kept in the database vault.
- **Alerts:** `supabase/functions/notify` sends Web Push alerts (keys are this project's function secrets).
- **The move (2026-12-07):** `supabase/move-to-shared-code.sql` moved the lights, routines and a starting 3D layout from the old light tables (kept as a backup) into the shared ones. The old lights page and functions are in git history before that date.

`config.js` holds only public values. The alert signing key and cron secret stay in Supabase secrets and are never committed.
