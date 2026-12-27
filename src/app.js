// =========================================================
// SYLLABLE CARDS  (CV from PDF + ου cards)
// =========================================================
// Canonical content is maintained in data/content.json and validated before release.
const SYLLABLES = window.PROANAGNOSI_CONTENT.syllables;
const WORDS = window.PROANAGNOSI_CONTENT.words;
const PHONEMES = window.PROANAGNOSI_CONTENT.phonemes;
const PHONEME_WORDS = window.PROANAGNOSI_CONTENT.phonemeWords;

// Εγκεκριμένες ψευδολέξεις (data/content.json): ίδια μορφή με WORDS/PHONEME_WORDS, ανά μήκος.
const PSEUDO_BANK = window.PROANAGNOSI_CONTENT.pseudoWords || { syllables: {}, phonemes: {} };

// =========================================================
// APP STATE
// =========================================================
const $  = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));

let selected      = { length: null, mode: null };
let currentWord   = null;
let currentLength = null;
let currentMode   = null;
let selectedCardEl = null;
let greekVoice    = null;

// =========================================================
// ΗΧΟΙ ΦΩΝΗΜΑΤΩΝ · ηχογραφημένα WAV (ίδια με το Γράφω γράμματα), όχι TTS:
// το TTS θα έλεγε το όνομα του γράμματος («βήτα») αντί για τον ήχο /v/.
// Web Audio (fetch + decode, χωρίς Range requests μέσω service worker) και
// HTMLAudioElement όπου δεν υπάρχει Web Audio ή σε file://.
// =========================================================
const PHONEME_SOUNDS = {
  "α": "a", "β": "v", "γ": "gh", "δ": "dh", "ε": "e", "ζ": "z", "θ": "th", "ι": "i", "κ": "k", "λ": "l",
  "μ": "m", "ν": "n", "ο": "o", "π": "p", "ρ": "r", "σ": "s", "τ": "t", "φ": "f", "χ": "kh"
};

const SOUND_STALL_MS = 4000;

class PhonemeAudio {
  constructor(basePath) {
    this.base = basePath;
    this.ctx = null;
    this.raw = new Map();       // key → ArrayBuffer (χωρίς decode)
    this.buffers = new Map();   // key → AudioBuffer
    this.elements = new Map();  // key → HTMLAudioElement
    this._fetching = new Map(); // key → { pending, at }
    this._preparing = new Map();
    this._retry = new Set();
    this._playRequest = 0;
    this._source = null;
    this._activeElement = null;
    this._resume = null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    // Σε file:// το fetch αποτυγχάνει· το <audio> παίζει κανονικά.
    this.useWebAudio = typeof Ctx === "function" && location.protocol !== "file:";
  }

  _url(key) { return `${this.base}${key}.wav`; }

  /** Σύγχρονα μέσα σε χειρονομία χρήστη. Καλύπτει και το "interrupted" του iOS μετά από κλείδωμα οθόνης. */
  unlock() {
    if (this.ctx && this.ctx.state === "closed") this.ctx = null;
    if (this.useWebAudio && !this.ctx) {
      try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); }
      catch (e) { this.useWebAudio = false; }
    }
    if (this.ctx && this.ctx.state !== "running") {
      try { this._resume = Promise.resolve(this.ctx.resume()).then(() => true, () => false); }
      catch (e) { this._resume = Promise.resolve(false); }
    }
  }

  /** Λήψη που κρέμεται (αδύναμο Wi-Fi): το επόμενο πάτημα ζητά ξανά τον ήχο αντί να την περιμένει. */
  _stalled(key) {
    const load = this._fetching.get(key);
    return !!load && performance.now() - load.at >= SOUND_STALL_MS;
  }

  async _loadRaw(key) {
    if (this.raw.has(key)) return this.raw.get(key);
    if (this._fetching.has(key) && !this._stalled(key)) return this._fetching.get(key).pending;
    const pending = (async () => {
      const res = await fetch(this._url(key), this._retry.has(key) ? { cache: "reload" } : undefined);
      if (!(res && res.status >= 200 && res.status < 300)) throw new Error(`Audio HTTP ${res && res.status}`);
      const type = res.headers && res.headers.get("content-type");
      if (type && type.includes("text/html")) throw new Error("Audio response is HTML");
      const bytes = await res.arrayBuffer();
      if (!bytes.byteLength) throw new Error("Audio response is empty");
      this.raw.set(key, bytes);
      return bytes;
    })();
    this._fetching.set(key, { pending, at: performance.now() });
    try { return await pending; }
    catch (error) { this._retry.add(key); throw error; }
    finally { if (this._fetching.get(key)?.pending === pending) this._fetching.delete(key); }
  }

  _audioElement(key) {
    if (!this.elements.has(key)) {
      const a = new Audio(this._url(key));
      a.preload = "auto";
      this.elements.set(key, a);
    }
    return this.elements.get(key);
  }

  /** Προθέρμανση: μόνο fetch (από την αποθήκη του service worker), χωρίς AudioContext/decode. */
  preload(keys) {
    const unique = [...new Set(keys.filter(Boolean))];
    return Promise.all(unique.map(async k => {
      try {
        if (!this.useWebAudio) { this._audioElement(k); return; }
        if (this.raw.has(k) || this.buffers.has(k)) return;
        await this._loadRaw(k);
      } catch (e) { /* ξαναδοκιμάζεται στο πάτημα */ }
    }));
  }

  async _ensure(key) {
    if (this.buffers.has(key)) return;
    if (this._preparing.has(key) && !this._stalled(key)) return this._preparing.get(key);
    const pending = (async () => {
      let bytes;
      try {
        bytes = await this._loadRaw(key);
        // Το decodeAudioData μπορεί να «καταναλώσει» το buffer: ποτέ το αποθηκευμένο.
        const buf = await this.ctx.decodeAudioData(bytes.slice(0));
        if (!(buf && buf.duration > 0)) throw new Error("Decoded audio is empty");
        this.buffers.set(key, buf);
        this.raw.delete(key);
        this._retry.delete(key);
      } catch (error) {
        if (this.raw.get(key) === bytes) this.raw.delete(key);
        this._retry.add(key);
        throw error;
      }
    })();
    this._preparing.set(key, pending);
    try { return await pending; }
    finally { if (this._preparing.get(key) === pending) this._preparing.delete(key); }
  }

  _stopPlayback() {
    try { if (this._source) this._source.stop(); } catch (e) {}
    this._source = null;
    if (this._activeElement) { try { this._activeElement.pause(); } catch (e) {} }
    this._activeElement = null;
  }

  /** Ακυρώνει ό,τι παίζει και ό,τι περιμένει ακόμη decode. */
  stop() {
    this._playRequest++;
    this._stopPlayback();
  }

  async _playElement(key, request) {
    const element = this._audioElement(key);
    this._activeElement = element;
    try {
      element.currentTime = 0;
      await element.play();
      return request === this._playRequest;
    } catch (e) {
      if (this.elements.get(key) === element) this.elements.delete(key);
      if (this._activeElement === element) this._activeElement = null;
      throw e;
    }
  }

  /** true = ξεκίνησε· false = απέτυχε ή το αντικατέστησε νεότερο πάτημα. Ποτέ TTS ως εφεδρεία. */
  async play(key) {
    const request = ++this._playRequest;
    this._stopPlayback();
    this.unlock(); // σύγχρονα, μέσα στη χειρονομία
    try {
      if (!this.useWebAudio || !this.ctx) return await this._playElement(key, request);
      try {
        await this._ensure(key);
      } catch (e) {
        if (request !== this._playRequest) return false;
        console.warn("phoneme decode failed, trying <audio>:", key, e);
        return await this._playElement(key, request);
      }
      if (request !== this._playRequest) return false;
      if (this.ctx.state !== "running" && this._resume && !(await this._resume)) return false;
      if (request !== this._playRequest) return false;
      const buf = this.buffers.get(key);
      if (!buf) return false;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const gain = this.ctx.createGain();
      // Τα αρχεία έχουν ήδη ομαλά άκρα: μόνο 2/4 ms προστασία από clicks, ώστε
      // να μένει άθικτη η αρχή των σύντομων κλειστών (κ, π, τ).
      const t0 = this.ctx.currentTime, dur = buf.duration;
      const atk = 0.002, rel = Math.min(0.004, dur * 0.1);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(1.0, t0 + atk);
      gain.gain.setValueAtTime(1.0, t0 + Math.max(atk, dur - rel));
      gain.gain.linearRampToValueAtTime(0.0001, t0 + dur);
      src.connect(gain).connect(this.ctx.destination);
      src.start(0);
      this._source = src;
      src.onended = () => { if (this._source === src) this._source = null; };
      return true;
    } catch (e) {
      console.warn("phoneme play failed:", key, e);
      return false;
    }
  }
}
const phonemeAudio = new PhonemeAudio("assets/sounds/");

// =========================================================
// ΕΛΛΗΝΙΚΗ ΦΩΝΗ TTS · χωρίς ψευδή συναγερμό σε iPad Safari
// =========================================================
// "loading": getVoices() κενό (συχνό στο Safari ενώ το el-GR παίζει) → καμία προειδοποίηση.
// "missing": μη κενή λίστα χωρίς el και επιβεβαίωση μετά από 1,5 s, ή σφάλμα γλώσσας/φωνής στην εκφώνηση.
const HAS_TTS = "speechSynthesis" in window && typeof SpeechSynthesisUtterance === "function";
let voiceState = HAS_TTS ? "loading" : "unsupported";
let voiceRecheckTimer = null;

function findGreekVoice() {
  let voices = [];
  try { voices = speechSynthesis.getVoices() || []; } catch (e) {}
  const greek = voices.filter(v => /^el(-|_|$)/i.test(v.lang));
  return { count: voices.length, voice: greek.find(v => v.localService) || greek[0] || null };
}

function loadVoices() {
  if (!HAS_TTS) return;
  const found = findGreekVoice();
  greekVoice = found.voice;
  if (greekVoice) {
    clearTimeout(voiceRecheckTimer);
    voiceRecheckTimer = null;
    setVoiceState("ready");
  } else if (found.count > 0 && voiceState !== "missing" && !voiceRecheckTimer) {
    voiceRecheckTimer = setTimeout(() => {
      voiceRecheckTimer = null;
      const again = findGreekVoice();
      greekVoice = again.voice;
      if (greekVoice) setVoiceState("ready");
      else if (again.count > 0) setVoiceState("missing");
    }, 1500);
  }
}

function setVoiceState(state) {
  voiceState = state;
  renderVoiceWarn();
}

const VOICE_TEXT = {
  missing: "Δεν βρέθηκε ελληνική φωνή στη συσκευή",
  unsupported: "Η συσκευή δεν υποστηρίζει εκφώνηση"
};
function voiceProblem() { return voiceState === "missing" || voiceState === "unsupported"; }

function renderVoiceWarn() {
  const el = document.getElementById("voice-warn");
  if (!el) return;
  el.hidden = !voiceProblem();
  el.textContent = voiceState === "unsupported"
    ? "Η συσκευή δεν υποστηρίζει εκφώνηση λέξεων. Οι ήχοι των φωνημάτων λειτουργούν κανονικά."
    : "Δεν βρέθηκε ελληνική φωνή στη συσκευή, οπότε οι λέξεις μπορεί να μην ακούγονται σωστά. Πρόσθεσε ελληνική φωνή από τις ρυθμίσεις της συσκευής.";
}

if (HAS_TTS) {
  speechSynthesis.onvoiceschanged = loadVoices;
  loadVoices();
}

// Κύματα στο «Άκουσε» μόνο όσο ακούγεται η λέξη-στόχος. Το όριο χρόνου καλύπτει browser που δεν στέλνει τέλος.
const TALK_MAX_MS = 8000;
let talkingUtterance = null;
let talkTimer = null;
function setTalking(on) {
  clearTimeout(talkTimer);
  document.body.classList.toggle("talking", on);
  if (on) talkTimer = setTimeout(() => setTalking(false), TALK_MAX_MS);
}
function stopSpeech() {
  talkingUtterance = null;
  setTalking(false);
  if (HAS_TTS) speechSynthesis.cancel();
}
function speakWord() {
  speak(currentWord.text, true);
}

function speak(text, isWord = false) {
  phonemeAudio.stop();
  if (!HAS_TTS) return;
  if (!greekVoice) loadVoices();
  stopSpeech();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "el-GR";
  if (greekVoice) u.voice = greekVoice;
  u.rate = 0.85;
  if (isWord) {
    talkingUtterance = u;
    u.onstart = () => { if (talkingUtterance === u) setTalking(true); };
    u.onend = () => { if (talkingUtterance === u) setTalking(false); };
  }
  u.onerror = e => {
    if (talkingUtterance === u) setTalking(false);
    if (e && (e.error === "language-unavailable" || e.error === "voice-unavailable")) setVoiceState("missing");
  };
  speechSynthesis.speak(u);
}

// Σύντομο μήνυμα στη γραμμή κατάστασης όταν πατηθεί «Άκουσε» χωρίς ελληνική φωνή· ποτέ alert().
let voiceNoticeTimer = null;
let voiceNoticeEl = null;
function showVoiceNotice(el) {
  clearVoiceNotice();
  voiceNoticeEl = el;
  el.dataset.prev = el.textContent;
  el.textContent = VOICE_TEXT[voiceState];
  voiceNoticeTimer = setTimeout(clearVoiceNotice, 3500);
}
function clearVoiceNotice() {
  clearTimeout(voiceNoticeTimer);
  voiceNoticeTimer = null;
  const el = voiceNoticeEl;
  voiceNoticeEl = null;
  if (!el) return;
  if (Object.values(VOICE_TEXT).includes(el.textContent)) el.textContent = el.dataset.prev || "";
  delete el.dataset.prev;
}
function speakTarget(noticeEl) {
  if (!currentWord) return;
  closePeek();
  if (voiceProblem()) showVoiceNotice(noticeEl);
  speakWord();
}

let autoNextTimer = null;

function clearAutoNext() {
  if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
}

// =========================================================
// ΕΠΙΒΡΑΒΕΥΣΗ · αντιγραφή του μηχανισμού «Σωστό!» / «Μπράβο!» του Χτίζω πρόταση
// (src/reward.js και celebrate() του app.js). Μία απόκλιση: αν το onCelebrate ακυρώσει
// την επιβράβευση (λάθος σειρά), δεν προγραμματίζεται επόμενη λέξη.
// =========================================================
const HOLD_MS = 1000;
const NEXT_MS = 2000;
class Reward {
  constructor({ready,onHold=()=>{},onCancelHold=()=>{},onCelebrate,onNext,onReset=()=>{},clock=globalThis}) {
    Object.assign(this,{ready,onHold,onCancelHold,onCelebrate,onNext,onReset,clock});this.phase='idle';this.timer=null;this.input=null;
  }
  start(input){if(this.phase!=='idle'||!this.ready())return false;this.phase='holding';this.input=input;this.onHold();this.timer=this.clock.setTimeout(()=>{
    this.timer=null;if(!this.ready()){this.cancel();return;}this.phase='celebrating';this.input=null;this.onCancelHold();this.onCelebrate();
    if(this.phase!=='celebrating')return;
    this.timer=this.clock.setTimeout(()=>{this.timer=null;this.phase='idle';this.onReset();this.onNext();},NEXT_MS);
  },HOLD_MS);return true;}
  cancelHold(){if(this.phase==='holding')this.cancel();}
  cancel(){this.clock.clearTimeout(this.timer);this.timer=null;this.phase='idle';this.input=null;this.onCancelHold();this.onReset();}
}
let layer = null;
let celebrating = false;

function celebrate(){
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches,colors=['#8DC63F','#00AEEF','#F7941D','#ED1C24'];
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v)),reading=isReading();
  const tray=reading?readingTray():$("#palette-a").getBoundingClientRect();
  layer=document.createElement('div');layer.className='success-celebration'+(reduced?' reduced':'');layer.setAttribute('aria-hidden','true');
  layer.style.setProperty('--y',Math.round(clamp(tray.top+tray.height/2,90,innerHeight-(reading?46:90)))+'px');
  layer.innerHTML='<div class="success-emblem"><span class="success-check"><svg viewBox="0 0 24 24"><path d="m5.5 12.5 4.3 4.3L18.5 8"/></svg></span><strong></strong></div>';
  [...'Μπράβο!'].forEach((letter,i)=>{const el=document.createElement('span');el.textContent=letter;el.style.color=colors[i%4];el.style.setProperty('--i',i);layer.querySelector('strong').append(el);});
  activeScreen().querySelectorAll(".slot, .read-card").forEach((el,i)=>el.style.setProperty('--i',i));
  document.body.append(layer);
  if(reading)showWholeWord();
  // Κομφετί από τις δύο κάτω γωνίες, μόνο στα πλάγια της λέξης (στο κινητό δεν υπάρχει χώρος, άρα χωρίς κομφετί) και κάτω από τη λέξη-στόχο.
  const side=Math.max(24,(tray.width-layer.querySelector('.success-emblem').offsetWidth)/2-50),rise=clamp(tray.height,150,300);
  if(!reduced&&side>24)for(let i=0;i<40;i++){
    const right=i%2,step=(i*7)%20,piece=document.createElement('i'),bit=document.createElement('b');
    piece.style.left=(right?tray.right-24:tray.left+24)+'px';piece.style.top=clamp(tray.bottom-8,120,innerHeight-16)+'px';
    piece.style.setProperty('--dx',(right?-1:1)*Math.round(step/19*side)+'px');
    bit.className=i%3===0?'round':i%5===0?'big':'';bit.style.background=colors[((i>>1)+(i>>3))%4];
    bit.style.setProperty('--up',-Math.round(rise*(.45+((i*11)%20)*.03))+'px');bit.style.setProperty('--turn',(right?-1:1)*(200+i*17)+'deg');
    piece.style.setProperty('--delay',120+(i%8)*28+'ms');piece.append(bit);layer.prepend(piece);
  }
}

// Ανάγνωση: ο χώρος κάτω από τα κουμπιά είναι η θέση για το «Μπράβο!».
function readingTray(){
  const box=$("#screen-mode-b .word-actions").getBoundingClientRect(),top=$("#check-btn-b").getBoundingClientRect().bottom+12,bottom=innerHeight-12;
  return {left:box.left,right:box.right,width:box.width,top,bottom,height:bottom-top};
}
// Ολόκληρη η λέξη, με τον τόνο της, στον χώρο πάνω από τις κάρτες.
function showWholeWord(){
  const top=$("#screen-mode-b .top-bar").getBoundingClientRect().bottom,row=$("#read-row").getBoundingClientRect(),word=document.createElement('strong');
  word.className='whole-word';word.textContent=currentWord.text;
  layer.append(word);
  const size=Math.max(32,Math.min(96,(row.top-top)*.62)); // στο κινητό ο χώρος είναι λίγος: η λέξη πρέπει να διαβάζεται
  word.style.fontSize=size+'px';
  word.style.top=Math.round(Math.min((top+row.top)/2,row.top-3-word.offsetHeight/2))+'px';
  if(word.offsetWidth>innerWidth-40)word.style.fontSize=size*(innerWidth-40)/word.offsetWidth+'px';
}

function accentSyllable(t) {
  if (t.includes("ου")) return t.replace("ου", "ού");
  return t.replace("α", "ά").replace("ε", "έ").replace("ι", "ί").replace("ο", "ό");
}

function speakSyllable(t) {
  speak(accentSyllable(t));
}

// Φώνημα κάρτας: τα 19 από WAV, το «ου» ως τονισμένο «ού» από TTS. Κανένα όνομα γράμματος.
function speakPhoneme(id) {
  if (!settings.phonemeAudio) return;
  const key = PHONEME_SOUNDS[id];
  if (key) {
    stopSpeech();
    phonemeAudio.play(key);
  } else if (id === "ου") {
    speakSyllable("ου");
  }
}

function preloadPhonemes(ids) {
  if (!settings.phonemeAudio) return;
  phonemeAudio.preload(ids.map(id => PHONEME_SOUNDS[id]));
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// =========================================================
// HOME SCREEN
// =========================================================
const SYLLABLE_LENGTHS = [2, 3, 4, 5, 6];
const PHONEME_LENGTHS  = [4, 5, 6, 7, 8, 9, 10];

const MODES = {
  A: { kind: "build", unit: "syllable", lengths: SYLLABLE_LENGTHS, bank: WORDS },
  B: { kind: "read",  unit: "syllable", lengths: SYLLABLE_LENGTHS, bank: WORDS },
  C: { kind: "build", unit: "phoneme",  lengths: PHONEME_LENGTHS,  bank: PHONEME_WORDS },
  D: { kind: "read",  unit: "phoneme",  lengths: PHONEME_LENGTHS,  bank: PHONEME_WORDS }
};
const MODE_NAMES = { A: "Φτιάξε τη λέξη", B: "Διάβασε τη λέξη", C: "Φτιάξε με φωνήματα", D: "Διάβασε με φωνήματα" };

function getMode(mode = currentMode) {
  return MODES[mode] || MODES.A;
}

function isPhonemeMode(mode = currentMode) {
  return getMode(mode).unit === "phoneme";
}

function setLengthOptions(mode) {
  const config = getMode(mode || "A");
  $("#length-label").textContent = config.unit === "phoneme" ? "Πόσα φωνήματα" : "Πόσες συλλαβές";
  const container = $("#length-choices");
  container.innerHTML = config.lengths
    .map(n => `<button class="choice-btn" data-len="${n}">${n}</button>`)
    .join("");
  $$("#length-choices .choice-btn").forEach(b => {
    b.addEventListener("click", () => {
      $$("#length-choices .choice-btn").forEach(x => x.classList.remove("selected"));
      b.classList.add("selected");
      selected.length = parseInt(b.dataset.len, 10);
      updateStartBtn();
    });
  });
  // Reset length selection whenever the option set changes
  selected.length = null;
  updateStartBtn();
}

// Initial render (syllable lengths by default)
setLengthOptions(null);

$$("#mode-choices .choice-btn").forEach(b => {
  b.addEventListener("click", () => {
    $$("#mode-choices .choice-btn").forEach(x => x.classList.remove("selected"));
    b.classList.add("selected");
    const newMode = b.dataset.mode;
    const prevLengths = selected.mode ? getMode(selected.mode).lengths : SYLLABLE_LENGTHS;
    const nextLengths = getMode(newMode).lengths;
    selected.mode = newMode;
    if (prevLengths.join() !== nextLengths.join()) setLengthOptions(newMode);
    updateStartBtn();
  });
});

// =========================================================
// SETTINGS  (⚙️ — persisted in localStorage)
// =========================================================
const SETTINGS_KEY = "proanagnosi_settings";
const MODE_KEYS = ["A", "B", "C", "D"];
const DEFAULT_SETTINGS = { extra: "auto", pseudo: { A: false, B: false, C: false, D: false }, phonemeAudio: true, pictures: true, motion: true };
const settings = { extra: DEFAULT_SETTINGS.extra, pseudo: { ...DEFAULT_SETTINGS.pseudo }, phonemeAudio: DEFAULT_SETTINGS.phonemeAudio, pictures: DEFAULT_SETTINGS.pictures, motion: DEFAULT_SETTINGS.motion };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}); } catch (e) {}
// Παλιά μορφή (ενιαίος διακόπτης πέμπτης δραστηριότητας) δεν χρησιμοποιείται πλέον.
delete settings.pseudowords;
if (!settings.pseudo || typeof settings.pseudo !== "object") settings.pseudo = {};
for (const m of MODE_KEYS) settings.pseudo[m] = settings.pseudo[m] === true;
// Παλιές αποθηκευμένες ρυθμίσεις (πριν την r15) δεν έχουν phonemeAudio: προεπιλογή ενεργό.
settings.phonemeAudio = settings.phonemeAudio !== false;
settings.pictures = settings.pictures !== false;
settings.motion = settings.motion !== false;
function isPseudo(mode = currentMode) { return !!settings.pseudo[mode]; }

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
}

function isDefaultSettings() {
  return String(settings.extra) === DEFAULT_SETTINGS.extra
    && MODE_KEYS.every(m => settings.pseudo[m] === DEFAULT_SETTINGS.pseudo[m])
    && settings.phonemeAudio === DEFAULT_SETTINGS.phonemeAudio
    && settings.pictures === DEFAULT_SETTINGS.pictures
    && settings.motion === DEFAULT_SETTINGS.motion;
}

function updateResetBtn() {
  $("#reset-settings").disabled = isDefaultSettings();
}

// Ένδειξη ψευδολέξεων: στα κουμπιά της Αρχικής ανά δραστηριότητα και στην κεφαλίδα της άσκησης.
function renderPseudoBadges() {
  $$("#mode-choices [data-mode]").forEach(b => {
    const tag = b.querySelector(".pseudo-tag");
    if (tag) tag.hidden = !isPseudo(b.dataset.mode);
  });
  const inExercise = !!currentMode && isPseudo();
  $("#pseudo-badge-a").hidden = !inExercise;
  $("#pseudo-badge-b").hidden = !inExercise;
}

// Εικόνες στις κάρτες: χωρίς αυτές μένει μόνο το γράμμα, μεγαλύτερο.
function applyPictures() {
  document.body.classList.toggle("letters-only", !settings.pictures);
}

// Χωρίς κίνηση: ούτε κύματα ούτε παλμός. Η αντίδραση στο πάτημα μένει.
function applyMotion() {
  document.body.classList.toggle("still", !settings.motion);
}

function applySettings() {
  applyPictures();
  applyMotion();
  updateStartBtn();
  renderPseudoBadges();
  renderVoiceWarn();
}

function closeSettings() {
  if ($("#settings-modal").hidden) return;
  $("#settings-modal").hidden = true;
  ignoreSecondTap();
}

// Επιπλέον κάρτες: "auto" = ο υπάρχων κανόνας ανά μήκος, αλλιώς σταθερός αριθμός 0-8.
const EXTRA_VALUES = ["auto", "0", "2", "4", "6", "8"];
if (!EXTRA_VALUES.includes(String(settings.extra))) settings.extra = "auto";

function autoDistractorCount(targetLength, phonemeMode) {
  if (phonemeMode) {
    if (targetLength <= 4) return 5;
    if (targetLength <= 6) return 6;
    if (targetLength <= 8) return 7;
    return 8;
  }
  if (targetLength <= 2) return 4;
  if (targetLength === 3) return 5;
  return 6;
}

function distractorCountFor(targetLength, phonemeMode) {
  if (settings.extra === "auto") return autoDistractorCount(targetLength, phonemeMode);
  return Number(settings.extra);
}

function renderExtraChoices() {
  $$("#extra-choices .choice-btn").forEach(b => {
    const on = b.dataset.extra === String(settings.extra);
    b.classList.toggle("selected", on);
    b.setAttribute("aria-pressed", String(on));
  });
  $("#extra-note").textContent = settings.extra === "auto"
    ? "4–6 στις συλλαβές και 5–8 στα φωνήματα, ανάλογα με το μήκος της λέξης."
    : settings.extra === "0" ? "Μόνο τα σωστά κομμάτια." : `Πάντα ${settings.extra} παραπάνω από τα σωστά κομμάτια.`;
}

function syncSettingsUI() {
  $("#toggle-pseudo").checked = isPseudo();
  $("#pseudo-activity").textContent = MODE_NAMES[currentMode] || "";
  $("#toggle-phoneme-audio").checked = settings.phonemeAudio;
  $("#toggle-pictures").checked = settings.pictures;
  $("#toggle-motion").checked = settings.motion;
  renderExtraChoices();
  renderVoiceWarn();
  updateResetBtn();
}

function openSettings() {
  closePeek();
  syncSettingsUI();
  $("#settings-modal").hidden = false;
  ignoreSecondTap();
  $("#settings-close").focus({ preventScroll: true });
}

$$('[data-action="settings"]').forEach(b => b.addEventListener("click", openSettings));
$("#settings-close").addEventListener("click", closeSettings);
$("#settings-close-x").addEventListener("click", closeSettings);
$("#extra-choices").addEventListener("click", e => {
  const b = e.target.closest("[data-extra]");
  if (!b) return;
  settings.extra = b.dataset.extra;
  saveSettings();
  renderExtraChoices();
  updateResetBtn();
  refreshPaletteIfPlaying();
});
$("#settings-modal").addEventListener("click", e => {
  if (e.target === $("#settings-modal")) closeSettings();
});
document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  closePeek();
  if (!$("#settings-modal").hidden) closeSettings();
});
$("#toggle-pseudo").addEventListener("change", e => {
  if (!currentMode) return;
  settings.pseudo[currentMode] = e.target.checked;
  saveSettings();
  updateResetBtn();
  // Αλλάζει ο τύπος λέξης, άρα ξεκινά αμέσως νέα λέξη του νέου τύπου (και ανανεώνεται η ένδειξη).
  startRound(currentLength, currentMode);
});
$("#toggle-phoneme-audio").addEventListener("change", e => {
  settings.phonemeAudio = e.target.checked;
  saveSettings();
  updateResetBtn();
  if (settings.phonemeAudio) preloadVisiblePhonemes();
  else phonemeAudio.stop();
  syncReadAudioUI();
});
$("#toggle-pictures").addEventListener("change", e => {
  settings.pictures = e.target.checked;
  saveSettings();
  updateResetBtn();
  applyPictures();
});

$("#toggle-motion").addEventListener("change", e => {
  settings.motion = e.target.checked;
  saveSettings();
  updateResetBtn();
  applyMotion();
});

// Επαναφορά όλων των ρυθμίσεων (όλες οι δραστηριότητες). Το συρτάρι μένει ανοιχτό για επιβεβαίωση.
function resetSettings() {
  const playing = !!currentMode && $("#screen-home").hidden;
  const prevPseudo = isPseudo();
  const prevExtra = String(settings.extra);
  const prevAudio = settings.phonemeAudio;
  settings.extra = DEFAULT_SETTINGS.extra;
  settings.pseudo = { ...DEFAULT_SETTINGS.pseudo };
  settings.phonemeAudio = DEFAULT_SETTINGS.phonemeAudio;
  settings.pictures = DEFAULT_SETTINGS.pictures;
  settings.motion = DEFAULT_SETTINGS.motion;
  applyPictures();
  applyMotion();
  saveSettings();
  syncSettingsUI();
  renderPseudoBadges();
  $("#settings-close").focus({ preventScroll: true });
  if (!playing) return;
  if (prevPseudo !== isPseudo()) { startRound(currentLength, currentMode); return; }
  if (prevExtra !== settings.extra) refreshPaletteIfPlaying();
  if (prevAudio !== settings.phonemeAudio) { preloadVisiblePhonemes(); syncReadAudioUI(); }
}
$("#reset-settings").addEventListener("click", resetSettings);
applySettings();

function updateStartBtn() {
  $("#start-btn").disabled = !(selected.length && selected.mode);
}

$("#start-btn").addEventListener("click", () => {
  if (!selected.length || !selected.mode) return;
  // Ξεκλείδωμα ήχου μέσα στη χειρονομία (iPad Safari), πριν από τα πατήματα στις κάρτες φωνημάτων.
  if (isPhonemeMode(selected.mode) && settings.phonemeAudio) phonemeAudio.unlock();
  startRound(selected.length, selected.mode);
});

$$(".back-btn").forEach(b => b.addEventListener("click", goHome));
const DOUBLE_TAP_MS = 400;
const DOUBLE_TAP_PX = 45;
// Όταν ένα πάτημα αλλάζει οθόνη ή ανοιγοκλείνει τις ρυθμίσεις, το δεύτερο ενός διπλού δεν περνά σε ό,τι
// φάνηκε κάτω από το δάχτυλο. Αγνοείται μόνο στο ίδιο σημείο: πάτημα αλλού μετρά αμέσως.
// Ο χρόνος μετρά από την αλλαγή και δεν ανανεώνεται, ώστε τίποτα να μη μένει κλειδωμένο.
let press = { x: 0, y: 0, ignored: false };
let second = { x: 0, y: 0, until: -Infinity };
function ignoreSecondTap() {
  second = { x: press.x, y: press.y, until: performance.now() + DOUBLE_TAP_MS };
}
function stopTap(e) { e.preventDefault(); e.stopImmediatePropagation(); }
window.addEventListener("pointerdown", e => {
  const ignored = performance.now() < second.until && Math.hypot(e.clientX - second.x, e.clientY - second.y) < DOUBLE_TAP_PX;
  press = { x: e.clientX, y: e.clientY, ignored };
  if (ignored) stopTap(e);
}, true);
// detail 0: πληκτρολόγιο ή βοήθημα, ποτέ διπλό πάτημα.
window.addEventListener("click", e => { if (press.ignored && e.detail !== 0) stopTap(e); }, true);

// Το διπλό πάτημα μετρά ως ένα, ώστε να μη χάνεται μία λέξη από τον κύκλο.
let lastNewWord = -Infinity;
$$(".new-word-btn").forEach(b => b.addEventListener("click", () => {
  const now = performance.now();
  if (now - lastNewWord < DOUBLE_TAP_MS) return;
  lastNewWord = now;
  b.classList.remove("spin");
  void b.offsetWidth;
  b.classList.add("spin");
  startRound(currentLength, currentMode);
}));

// Το Safari στο iPad δείχνει το :active των κουμπιών μόνο αν υπάρχει touchstart.
document.addEventListener("touchstart", () => {}, { passive: true });

// Helpers for mode-aware lookups
function getCurrentDict()  { return isPhonemeMode() ? PHONEMES : SYLLABLES; }
function getTargetParts(w) { return isPhonemeMode() ? (w || currentWord).phonemes : (w || currentWord).syllables; }

// Η κύλιση γίνεται μέσα στο .app-shell: κάθε άλλη οθόνη ανοίγει από την αρχή της.
function showScreen(id) {
  if (!$(id).hidden) return;
  ["#screen-home", "#screen-mode-a", "#screen-mode-b"].forEach(s => { $(s).hidden = s !== id; });
  $(".app-shell").scrollTop = 0;
  ignoreSecondTap();
}

function goHome() {
  clearAutoNext();
  if (typeof reward !== "undefined") reward.cancel();
  cancelDrag();
  closePeek();
  clearVoiceNotice();
  phonemeAudio.stop();
  stopSpeech();
  renderPseudoBadges();
  showScreen("#screen-home");
}

// =========================================================
// ΛΕΞΕΙΣ ΚΑΙ ΨΕΥΔΟΛΕΞΕΙΣ · «σακούλα» ανά δραστηριότητα και μήκος
// =========================================================
// Καμία λέξη δεν επαναλαμβάνεται πριν εμφανιστούν όλες του μήκους. Στο νέο ανακάτεμα
// η πρώτη δεν είναι ποτέ η τελευταία του προηγούμενου κύκλου. Χωριστές σακούλες για
// πραγματικές λέξεις και ψευδολέξεις, ώστε η εναλλαγή να μη μηδενίζει τον κύκλο.
const wordBags = {};
const pseudoBags = {};

function nextFromBag(bags, key, list) {
  if (!list || !list.length) return null;
  const state = bags[key] || (bags[key] = { bag: [], last: null });
  if (!state.bag.length) {
    const bag = shuffle(list.map((_, i) => i));
    const next = bag.length - 1; // pop() παίρνει από το τέλος
    if (next > 0 && bag[next] === state.last) {
      const j = Math.floor(Math.random() * next);
      [bag[j], bag[next]] = [bag[next], bag[j]];
    }
    state.bag = bag;
  }
  state.last = state.bag.pop();
  return list[state.last];
}

function pseudoList(mode, len) {
  const bank = PSEUDO_BANK[getMode(mode).unit === "phoneme" ? "phonemes" : "syllables"];
  return (bank && bank[len]) || [];
}

// =========================================================
// ROUND
// =========================================================
function startRound(len, mode) {
  clearAutoNext();
  if (typeof reward !== "undefined" && reward.phase !== "idle") reward.cancel();
  cancelDrag();
  closePeek();
  clearVoiceNotice();
  phonemeAudio.stop();
  stopSpeech();
  const config = getMode(mode);
  const key = mode + "_" + len;
  const pseudo = isPseudo(mode);
  const word = pseudo
    ? nextFromBag(pseudoBags, key, pseudoList(mode, len))
    : nextFromBag(wordBags, key, config.bank[len]);
  if (!word) {
    alert(pseudo ? "Δεν υπάρχουν ακόμη ψευδολέξεις για αυτό το μήκος." : "Δεν υπάρχουν ακόμη λέξεις για αυτό το μήκος.");
    return;
  }
  currentLength = len;
  currentMode   = mode;
  currentWord   = word;
  renderPseudoBadges();

  if (config.kind === "build") renderBuild();
  else                          renderRead();
}

// =========================================================
// ΛΕΞΗ-ΣΤΟΧΟΣ ΓΙΑ ΤΟΝ ΘΕΡΑΠΕΥΤΗ (👁) · μόνο στη σύνθεση, ανοίγει για 2,5 s
// =========================================================
// Κλείνει αμέσως με 2ο πάτημα και με κάθε άλλη αλληλεπίδραση (κάρτα, θέση, κουμπιά,
// Escape, απόκρυψη σελίδας, επιβράβευση), ώστε να μη μείνει ορατή στο παιδί.
const PEEK_MS = 2500;
let peekTimer = null;

function openPeek() {
  if (!currentWord || celebrating) return;
  const pop = $("#peek-word");
  pop.textContent = currentWord.text;
  pop.style.setProperty("--peek-shift", "0px");
  pop.hidden = false;
  // Μένει μέσα στο πλάτος της οθόνης σε κάθε διάταξη (iPad portrait, κινητό).
  const r = pop.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  let shift = 0;
  if (r.right > vw - 8) shift = vw - 8 - r.right;
  if (r.left + shift < 8) shift = 8 - r.left;
  pop.style.setProperty("--peek-shift", shift + "px");
  $("#peek-a").setAttribute("aria-expanded", "true");
  clearTimeout(peekTimer);
  peekTimer = setTimeout(closePeek, PEEK_MS);
}

function closePeek() {
  clearTimeout(peekTimer);
  peekTimer = null;
  const pop = document.getElementById("peek-word");
  if (!pop || pop.hidden) return;
  pop.hidden = true;
  pop.textContent = "";
  $("#peek-a").setAttribute("aria-expanded", "false");
}

$("#peek-a").addEventListener("click", () => {
  if ($("#peek-word").hidden) openPeek();
  else closePeek();
});
document.addEventListener("pointerdown", e => {
  if (!$("#peek-word").hidden && !(e.target.closest && e.target.closest(".peek-wrap"))) closePeek();
}, true);

// =========================================================
// MODES A/C: Build the word
// =========================================================
function renderBuild() {
  showScreen("#screen-mode-a");

  const phonemeMode = isPhonemeMode();
  const target = getTargetParts();
  const dict = getCurrentDict();
  $("#build-heading").textContent = isPseudo()
    ? (phonemeMode ? "Άκουσε την ψεύτικη λέξη και βάλε τους ήχους στη σειρά" : "Άκουσε την ψεύτικη λέξη και βάλε τα κομματάκια στη σειρά")
    : phonemeMode
      ? "Άκουσε τη λέξη και βάλε τους ήχους στη σειρά"
      : "Άκουσε τη λέξη και βάλε τα κομματάκια στη σειρά";

  $("#screen-mode-a").style.setProperty("--n", target.length);
  const slotsEl = $("#slots-a");
  slotsEl.innerHTML = "";
  slotsEl.classList.toggle("phoneme-build", phonemeMode);
  for (let i = 0; i < target.length; i++) {
    const s = document.createElement("div");
    s.className   = "slot";
    s.dataset.idx = String(i);
    s.dataset.position = String(i + 1);
    s.tabIndex = 0;
    s.setAttribute("role", "button");
    s.setAttribute("aria-label", `Θέση ${i + 1}`);
    s.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        s.click();
      }
    });
    slotsEl.appendChild(s);
  }

  buildPalette(false);

  $("#feedback-a").textContent = "";
  $("#feedback-a").className   = "feedback";
  updateCheckBtn();

  speakWord();
}

// Χτίζει την παλέτα: σωστά κομμάτια (χωρίς όσα είναι ήδη σε θέση, όταν keepPlaced) + παραπλανητικές κάρτες.
function buildPalette(keepPlaced) {
  const phonemeMode = isPhonemeMode();
  const target = getTargetParts();
  const dict = getCurrentDict();
  const needed = target.slice();
  const targetDistractors = distractorCountFor(target.length, phonemeMode);
  const placedDistractors = [];
  if (keepPlaced) {
    $$("#slots-a .slot .card").forEach(card => {
      const index = needed.indexOf(card.dataset.id);
      if (index !== -1) {
        needed.splice(index, 1);
      } else if (placedDistractors.length < targetDistractors) {
        placedDistractors.push(card.dataset.id);
      } else {
        card.parentElement.classList.remove("filled", "correct", "wrong");
        card.remove();
      }
    });
  }
  const usedSet = new Set(target.concat(placedDistractors));
  const available = Object.keys(dict).filter(id => !usedSet.has(id));
  shuffle(available);
  const distractors = available.slice(0, targetDistractors - placedDistractors.length);
  const totalDistractors = placedDistractors.length + distractors.length;
  const palette = shuffle(needed.concat(distractors));
  // Σταθερό από το σύνολο καρτών, ώστε να μη μεγαλώνουν οι κάρτες όταν τοποθετούνται.
  $("#screen-mode-a").style.setProperty("--half", Math.max(1, Math.ceil((target.length + totalDistractors) / 2)));

  const palEl = $("#palette-a");
  palEl.innerHTML = "";
  palette.forEach((id, i) => palEl.appendChild(makeCard(id, i)));
  selectedCardEl = null;
  if (phonemeMode) preloadPhonemes(palette);
}

// Προφόρτωση (μόνο fetch) των φωνημάτων που φαίνονται στην οθόνη, όταν ανοίγει ο ήχος.
function preloadVisiblePhonemes() {
  if (!currentMode || !isPhonemeMode() || $("#screen-home").hidden === false) return;
  const ids = $("#screen-mode-a").hidden
    ? getTargetParts()
    : $$("#palette-a .card, #slots-a .card").map(c => c.dataset.id);
  preloadPhonemes(ids);
}

// Αλλαγή «Επιπλέον κάρτες» ενώ παίζεται λέξη: η παλέτα ανανεώνεται αμέσως.
function refreshPaletteIfPlaying() {
  if ($("#screen-mode-a").hidden) return;
  cancelDrag();
  buildPalette(true);
}

$("#listen-a").addEventListener("click", () => speakTarget($("#feedback-a")));

function cardVisualHTML(s) {
  // Οι κάρτες δείχνουν την έκδοση 200 px (εμφάνιση 58–76 px, οθόνες retina). Τα 640 px παραμένουν πηγή του content.
  return `<img class="card-img" src="${s.image.replace('assets/illustrations/', 'assets/illustrations-200/')}" alt="${s.word}" loading="eager" decoding="async" width="200" height="200">`;
}

function makeCard(id, paletteIdx) {
  const s = getCurrentDict()[id];
  const c = document.createElement("div");
  c.className   = "card";
  c.dataset.id  = id;
  c.dataset.idx = String(paletteIdx);
  c.tabIndex = 0;
  c.setAttribute("role", "button");
  c.setAttribute("aria-label", `${s.text}, ${s.word}`);
  c.setAttribute("draggable", "false");
  c.innerHTML = `${cardVisualHTML(s)}<span class="text">${s.text}</span>`;
  c.addEventListener("pointerdown", onPointerDown);
  c.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleTap(c);
    }
  });
  c.addEventListener("dragstart", e => e.preventDefault());
  return c;
}

// ---- Drag & Drop (pointer events: mouse + touch + pen) ----
let drag = null;
const DRAG_THRESHOLD = 5;

// Ακυρώνει ενεργό σύρσιμο (νέα λέξη ή οθόνη, έλεγχος, έξοδος από την εφαρμογή):
// η κάρτα γυρίζει εκεί που ήταν, ποτέ δεν χάνεται, και το επόμενο pointerup δεν μετρά.
function cancelDrag() {
  if (!drag) return;
  const { moved, origin } = drag;
  releaseDrag();
  if (moved && origin.classList.contains("slot")) origin.classList.add("filled");
}

function releaseDrag() {
  const { card, pointerId, lastDropTarget, moved } = drag;
  drag = null;
  document.removeEventListener("pointermove",   onPointerMove);
  document.removeEventListener("pointerup",     onPointerUp);
  document.removeEventListener("pointercancel", onPointerCancel);
  try { card.releasePointerCapture(pointerId); } catch (err) {}
  if (lastDropTarget) lastDropTarget.classList.remove("drop-target");
  if (!moved) return;
  card.classList.remove("dragging");
  card.style.position = "";
  card.style.left = "";
  card.style.top = "";
  card.style.width = "";
  card.style.height = "";
  card.style.margin = "";
  card.style.pointerEvents = "";
}

function onPointerCancel(e) {
  if (drag && e.pointerId === drag.pointerId) cancelDrag();
}

function onPointerDown(e) {
  if (celebrating) return;
  if (getMode().kind !== "build") return;
  if (e.button !== undefined && e.button !== 0) return;
  const card = e.currentTarget;
  if (drag) {
    if (!e.isPrimary) return; // δεύτερο δάχτυλο
    cancelDrag(); // νέο πρώτο άγγιγμα: το τέλος του προηγούμενου χάθηκε
  }
  e.preventDefault();
  if (isPhonemeMode() && settings.phonemeAudio) phonemeAudio.unlock();
  const rect = card.getBoundingClientRect();
  drag = {
    card,
    origin: card.parentElement,
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    grabDX: e.clientX - rect.left,   // pointer offset inside card
    grabDY: e.clientY - rect.top,
    width: rect.width,
    height: rect.height,
    moved: false,
    lastDropTarget: null
  };
  try { card.setPointerCapture(e.pointerId); } catch (err) {}
  // Listen on document so move/up always fire even if the card loses
  // hit-testing (e.g. pointer-events:none during drag) or pointer capture is lost.
  document.addEventListener("pointermove",   onPointerMove);
  document.addEventListener("pointerup",     onPointerUp);
  document.addEventListener("pointercancel", onPointerCancel);
}

function onPointerMove(e) {
  if (!drag) return;
  if (e.pointerId !== drag.pointerId) return;
  const dx = e.clientX - drag.startX;
  const dy = e.clientY - drag.startY;
  if (!drag.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
    drag.moved = true;
    if (!drag.origin.classList.contains("slot")) speakCard(drag.card.dataset.id);
    const c = drag.card;
    // Don't reparent — pop out via position:fixed in place
    c.style.width  = drag.width  + "px";
    c.style.height = drag.height + "px";
    c.style.margin = "0";
    c.style.position = "fixed";
    c.style.left = (e.clientX - drag.grabDX) + "px";
    c.style.top  = (e.clientY - drag.grabDY) + "px";
    c.style.pointerEvents = "none";
    c.classList.add("dragging");
    c.classList.remove("selected");
    if (selectedCardEl === c) selectedCardEl = null;
    if (drag.origin && drag.origin.classList && drag.origin.classList.contains("slot")) {
      drag.origin.classList.remove("filled", "correct", "wrong");
    }
  }
  if (drag.moved) {
    drag.card.style.left = (e.clientX - drag.grabDX) + "px";
    drag.card.style.top  = (e.clientY - drag.grabDY) + "px";
    // Highlight slot under pointer
    const els = document.elementsFromPoint(e.clientX, e.clientY);
    const slot = els.find(el => el.classList && el.classList.contains("slot"));
    if (drag.lastDropTarget && drag.lastDropTarget !== slot) {
      drag.lastDropTarget.classList.remove("drop-target");
    }
    if (slot && !slot.classList.contains("filled")) {
      slot.classList.add("drop-target");
      drag.lastDropTarget = slot;
    } else {
      drag.lastDropTarget = null;
    }
  }
}

function onPointerUp(e) {
  if (!drag) return;
  if (e.pointerId !== drag.pointerId) return;
  const card = drag.card;
  if (!drag.moved) {
    releaseDrag();
    handleTap(card);
    return;
  }

  const els = document.elementsFromPoint(e.clientX, e.clientY);
  const slot = els.find(el => el.classList && el.classList.contains("slot"));

  releaseDrag();

  let dest;
  if (slot) {
    if (slot.classList.contains("filled")) {
      const existing = slot.querySelector(".card");
      if (existing && existing !== card) {
        $("#palette-a").appendChild(existing);
      }
    }
    dest = slot;
    slot.classList.add("filled");
    slot.classList.remove("correct", "wrong");
  } else {
    dest = $("#palette-a");
  }
  if (card.parentElement !== dest) dest.appendChild(card);
}

// Το δεύτερο πάτημα ενός διπλού δεν αναιρεί το πρώτο: η κάρτα μένει διαλεγμένη ή στη θέση της.
let settled = { card: null, at: 0 };
function settle(card) { settled = { card, at: performance.now() }; }

function handleTap(card) {
  if (celebrating) return;
  closePeek();
  const again = settled.card === card && performance.now() - settled.at < DOUBLE_TAP_MS;
  if (card.parentElement && card.parentElement.classList.contains("slot")) {
    const slot = card.parentElement;
    if (selectedCardEl) { placeSelected(slot); return; }
    if (again) return;
    $("#palette-a").appendChild(card);
    slot.classList.remove("filled", "correct", "wrong");
    return;
  }
  if (selectedCardEl === card) {
    if (again) return;
    card.classList.remove("selected");
    selectedCardEl = null;
  } else {
    if (selectedCardEl) selectedCardEl.classList.remove("selected");
    card.classList.add("selected");
    selectedCardEl = card;
    settle(card);
    speakCard(card.dataset.id);
  }
}

// Η κάρτα "μιλάει" όταν επιλέγεται ή σύρεται: η συλλαβή με TTS, το φώνημα από ηχογράφηση
// (ποτέ TTS για σύμφωνο: θα έλεγε το όνομα του γράμματος, π.χ. "βήτα").
function speakCard(id) {
  const s = getCurrentDict()[id];
  if (!s || !settings.phonemeAudio) return;
  if (isPhonemeMode()) speakPhoneme(id);
  else speakSyllable(s.text);
}

// Βάζει την επιλεγμένη κάρτα στη θέση. Αν η θέση είναι γεμάτη, η παλιά κάρτα γυρίζει κάτω.
function placeSelected(slot) {
  const old = slot.querySelector(".card");
  if (old) $("#palette-a").appendChild(old);
  slot.appendChild(selectedCardEl);
  slot.classList.add("filled");
  slot.classList.remove("correct", "wrong");
  selectedCardEl.classList.remove("selected");
  settle(selectedCardEl);
  selectedCardEl = null;
}

// Tap-to-place (fallback) — clicking an empty slot with a card selected
function onSlotTap(e) {
  if (celebrating) return;
  closePeek();
  const slot = e.target.closest(".slot");
  if (!slot) return;
  if (slot.classList.contains("filled")) return;
  if (!selectedCardEl) return;
  placeSelected(slot);
}
$("#slots-a").addEventListener("click", onSlotTap);
// Με το άλλο χέρι ακουμπισμένο στην οθόνη δεν βγαίνει click: η θέση απαντά όπως και οι κάρτες.
$("#slots-a").addEventListener("pointerup", e => { if (!e.isPrimary && !drag) onSlotTap(e); });

// Απαλό λάθος: οι σωστές κάρτες μένουν στη θέση τους, οι υπόλοιπες γυρίζουν κάτω.
function returnWrongCards(slots) {
  const moving = slots.map(slot => slot.querySelector(".card")).map(card => ({ card, from: card.getBoundingClientRect() }));
  moving.forEach(({ card }) => {
    card.parentElement.classList.remove("filled", "correct");
    $("#palette-a").appendChild(card);
  });
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  moving.forEach(({ card, from }) => {
    const to = card.getBoundingClientRect();
    card.animate?.([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: "none" }],
      { duration: 600, easing: "ease-in-out" });
  });
}

function allSlotsFilled() {
  const slots = $$("#slots-a .slot");
  return slots.length > 0 && slots.every(slot => slot.querySelector(".card"));
}
function updateCheckBtn() {
  $("#check-btn").disabled = celebrating || $("#screen-mode-a").hidden || !allSlotsFilled();
  $("#check-btn-b").disabled = celebrating;
}
new MutationObserver(updateCheckBtn).observe($("#slots-a"), { childList: true, subtree: true });
// Σύνθεση (A/C) και ανάγνωση (B/D) έχουν το ίδιο «Σωστό!», κράτημα και «Μπράβο!».
const isReading = () => !$("#screen-mode-b").hidden;
const activeScreen = () => $(isReading() ? "#screen-mode-b" : "#screen-mode-a");
const correctButtons = $$(".check-btn.correct");
const screenButtons = () => $$("#screen-mode-a button:not(.back-btn), #screen-mode-b button:not(.back-btn)");

const reward = new Reward({
  ready: () => $("#screen-home").hidden && !celebrating && !document.hidden && (isReading() || allSlotsFilled()),
  onHold: () => activeScreen().querySelector(".check-btn.correct").classList.add("holding"),
  onCancelHold: () => correctButtons.forEach(b => b.classList.remove("holding")),
  onCelebrate: () => {
    closePeek();
    cancelDrag();
    const reading = isReading();
    const fb = $("#feedback-a");
    if (!reading) {
      const target = getTargetParts();
      const wrong = $$("#slots-a .slot").filter((slot, i) => {
        const ok = slot.querySelector(".card").dataset.id === target[i];
        slot.classList.toggle("correct", ok);
        return !ok;
      });
      if (wrong.length) {
        phonemeAudio.stop();
        returnWrongCards(wrong);
        fb.textContent = "Άκουσε ξανά και συνέχισε.";
        fb.className   = "feedback";
        reward.cancel();
        speakWord();
        return;
      }
    }
    celebrating = true;
    clearVoiceNotice();
    phonemeAudio.stop();
    stopSpeech();
    closeSettings();
    activeScreen().classList.add("is-celebrating");
    screenButtons().forEach(b => b.disabled = true);
    if (!reading) {
      fb.textContent = currentWord.text;
      fb.className   = "feedback success";
    }
    speakWord();
    celebrate();
  },
  onReset: () => {
    if (layer) { layer.remove(); layer = null; }
    celebrating = false;
    $$(".is-celebrating").forEach(s => s.classList.remove("is-celebrating"));
    screenButtons().forEach(b => b.disabled = false);
    updateCheckBtn();
  },
  onNext: () => startRound(currentLength, currentMode)
});

const HOLD_SLACK = 12;  // το κουμπί μικραίνει στο πάτημα και πάλλεται· το δάχτυλο δεν πρέπει να «βγαίνει» μόνο του
const endPointer = e => { if (reward.input?.kind === "pointer" && reward.input.id === e.pointerId) reward.cancelHold(); };
correctButtons.forEach(correct => {
  correct.style.setProperty("--hold-duration", HOLD_MS + "ms");
  correct.addEventListener("pointerdown", e => { if (e.button > 0) return; try { correct.setPointerCapture(e.pointerId); } catch (_) {} reward.start({ kind: "pointer", id: e.pointerId }); });
  for (const name of ["pointerup", "pointercancel", "pointerleave", "lostpointercapture"]) correct.addEventListener(name, endPointer);
  correct.addEventListener("keydown", e => { if (!["Enter", " "].includes(e.key)) return; e.preventDefault(); if (!e.repeat) reward.start({ kind: "keyboard", key: e.key }); });
  correct.addEventListener("keyup", e => { if (!["Enter", " "].includes(e.key)) return; e.preventDefault(); if (reward.input?.key === e.key) reward.cancelHold(); });
});
document.addEventListener("pointerup", endPointer);
document.addEventListener("pointercancel", endPointer);
document.addEventListener("pointermove", e => {
  if (reward.input?.kind !== "pointer" || reward.input.id !== e.pointerId) return;
  const r = activeScreen().querySelector(".check-btn.correct").getBoundingClientRect();
  if (e.clientX < r.left - HOLD_SLACK || e.clientX > r.right + HOLD_SLACK || e.clientY < r.top - HOLD_SLACK || e.clientY > r.bottom + HOLD_SLACK) reward.cancelHold();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  reward.cancel();
  cancelDrag();
  closePeek();
  phonemeAudio.stop();
});

// =========================================================
// MODES B/D: Read the word
// =========================================================
function renderRead() {
  showScreen("#screen-mode-b");

  const phonemeMode = isPhonemeMode();
  const dict = getCurrentDict();
  $("#read-heading").textContent = isPseudo()
    ? (phonemeMode ? "Διάβασε την ψεύτικη λέξη, έναν ήχο τη φορά" : "Διάβασε την ψεύτικη λέξη κομματάκι-κομματάκι")
    : phonemeMode
      ? "Διάβασε τη λέξη, έναν ήχο τη φορά"
      : "Διάβασε τη λέξη κομματάκι-κομματάκι";

  $("#screen-mode-b").style.setProperty("--n", getTargetParts().length);
  const row = $("#read-row");
  row.innerHTML = "";
  getTargetParts().forEach(id => {
    const s = dict[id];
    const c = document.createElement("div");
    c.className = "card read-card";
    c.dataset.id = id;
    c.dataset.text = s.text;
    c.innerHTML = `${cardVisualHTML(s)}<span class="text">${s.text}</span>`;
    // Πάντα με listener· το αν «μιλάει» το ορίζει το syncReadAudioUI (διακόπτης «Ήχος στις κάρτες»).
    const sayIt = () => {
      if (!c.classList.contains("tappable")) return;
      if (phonemeMode) phonemeAudio.unlock();
      speakCard(id);
    };
    c.addEventListener("click", sayIt);
    c.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        sayIt();
      }
    });
    row.appendChild(c);
  });
  syncReadAudioUI();
  if (phonemeMode) preloadPhonemes(getTargetParts());
}

// Οι κάρτες πατιούνται μόνο με «Ήχος στις κάρτες» ενεργό. Χωρίς αλλαγή λέξης.
function syncReadAudioUI() {
  if (!currentMode || $("#screen-mode-b").hidden) return;
  const tappable = settings.phonemeAudio;
  $$("#read-row .read-card").forEach(c => {
    c.classList.toggle("tappable", tappable);
    if (tappable) {
      c.tabIndex = 0;
      c.setAttribute("role", "button");
      c.setAttribute("aria-label", `Άκουσε: ${c.dataset.text}`);
    } else {
      c.removeAttribute("tabindex");
      c.removeAttribute("role");
      c.removeAttribute("aria-label");
    }
  });
  $("#hint-b").textContent = !tappable ? ""
    : isPhonemeMode() ? "Πάτησε μια κάρτα για να ακούσεις τον ήχο της" : "Πάτησε ένα κομματάκι για να το ακούσεις";
}

$("#listen-b").addEventListener("click", () => speakTarget($("#hint-b")));

window.synoidaStartup?.ready();
