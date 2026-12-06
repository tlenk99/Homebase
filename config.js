/* Public settings. These are safe to publish: the anon key only works together with
   the database's row-level security, and the VAPID key is the public half. */
window.HOMEBASE_CONFIG = {
  supabaseUrl: "https://ibofyuvpcjibjozmndns.supabase.co",
  supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imlib2Z5dXZwY2ppYmpvem1uZG5zIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYwOTE3OTcsImV4cCI6MjExMTY2Nzc5N30.kNvpP18yYTNwi3TmJI1w_75xLEDQyYwLpVRKvAUCyc4",
  vapidPublicKey: "BPPLRChnFYYaN128PUefrIOQtk-FbRFiY5mHqMrkDvv5ggBH5O1uvNYn8xBeGK-rcImyKwX960iSqixOxO4t-B8",
  aiEnabled: false,
  // Google sign-in for the optional "Find in my Gmail" (public client ID; the app is in Google's test mode)
  googleClientId: "1086796090735-vf6iq0iotg6uc1iubpef6ipd9p48qdn1.apps.googleusercontent.com",
};
