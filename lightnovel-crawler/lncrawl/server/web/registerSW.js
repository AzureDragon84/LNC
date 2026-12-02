// The app no longer registers a service worker. This runs instead of the old
// registration so an installed client drops its stale precache immediately
// rather than waiting for the next background update check (see sw.js).
// Remove this file and its <script> tag in index.html once you are done.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    registrations.forEach((registration) => registration.unregister());
  });
  if (window.caches) {
    caches.keys().then((keys) => keys.forEach((key) => caches.delete(key)));
  }
}
