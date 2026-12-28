# Start in main chat

The installed app (a phone's home screen) opens in the main agent's chat instead of Home. Browser tabs still open Home,
and so do Home links and reloads inside the app.

If the main chat becomes another session, change `MAIN_SESSION` in `server.ts` (the last id in the chat's address
path), then run `pi-roam apply`.

Off: `pi-roam plugin off luanv.start-in-main-chat`.
