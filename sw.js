/* ─────────────────────────────────────────────────────────────────────────────
   Service worker — offline λειτουργία και ενημερώσεις για το «Προανάγνωση».
   Στην εγκατάσταση αποθηκεύει τη σελίδα, τον κώδικα, τα δεδομένα, όλες τις
   εικόνες (2,8 MB), τους 19 ήχους φωνημάτων (0,6 MB) και τις δύο τοπικές
   γραμματοσειρές Inter και Comfortaa (0,14 MB, assets/fonts/, άδεια OFL).
   Η εφαρμογή δεν κάνει κανένα εξωτερικό request (ούτε Google Fonts): μετά την
   πρώτη φόρτωση δουλεύει 100% offline με την ίδια εμφάνιση. Η σελίδα ανοίγει
   από την αποθήκη, χωρίς αναμονή δικτύου· η νέα έκδοση κατεβαίνει ολόκληρη στο
   παρασκήνιο και τότε βγαίνει το μήνυμα «Υπάρχει νέα έκδοση» (src/updates.js).
   Ανεβαίνει το VERSION σε κάθε δημοσίευση· η λίστα ASSETS καλύπτει όλα τα
   δημόσια αρχεία και ελέγχεται πριν από κάθε δημοσίευση (tests/test_ui.py).
   ───────────────────────────────────────────────────────────────────────────── */
const VERSION = 'proanagnosi-v12';
const CACHE = `synoida-proanagnosi-${VERSION}`;
const RUNTIME = 'synoida-proanagnosi-runtime';
const HOME = new URL('./', self.location.href).pathname;
const PAGES = [HOME, `${HOME}index.html`];

const ASSETS = [
  './',
  'apple-touch-icon-v2.png',
  'assets/fonts/Comfortaa.woff2',
  'assets/fonts/Inter.woff2',
  'assets/icons/synoida-32-v2.png',
  'assets/icons/synoida-192-v2.png',
  'assets/icons/synoida-512-v2.png',
  'assets/illustrations-200/apron.webp',
  'assets/illustrations-200/arrow.webp',
  'assets/illustrations-200/attic.webp',
  'assets/illustrations-200/baby.webp',
  'assets/illustrations-200/basin.webp',
  'assets/illustrations-200/belt.webp',
  'assets/illustrations-200/bison.webp',
  'assets/illustrations-200/bow.webp',
  'assets/illustrations-200/bread.webp',
  'assets/illustrations-200/bubble.webp',
  'assets/illustrations-200/butter.webp',
  'assets/illustrations-200/candle.webp',
  'assets/illustrations-200/cardigan.webp',
  'assets/illustrations-200/chickpea.webp',
  'assets/illustrations-200/clock.webp',
  'assets/illustrations-200/coin.webp',
  'assets/illustrations-200/colander.webp',
  'assets/illustrations-200/cork.webp',
  'assets/illustrations-200/crane.webp',
  'assets/illustrations-200/dance.webp',
  'assets/illustrations-200/deckchair.webp',
  'assets/illustrations-200/dinosaur.webp',
  'assets/illustrations-200/dome.webp',
  'assets/illustrations-200/duck.webp',
  'assets/illustrations-200/dwarf.webp',
  'assets/illustrations-200/eggplant.webp',
  'assets/illustrations-200/elephant.webp',
  'assets/illustrations-200/elf.webp',
  'assets/illustrations-200/fairy.webp',
  'assets/illustrations-200/fork-r4.webp',
  'assets/illustrations-200/fridge.webp',
  'assets/illustrations-200/frog.webp',
  'assets/illustrations-200/goat.webp',
  'assets/illustrations-200/gorilla.webp',
  'assets/illustrations-200/guitar.webp',
  'assets/illustrations-200/hairdryer.webp',
  'assets/illustrations-200/harbor.webp',
  'assets/illustrations-200/hill-r4b.webp',
  'assets/illustrations-200/horse.webp',
  'assets/illustrations-200/hose.webp',
  'assets/illustrations-200/hotel.webp',
  'assets/illustrations-200/iron-r4.webp',
  'assets/illustrations-200/juice.webp',
  'assets/illustrations-200/leaf.webp',
  'assets/illustrations-200/lettuce.webp',
  'assets/illustrations-200/melon.webp',
  'assets/illustrations-200/monster.webp',
  'assets/illustrations-200/mustache.webp',
  'assets/illustrations-200/nest.webp',
  'assets/illustrations-200/nose.webp',
  'assets/illustrations-200/padlock.webp',
  'assets/illustrations-200/pig-r7.webp',
  'assets/illustrations-200/radio.webp',
  'assets/illustrations-200/raven.webp',
  'assets/illustrations-200/rhino.webp',
  'assets/illustrations-200/rocket.webp',
  'assets/illustrations-200/ruler.webp',
  'assets/illustrations-200/scale.webp',
  'assets/illustrations-200/sea.webp',
  'assets/illustrations-200/sesame-ring.webp',
  'assets/illustrations-200/shirt.webp',
  'assets/illustrations-200/shrimp.webp',
  'assets/illustrations-200/sky.webp',
  'assets/illustrations-200/snail.webp',
  'assets/illustrations-200/snowflake.webp',
  'assets/illustrations-200/sofa.webp',
  'assets/illustrations-200/spear.webp',
  'assets/illustrations-200/sprayer.webp',
  'assets/illustrations-200/steering-wheel.webp',
  'assets/illustrations-200/straw-mat.webp',
  'assets/illustrations-200/sun.webp',
  'assets/illustrations-200/swallow.webp',
  'assets/illustrations-200/taxi.webp',
  'assets/illustrations-200/teacher.webp',
  'assets/illustrations-200/theater.webp',
  'assets/illustrations-200/treasure-r4.webp',
  'assets/illustrations-200/tree-r7.webp',
  'assets/illustrations-200/tulip.webp',
  'assets/illustrations-200/umbrella.webp',
  'assets/illustrations-200/volleyball.webp',
  'assets/illustrations-200/waterlily.webp',
  'assets/illustrations-200/whale.webp',
  'assets/illustrations-200/wood.webp',
  'assets/illustrations-200/work.webp',
  'assets/illustrations-200/zebra.webp',
  'assets/illustrations/apron.webp',
  'assets/illustrations/arrow.webp',
  'assets/illustrations/attic.webp',
  'assets/illustrations/baby.webp',
  'assets/illustrations/basin.webp',
  'assets/illustrations/belt.webp',
  'assets/illustrations/bison.webp',
  'assets/illustrations/bow.webp',
  'assets/illustrations/bread.webp',
  'assets/illustrations/bubble.webp',
  'assets/illustrations/butter.webp',
  'assets/illustrations/candle.webp',
  'assets/illustrations/cardigan.webp',
  'assets/illustrations/chickpea.webp',
  'assets/illustrations/clock.webp',
  'assets/illustrations/coin.webp',
  'assets/illustrations/colander.webp',
  'assets/illustrations/cork.webp',
  'assets/illustrations/crane.webp',
  'assets/illustrations/dance.webp',
  'assets/illustrations/deckchair.webp',
  'assets/illustrations/dinosaur.webp',
  'assets/illustrations/dome.webp',
  'assets/illustrations/duck.webp',
  'assets/illustrations/dwarf.webp',
  'assets/illustrations/eggplant.webp',
  'assets/illustrations/elephant.webp',
  'assets/illustrations/elf.webp',
  'assets/illustrations/fairy.webp',
  'assets/illustrations/fork-r4.webp',
  'assets/illustrations/fridge.webp',
  'assets/illustrations/frog.webp',
  'assets/illustrations/goat.webp',
  'assets/illustrations/gorilla.webp',
  'assets/illustrations/guitar.webp',
  'assets/illustrations/hairdryer.webp',
  'assets/illustrations/harbor.webp',
  'assets/illustrations/hill-r4b.webp',
  'assets/illustrations/horse.webp',
  'assets/illustrations/hose.webp',
  'assets/illustrations/hotel.webp',
  'assets/illustrations/iron-r4.webp',
  'assets/illustrations/juice.webp',
  'assets/illustrations/leaf.webp',
  'assets/illustrations/lettuce.webp',
  'assets/illustrations/melon.webp',
  'assets/illustrations/monster.webp',
  'assets/illustrations/mustache.webp',
  'assets/illustrations/nest.webp',
  'assets/illustrations/nose.webp',
  'assets/illustrations/padlock.webp',
  'assets/illustrations/pig-r7.webp',
  'assets/illustrations/radio.webp',
  'assets/illustrations/raven.webp',
  'assets/illustrations/rhino.webp',
  'assets/illustrations/rocket.webp',
  'assets/illustrations/ruler.webp',
  'assets/illustrations/scale.webp',
  'assets/illustrations/sea.webp',
  'assets/illustrations/sesame-ring.webp',
  'assets/illustrations/shirt.webp',
  'assets/illustrations/shrimp.webp',
  'assets/illustrations/sky.webp',
  'assets/illustrations/snail.webp',
  'assets/illustrations/snowflake.webp',
  'assets/illustrations/sofa.webp',
  'assets/illustrations/spear.webp',
  'assets/illustrations/sprayer.webp',
  'assets/illustrations/steering-wheel.webp',
  'assets/illustrations/straw-mat.webp',
  'assets/illustrations/sun.webp',
  'assets/illustrations/swallow.webp',
  'assets/illustrations/taxi.webp',
  'assets/illustrations/teacher.webp',
  'assets/illustrations/theater.webp',
  'assets/illustrations/treasure-r4.webp',
  'assets/illustrations/tree-r7.webp',
  'assets/illustrations/tulip.webp',
  'assets/illustrations/umbrella.webp',
  'assets/illustrations/volleyball.webp',
  'assets/illustrations/waterlily.webp',
  'assets/illustrations/whale.webp',
  'assets/illustrations/wood.webp',
  'assets/illustrations/work.webp',
  'assets/illustrations/zebra.webp',
  'assets/sounds/a.wav',
  'assets/sounds/dh.wav',
  'assets/sounds/e.wav',
  'assets/sounds/f.wav',
  'assets/sounds/gh.wav',
  'assets/sounds/i.wav',
  'assets/sounds/k.wav',
  'assets/sounds/kh.wav',
  'assets/sounds/l.wav',
  'assets/sounds/m.wav',
  'assets/sounds/n.wav',
  'assets/sounds/o.wav',
  'assets/sounds/p.wav',
  'assets/sounds/r.wav',
  'assets/sounds/s.wav',
  'assets/sounds/t.wav',
  'assets/sounds/th.wav',
  'assets/sounds/v.wav',
  'assets/sounds/z.wav',
  'data/content.js?v=2026-12-10-pseudowords-r13',
  'favicon.png',
  'index.html',
  'manifest.webmanifest',
  'src/app.js?v=20261226-r18',
  'src/updates.js?v=20261210-r13',
  'synoida-apps-logo.webp',
];

// Ολόκληρη η έκδοση ή τίποτα. Αν ο server δίνει ακόμη την παλιά σελίδα, η εγκατάσταση
// αποτυγχάνει, μένει η προηγούμενη έκδοση και ξαναδοκιμάζεται στο επόμενο άνοιγμα.
async function fill() {
  const cache = await caches.open(CACHE);
  // cache:'no-cache' → πάντα επαλήθευση με τον server, όχι από την HTTP cache.
  await cache.addAll(ASSETS.map((u) => new Request(u, { cache: 'no-cache' })));
  for (const page of ['index.html', './']) {
    const html = await (await cache.match(page)).text();
    if (!html.includes(`name="app-version" content="${VERSION}"`)) throw new Error('old page');
  }
}

self.addEventListener('install', (e) => {
  e.waitUntil(fill().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('synoida-proanagnosi-') && k !== CACHE && k !== RUNTIME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.cache === 'no-store' || req.cache === 'reload') return;
  if (req.mode === 'navigate') {
    // Η σελίδα και ο κώδικάς της έρχονται πάντα από την ίδια έκδοση: ανοίγει αμέσως από την
    // αποθήκη. Άλλες σελίδες της ίδιας διεύθυνσης (π.χ. λίστες ελέγχου) δεν τις αγγίζουμε.
    if (!PAGES.includes(new URL(req.url).pathname)) return;
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const page = await cache.match('index.html') || await cache.match('./');
      if (page) return page;
      // Η συσκευή έσβησε την αποθήκη: ξαναγεμίζει στο παρασκήνιο.
      e.waitUntil(fill().catch(() => {}));
      return fetch(req);
    })());
    return;
  }
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res && res.status === 200 && res.type === 'basic') {
        const copy = res.clone();
        caches.open(RUNTIME).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }))
  );
});
