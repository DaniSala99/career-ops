# Roadmap v2 — stato attuale, decisioni, dubbi aperti, prossimi passi

> Questo documento **non sostituisce** [ROADMAP-APP.md](ROADMAP-APP.md) — quello resta il piano
> originale con il ragionamento fase-per-fase, i rischi (§3) e la definizione di MVP (§4).
> Questo documento è l'**audit aggiornato**: cosa è stato verificato davvero (non presunto),
> ogni scelta presa nel farlo, ogni dubbio/rischio/cosa-da-testare-in-locale ancora aperta, e
> un piano dei prossimi passi che tiene conto di tutto questo. Scritto dopo aver completato
> Fase 1, Fase 2, Fase 3+3b, Fase 8 e una prima fetta di Fase 4 — vedi commit/sessioni precedenti.
> **Aggiornato dopo una sessione successiva** che ha completato Fase 4 (kanban, feedback loop,
> Analytics, Settings), chiuso tutte e tre le rifiniture backend aperte (fallback Playwright
> liveness, throttling per dominio, route impostazioni reattiva) e avviato il backend di Fase 5
> (classificatore auto/assistito/manuale) — vedi §1/§3/§4 sotto per il dettaglio.
> **Aggiornato di nuovo nella stessa giornata:** una continuazione ha collegato Fase 5 al flusso
> swipe (innesco automatico + badge nel tracker) e avviato Fase 6 (tailoring CV in markdown, con
> guardrail anti-fabbricazione automatico) — vedi §1/§3/§4 sotto.
>
> **Aggiornalo, non duplicarlo:** i dettagli di verifica end-to-end vivono nei rispettivi
> `server/README.md` / `swipe-web/README.md` / `server/DECISIONS.md` — qui c'è solo la sintesi
> con i pointer. Se scopri un dettaglio nuovo, aggiorna il README del modulo e poi rifletti qui
> solo la riga di sintesi, non il dettaglio completo.

## 1. Stato attuale per fase (verificato, non presunto)

| Fase | Stato | Verificato come | Cosa manca |
|---|---|---|---|
| **Fase 1** — backend, DB, auth, scan/liveness/evaluate/search-profiles | ✅ completa | End-to-end contro Postgres reale; scan reale (5292 offerte, throttling per-provider); **fallback Playwright per liveness verificato dal vivo**; evaluate fino al confine Anthropic (`401 invalid x-api-key`, nessuna chiave reale nell'ambiente) | Verifica con una vera `ANTHROPIC_API_KEY` (mai fatta finora — nessuna chiave in questo ambiente) |
| **Fase 2** — scheduler giornaliero (BullMQ) | ✅ completa | Scheduler registrati, run reale del worker fino ad Anthropic; route "impostazioni" reattiva (`modules/settings`) verificata end-to-end; **throttling per-provider** (`run-scan.mjs`) verificato con uno scan reale | — |
| **Fase 3 + 3b** — digest mail, swipes, Gmail | ✅ completa | Digest fino al confine Resend reale (`validation_error`); Gmail OAuth fino a un vero URL `accounts.google.com` | Dominio con SPF/DKIM/DMARC (setup account, non codice); consenso OAuth Google reale mai completato (serve un browser umano + Console Google Cloud reale) |
| **Fase 8** — tracker (`applications`) | ✅ completa, anticipata rispetto al piano originale | CRUD completo verificato end-to-end; entrambi i consumer (digest, Gmail matching) collegati e verificati | Nessuno storico follow-up (`followup-cadence.mjs` non portato); nessun vero feed "variazioni di stato" |
| **Fase 4** — swipe UI (`swipe-web/`) | ✅ completa lato applicativo | Auth, swipe deck (drag reale via mouse verificato), tap-to-flip, **kanban tracker (drag-and-drop reale verificato)**, **feedback loop (4.3)**, **Analytics**, **Settings** — tutto verificato con Playwright reale contro Postgres reale, inclusi 3 bug reali trovati e corretti nel farlo (vedi `swipe-web/README.md`) | PWA reale, **touch reale su device mai testato**, "save for later" non risorge ancora |
| **Fase 5** — classificatore auto/assistito/manuale | ✅ backend completo, collegato al flusso swipe | Euristica per-vendor (Livello 1) + ispezione Playwright del form reale (Livello 2), verificato dal vivo su 3 casi reali distinti (Greenhouse → `assisted`, Lever → `manual` con hCaptcha reale confermato, Workday → `manual` via euristica). **Ora innescato automaticamente da uno swipe destra/su** (fire-and-forget, `modules/apply-analysis/trigger.mjs`) ed esposto nel tracker via LEFT JOIN, verificato dal vivo (swipe → 34ms di risposta → analisi comparsa ~5s dopo). 3 bug reali trovati e corretti in totale | Rilevamento multi-step, mappatura campo→profilo (Fase 6/7), euristica di Livello 1 per provider oltre workday/linkedin (3 di 57 testati dal vivo) |
| **Fase 6** — tailoring documenti (LaTeX/HTML/PDF) | 🟡 iniziata (CV in markdown) | `modules/tailor` produce un CV canonico tailorizzato in markdown, con guardrail automatico anti-fabbricazione (test di codice, non solo istruzione nel prompt), verificato fino al confine Anthropic reale (`401`) con una JD reale da 7954 caratteri; UI minima nel Tracker (`swipe-web/`'s `TailoredCvModal.tsx`). 1 bug reale trovato e corretto (`apiFetch`: POST senza body rifiutato da Fastify) | Render LaTeX/HTML/PDF (i renderer CLI esistono già, manca l'orchestrazione), cover letter, vista diff prima/dopo |
| **Fase 7** — one-click apply | ⬜ non iniziata | — | Tutto |
| **Fase 9** — hardening/deploy | ⬜ non iniziata | — | Tutto |

**Deviazione dal piano originale, intenzionale:** Fase 8 (tracker) è stata costruita subito dopo
Fase 3b invece che dopo Fase 5/6 come suggeriva l'ordine "MVP" originale (§4 di
[ROADMAP-APP.md](ROADMAP-APP.md)) — perché senza un'API `applications` sia il contenuto del
digest (follow-up/risposte) sia il matching delle risposte Gmail restavano bloccati senza dati
con cui lavorare. Non è un cambio di priorità permanente, solo una dipendenza tecnica emersa
mentre si costruiva Fase 3b.

## 2. Tutte le decisioni prese finora (D1-D5+)

Dettaglio completo con motivazione in [server/DECISIONS.md](server/DECISIONS.md). Sintesi:

- **D1 — Multi-utente dal giorno 1**: Postgres canonico, non i file (inverte la dottrina upstream
  per questo fork). Ogni tabella per-utente filtra sempre per `user_id`.
- **D2 — Fastify**, monolite modulare (non microservizi), BullMQ+Redis, Drizzle ORM.
- **D3 — `server/` vive nel fork**, fuori da `SYSTEM_PATHS`, import diretti verso gli script root.
- **D4 — Anthropic come provider LLM**, imbuto economy (Haiku) → premium (Sonnet) sopra soglia 3.8.
- **D5 — `swipe-web/` separata da `web/`**, stack Vite+React+TS+framer-motion (non Next.js, non
  Expo ancora). Include la centralizzazione server-side di "swipe destra/su crea un'application"
  (prima duplicata lato frontend, causava un'inconsistenza tra app e link one-click del digest —
  risolta).
- **Tre "decisioni rimandate" del documento originale, tutte ora risolte**: libreria auth
  (better-auth, confermato), provider email (Resend, confermato), PWA vs Expo (Vite+React,
  confermato in D5). Resta aperta solo **Hosting** (Fase 9, non ancora affrontata).

## 3. Dubbi aperti, rischi e cose da testare/rivedere in locale (consolidato)

Questa è la lista che altrimenti resta sparsa tra tre README diversi. Riletta a inizio di ogni
sessione insieme al resto.

### Da testare in locale (richiede credenziali reali o un device reale — non fattibile in questo ambiente)

- [ ] **`ANTHROPIC_API_KEY` reale** — l'intera pipeline di valutazione **e ora anche il tailoring
      CV** (`modules/tailor`) sono verificate solo fino al confine della chiamata (`401 invalid
      x-api-key`). Vedi `server/README.md`'s `modules/evaluate`/`modules/tailor` per i passi esatti.
      Per il tailoring in particolare, una chiave reale permetterebbe anche di verificare che il
      guardrail anti-fabbricazione (testato finora solo con input sintetici) si comporti bene su
      un output LLM vero.
- [ ] **`RESEND_API_KEY` reale** — stesso discorso per il digest.
- [ ] **Consenso OAuth Google Cloud reale** — richiede una Console Google Cloud vera dell'utente
      e un browser umano per il redirect; la logica che lo consuma (`matchCandidates`,
      `classifyReply`, scheduling `gmail-ingest`) è verificata, il fetch reale no.
- [ ] **Touch reale su un device fisico** (telefono/tablet) per lo swipe deck — solo il drag via
      mouse è stato verificato con Playwright. Multi-touch e disambiguazione scroll-vs-drag sono
      una classe di problemi a sé (vedi `swipe-web/README.md`).
- [ ] **`AUTH_TRUSTED_ORIGINS`** in `server/.env` assume che Vite prenda la porta 5173 — se
      occupata, Vite ne sceglie un'altra silenziosamente e il login dalla UI fallisce con un
      errore poco chiaro finché non si aggiorna la variabile.
- [ ] **`modules/apply-analysis` testato solo su Greenhouse/Lever/Workday reali** (i 3 casi
      disponibili in questo ambiente) — gli altri 54 provider di `providers/` non sono mai stati
      ispezionati dal vivo. Il fallback conservativo (Livello 2 per tutto ciò che non è
      workday/linkedin) dovrebbe restare sicuro anche per loro, ma non è stato verificato caso per
      caso — da fare quando si estende la Fase 5.

### Decisioni da prendere (non bloccanti, ma non ancora prese)

- [ ] **`evaluations.score_breakdown`** (jsonb, "per-block A-G detail") non è mai popolata da
      nessuna parte della pipeline — è sempre `null`. O si inizia a scrivere un breakdown
      strutturato per blocco, o la colonna va rimossa come peso morto. Scoperto costruendo la
      vista di dettaglio di `swipe-web/` (che infatti usa `reportMarkdown`, non questa colonna).
- [ ] **Fetch diretto a better-auth invece del client SDK** in `swipe-web/` — va bene per
      email+password (verificato), ma da rivalutare prima di aggiungere il collegamento OAuth
      Google lato frontend (quel flusso è documentato come "client-driven" via
      `authClient.linkSocial(...)`, che implica l'SDK vero).
- [ ] **Nessuno storico follow-up** — `listApplicationsAwaitingFollowup` rispunta la stessa
      application "in scadenza" finché lo stato non cambia, senza ricordare cosa è già stato
      suggerito. Un porting più fedele di `followup-cadence.mjs` richiederebbe una tabella nuova.
- [ ] **Nessun vero feed "variazioni di stato"** nel digest — solo le risposte Gmail classificate.
      Servirebbe una tabella di audit sulle transizioni di `applications.status` per farlo bene
      senza rischiare falsi positivi (una nota modificata non è un cambio di stato).
- [x] ~~`modules/apply-analysis` non è collegato al flusso swipe~~ — fatto in questa continuazione:
      `swipes/repo.mjs`'s `createSwipe` ora innesca `triggerApplyAnalysis` (fire-and-forget) su ogni
      swipe destra/su, e `GET /applications` espone il verdetto via LEFT JOIN. Verificato dal vivo.
- [ ] **`submitButtonLabels` nell'inventario di `form-inspector.mjs` include rumore** (bottoni di
      banner cookie "Accept"/"Deny", non del form) — utile solo come inventario grezzo per debug,
      da non trattare come segnale affidabile finché non viene filtrato meglio.
- [ ] **`extractJdSkills` (riusato da `modules/tailor` e `modules/pipeline/prescore.mjs`) estrae
      zero skill da JD scritte in prosa continua senza elenchi puntati** — osservato dal vivo su
      una JD reale (Qonto, 7954 caratteri). Comportamento già noto e accettato altrove
      (`prescore.mjs` tratta zero skill estratte come "passa comunque"), ma vale la pena tenerlo
      a mente: più JD sono scritte così, meno utile è la classificazione skill-gap che alimenta
      sia il pre-score sia il guardrail anti-fabbricazione del tailoring.
- [ ] **`modules/tailor` non ha una vista diff prima/dopo** — il piano stesso chiede di vedere
      esattamente cosa è cambiato prima di fidarsi di un documento tailorizzato; oggi
      `TailoredCvModal.tsx` mostra solo il risultato finale.
- [ ] **Nessun render LaTeX/HTML/PDF del CV tailorizzato, nessuna cover letter** — Fase 6 produce
      per ora solo il markdown canonico tailorizzato; i renderer CLI esistenti
      (`generate-latex.mjs`, `build-cv-html.mjs`, `generate-pdf.mjs`, `generate-cover-letter.mjs`)
      non sono ancora orchestrati dal backend.

### Rischi/gap noti, a bassa urgenza ma da non dimenticare

- **Nessun test automatico** sul vincolo D1 ("ogni query per-utente filtra per `user_id`") —
  verificato a mano ripetutamente in questa sessione (isolamento cross-utente con due utenti
  reali, più volte), ma non c'è una suite che lo garantisca contro regressioni future.
- **`npm audit`**: 4 vulnerabilità moderate in una dipendenza transitiva di `drizzle-kit`
  (solo tooling locale, non codice di produzione) — non fixabile senza un downgrade rotto,
  da rivalutare quando `drizzle-kit` aggiorna la dipendenza a monte.
- **Aggiornato:** il lavoro che questa nota segnalava come non committato lo è stato nel
  frattempo (commit `32b48f7`, `88f4452`) prima dell'inizio di questa sessione — `git status`
  era pulito quando questa sessione è partita. Il lavoro di *questa* sessione (Fase 4 completa,
  rifiniture backend, Fase 5 iniziata) è stato committato e pushato su richiesta esplicita
  dell'utente a fine sessione — vedi il commit corrispondente per l'elenco file. Il lavoro della
  continuazione successiva nella stessa giornata (Fase 5 collegata al flusso swipe, Fase 6
  iniziata) è documentato qui e verrà committato/pushato allo stesso modo a fine sessione.
- **Due bug reali trovati e corretti durante la prima parte di questa sessione, entrambi con causa
  non ovvia:** (1) `TrackerPage.tsx`'s `handleDrop` chiamava `setState` nel corpo della funzione
  factory invocata durante il render (`onDrop={handleDrop(status)}`), non dentro la closure
  restituita — loop di re-render infinito ("Too many re-renders"), catturato da un vero test
  Playwright, non da un lint. (2) il singleton del browser headless condiviso
  (`lib/headless-browser.mjs`) cachava per sempre il browser risolto senza mai controllare
  `isConnected()` — sotto pressione di memoria il processo Chromium può morire da solo, e ogni
  chiamata successiva falliva silenziosamente finché non è stato aggiunto un controllo di salute +
  rilancio. Entrambi i dettagli completi sono nelle sezioni pertinenti di `swipe-web/README.md` e
  `server/README.md`.
- **Nota per completezza (non un bug nuovo):** la classificazione captcha invisibile-vs-interattiva
  di Fase 5 (distinguere `size=invisible`/`.grecaptcha-badge` da una sfida vera) è stata trovata e
  corretta PRIMA del primo commit di questa sessione (`9bda46b` la contiene già) — non va confusa
  con i bug della continuazione elencati sotto, con cui è facile sovrapporla essendo nello stesso
  modulo.
- **Altri due bug reali trovati e corretti nella continuazione** (dopo il primo commit): (1) un
  processo server rimasto attivo da prima di questa continuazione ha inizialmente mascherato il
  test del wiring swipe→apply-analysis (rispondeva su `:3000` col codice vecchio) — promemoria
  operativo: verificare sempre `ps aux`/`lsof -i :PORT` prima di fidarsi che un riavvio abbia avuto
  effetto, non solo il log di avvio. (2) `apiFetch` (frontend) impostava sempre
  `content-type: application/json` anche su un POST senza `body`, e Fastify rifiuta un body vuoto
  sotto quel content-type — corretto nel wrapper stesso (default a `'{}'`), non solo nel singolo
  punto di chiamata che l'ha fatto emergere. Dettagli completi nelle sezioni pertinenti di
  `server/README.md` e `swipe-web/README.md`.

## 4. Prossimi passi — ordine consigliato

Aggiorna l'ordine "MVP" del documento originale (§4) alla luce di cosa è stato fatto:

1. ~~Decidere sul lavoro non committato~~ — fatto (vedi §3): era già committato quando questa
   sessione è partita.
2. ~~Completare Fase 4~~ — fatto in questa sessione: kanban tracker (4.4, drag-and-drop reale +
   fallback `<select>`), feedback loop (4.3, come suggerimento singolo applicabile — non un
   aggiustamento automatico dei pesi di ranking, vedi `swipe-web/README.md`), Analytics e
   Settings screens, tutto verificato con Playwright reale. **Ancora aperto:** test touch reale
   su device fisico (non fattibile in questo ambiente), "save for later" che risorge.
3. ~~Rifiniture backend aperte~~ — tutte e tre fatte in questa sessione: ~~fallback Playwright per
   liveness `uncertain`~~ (`modules/liveness/browser-fallback.mjs`, riusa `liveness-browser.mjs`
   invariato, verificato dal vivo), ~~throttling per dominio verso gli ATS~~ (`run-scan.mjs`,
   raggruppamento per provider id, verificato con uno scan reale su 100 aziende), ~~route
   "impostazioni" reattiva~~ (`modules/settings`).
4. ~~Fase 5 — classificatore auto/assistito/manuale~~ — backend fatto e **ora collegato al
   flusso swipe** (innesco automatico fire-and-forget + badge nel tracker via LEFT JOIN),
   verificato dal vivo. **Resta da fare:** rilevamento multi-step, euristica di Livello 1 per
   provider oltre workday/linkedin, e — cosa più importante — verificare il classificatore su un
   campione più ampio di provider reali prima di fidarsene in produzione (oggi testato su 3 dei 57
   provider disponibili).
5. 🟡 **Fase 6 — tailoring documenti**: CV in markdown fatto in questa continuazione
   (`modules/tailor`, guardrail anti-fabbricazione automatico, verificato fino al confine
   Anthropic reale). **Resta da fare, in ordine consigliato:**
   - Render LaTeX/HTML/PDF del markdown tailorizzato (i renderer CLI esistono già —
     `generate-latex.mjs`, `build-cv-html.mjs`, `generate-pdf.mjs` — manca solo l'orchestrazione
     backend + un modo di servire il PDF risultante, dato che `documents.fileUrl` non ha ancora
     un backend di storage configurato)
   - Cover letter (`generate-cover-letter.mjs`'s pattern a quattro angle-prompt)
   - Vista diff prima/dopo nella UI (il piano lo richiede esplicitamente prima di fidarsi di un
     documento tailorizzato)
   - Ingestione CV caricato in PDF (percorso (a)/(b) del piano originale §Fase 6.3)
6. **Fase 7 — one-click apply** (solo con gate umano esplicito, mai automatico — vedi i rischi
   §3 del documento originale: ToS ATS, CAPTCHA, doppia application).
7. **Fase 9 — hardening/deploy**, incluso **Hosting** (l'unica "decisione rimandata" ancora aperta).

**Promemoria dai rischi del documento originale (§3), ancora tutti validi e sempre più rilevanti
man mano che si entra in Fase 5/6/7:** ToS degli ATS e anti-bot (gate umano sempre), costi LLM
fuori controllo (imbuto già in D4, budget cap già in Fase 2 — tenerlo d'occhio quando arrivano
più utenti reali), qualità→spam (mai abbassare la soglia 4.0/5 per mostrare più card), nessuna
skill fabbricata nel tailoring (vincolo di prodotto da testare automaticamente in Fase 6, non solo
promesso), fragilità dei form ATS (degradazione AUTO→ASSISTITO, mai un errore silenzioso).
