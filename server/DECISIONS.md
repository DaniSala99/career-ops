# Decision Record — Sezione 1 della roadmap

> Decisioni architetturali prese il 2026-07-20, prima di scrivere codice (D1-D4); D5 e successive
> aggiunte durante lo sviluppo. Riferimento: [ROADMAP-APP.md](../ROADMAP-APP.md) §1 per il piano
> originale, [ROADMAP-APP-V2.md](../ROADMAP-APP-V2.md) per l'audit aggiornato con lo stato di
> ogni fase e i prossimi passi.

## D1 — Multi-utente dal giorno 1

**Decisione:** il servizio nasce multi-utente: PostgreSQL come fonte di verità, ogni tabella
con `user_id`, autenticazione presente fin dall'inizio.

**Motivazione:** retrofittare auth e tenancy su un sistema single-user costa settimane e produce
bug di isolamento dati (il peggior tipo di bug per un servizio che tratta CV e aspettative salariali).
Il costo extra iniziale è di giorni, non settimane.

**Conseguenze:**
- La dottrina upstream "files are canonical, DB derived" è **invertita** in questo fork:
  il DB è canonico, i file (report md, PDF, .tex) sono artefatti generati.
- Ogni query passa SEMPRE dal filtro `user_id` — regola non negoziabile, da coprire con test.
- Dati condivisibili tra utenti (la tabella `jobs`: l'offerta è la stessa per tutti) restano
  globali; tutto ciò che dipende dal CV (evaluations, swipes, applications, documents) è per-utente.

## D2 — Fastify

**Decisione:** backend monolitico Node.js con Fastify, struttura a moduli interni
(`scan`, `evaluate`, `tailor`, `track`, `mail`, `apply`).

**Motivazione:** leggero, veloce, plugin system maturo, e soprattutto convive senza attriti
con gli script `.mjs` esistenti del progetto che verranno importati come moduli.
Niente microservizi finché non c'è un problema di scala reale.

**Conseguenze:**
- ESM `.mjs` ovunque, coerente con la codebase upstream.
- Coda e scheduler: BullMQ + Redis (job giornalieri, retry, rate-limiting).
- ORM: Drizzle (leggero, SQL-first, migration versionate con drizzle-kit).

## D3 — Il backend vive in `server/` dentro questo fork

**Decisione:** cartella `server/` nel fork, con un proprio `package.json` indipendente.

**Motivazione:** riuso per import diretto degli script esistenti (`providers/`, `liveness-core.mjs`,
`fingerprint-core.mjs`, evaluator...) senza pubblicare pacchetti né vendorizzare copie da tenere allineate.

**Conseguenze:**
- `server/` NON è in `SYSTEM_PATHS`: l'updater upstream non lo toccherà mai (stesso status dei file utente).
- Gli import verso la radice usano path relativi (`../providers/...`). Se un aggiornamento upstream
  cambia un'API interna, i test del server devono accorgersene → suite di smoke test sugli import (Fase 1).
- Quando/se il server diventerà un prodotto autonomo, l'estrazione in repo separato è il punto
  di uscita naturale — rimandata finché non serve.

## D4 — Anthropic API come provider LLM di partenza

**Decisione:** pipeline di valutazione su API Anthropic con imbuto a due livelli:
Haiku per il primo passaggio su tutte le offerte sopravvissute ai filtri zero-token,
Sonnet/Opus solo per le offerte che superano la soglia (score provvisorio ≥ 3.8).

**Motivazione:** qualità alta, costi controllabili con l'imbuto, SDK maturo.

**Conseguenze:**
- L'interfaccia interna resta multi-provider (il progetto ha già `gemini-eval.mjs`,
  `openai-eval.mjs`, `ollama-eval.mjs` come prova del pattern): il modulo `evaluate`
  espone `evaluate(jd, cv, profile, { tier })` e il provider è un dettaglio di configurazione.
- Ogni chiamata LLM registra `model` e `cost_usd` in `evaluations` → budget cap per utente/giorno.

## D5 — `swipe-web/`: Vite + React + TypeScript + framer-motion, cartella separata da `web/`

**Decisione:** la UI a swipe (Fase 4) vive in una cartella nuova, `swipe-web/`, sorella di
`server/` — non dentro `web/` (la UI upstream single-user esistente) e non dentro `server/`
stesso. Stack: Vite (non Next.js) + React + TypeScript + framer-motion per i gesti drag.

**Motivazione:**
- **Perché non `web/`:** durante la ricognizione per la Fase 4 è emerso che `web/` esiste già
  nel repo, ma è un'app Next.js **upstream**, single-user, "local-first" — legge/scrive
  direttamente i file locali (`data/applications.md`, `reports/`, `config/`), zero server,
  zero DB. Usarla per la swipe UI multi-utente avrebbe rotto esattamente la separazione che
  D1/D3 avevano già stabilito per il backend. Una cartella nuova evita ogni ambiguità.
- **Perché Vite e non Next.js** (anche se `web/` già usa Next.js, quindi meno toolchain nuova
  da introdurre): questa app non ha bisogno di SSR/routing server-side, è una PWA che parla
  con l'API Fastify via `fetch`. Riusare Next.js avrebbe anche rischiato di far apparire le
  due app più imparentate di quanto siano concettualmente — utile evitarlo dato che sono due
  modelli di dati completamente diversi (file locali vs DB multi-utente via API).
- **Perché non Expo/React Native ancora:** serve solo se/quando l'obiettivo diventa la
  pubblicazione su App Store/Play Store con push native — non è l'obiettivo di questa fase.
  Stessa scelta già anticipata nella tabella "Decisioni rimandate" sotto (ora risolta qui).

**Conseguenze:**
- Sessione via cookie (better-auth) tra origin diversi: `server/src/app.mjs` ha già
  `credentials: true` in CORS lato Fastify, ma better-auth stesso valida `trustedOrigins`
  indipendentemente — va aggiunto `AUTH_TRUSTED_ORIGINS=http://localhost:5173` (o la porta
  reale scelta da Vite, se 5173 è occupata — Vite incrementa automaticamente) in `server/.env`
  per lo sviluppo locale, altrimenti il login dalla UI fallisce silenziosamente lato
  better-auth. Vedi `swipe-web/README.md`.
- Nessun toolchain di generazione OpenAPI/tipi condiviso tra `server/` e `swipe-web/`: i tipi
  TypeScript in `swipe-web/src/lib/types.ts` sono scritti a mano e vanno tenuti allineati a
  mano con `server/src/db/schema.mjs` — stesso trade-off già accettato altrove in questo fork
  (vedi il commento in `types.ts`), non una svista.
- **Risolto in una sessione successiva:** un'inconsistenza reale emersa durante il primo giro di
  sviluppo di `swipe-web/` — "swipe destra dall'app" creava anche un'application tracciata,
  "swipe destra dal link one-click nel digest" creava solo lo swipe — è stata chiusa
  centralizzando la logica in `swipes/repo.mjs`'s `createSwipe` (vedi la sezione `modules/swipes`
  di `server/README.md`), cosicché entrambi i percorsi (e ogni client futuro) condividano lo
  stesso comportamento invece di doverlo replicare. `swipe-web/`'s `SwipePage.tsx` non chiama più
  `POST /applications` separatamente.

## D6 — ~~Il ponte markdown → JSON strutturato per il render~~ (SUPERSEDUTA da D8)

**Superseduta nella stessa giornata, prima di essere mai committata.** D6 descriveva una pipeline
che generava un CV/cover letter **da zero** via LLM a partire dal CV canonico in markdown
(`run-tailor.mjs` + `run-render.mjs` + `canonical-schema.mjs`), poi una seconda chiamata LLM per
strutturarlo in JSON per `build-cv-html.mjs`/`build-cv-latex.mjs`. L'utente ha chiarito esplicitamente,
subito dopo, che **il sistema non deve mai generare un CV o una cover letter da zero** — deve invece
adattare in place un file `.tex`/`.html` che l'utente ha già scritto lui stesso. Tutto il codice di
D6 (incluso il gemello mai-committato per la cover letter, un wizard a 4 domande) è stato rimosso
nella stessa sessione, prima che questo fork lo vedesse mai in un commit. Vedi **D8** sotto per la
sostituzione. Lasciata qui (invece di cancellata) per lo stesso motivo della tabella "Decisioni
rimandate" sotto: la cronologia di cosa è stato provato e perché è stato scartato resta leggibile.

## D7 — Storage dei documenti renderizzati: disco locale, non object storage

**Decisione:** `documents.fileUrl` (colonna presente dallo schema iniziale ma senza backend) punta a
un path relativo sotto `server/storage/` (gitignored), gestito da `lib/file-storage.mjs` con un
path-traversal guard. Nessun S3/R2/MinIO in questa fase.

**Motivazione:** il roadmap stesso (Fase 9) non ha ancora deciso l'hosting, ma orienta verso un
singolo VPS (Hetzner/Fly.io) — per quel modello di deploy il disco locale è la scelta più semplice
che funziona, non un compromesso. `fileUrl` salva un path relativo alla storage root, non un URL
pubblico: migrare a object storage in futuro tocca solo l'implementazione di `saveFile`/
`readStoredFile`, non lo schema DB né i chiamanti (`run-render.mjs`, la route di download in
`modules/tailor/routes.mjs`).

**Conseguenze:**
- Non sopravvive a una replica multi-istanza del server senza un volume condiviso — accettabile
  finché l'hosting resta un singolo VPS (Fase 9 ancora aperta, vedi tabella sotto).
- Il download (`GET /tailor/:applicationId/documents/:documentId/file`) passa sempre dal server
  (autenticato, scoped su `(id, userId, applicationId)`), mai un link diretto al file — stesso
  livello di protezione cross-utente di ogni altra route di questo fork (D1).

## D8 — Fase 6, rifatta: mai generare da zero, sempre tailorizzare in place un file dell'utente

**Decisione:** il sistema non genera mai un CV o una cover letter da zero via LLM. L'utente carica
**il proprio file `.tex` già scritto** una volta come documento canonico (`applicationId=null`, come
il markdown canonico prima) — un CV singolo file, un bundle a 3 file per la cover letter
(`main.tex`+`info.tex`+`body.tex`, layout fisso). Ogni application "tailorizza" quel file **in
place**: solo le sezioni di prosa estratte vengono patchate, mai preambolo/macro/struttura. Riusa
**esattamente** la meccanica che la CLI usa già per `latex-tex`/`cover-letter-tex`
(`lib/latex-content.mjs`'s `detectFamily`/`extractSlots`/`applyPatches`, `lib/letter-content.mjs`'s
`buildLetterManifest`/`applyLetterPatches`), non una reinvenzione.

**Motivazione:** richiesta esplicita e non negoziabile dell'utente, arrivata a metà sviluppo di D6
(vedi sopra) — l'output deve rispecchiare il file che l'utente ha già curato a mano (font, spaziatura,
struttura), non un documento ricostruito da un LLM che parte dal markdown. Riusare i meccanismi CLI
esistenti invece di inventarne di nuovi significa: zero rischio di fabbricazione aggiuntivo (i patch
sono span-replace su testo esistente, non generazione libera), lo stesso vincolo di budget grafico
(±5 caratteri per slot CV, verificato dal vivo) e lo stesso length-gate (1.5 pagine per la cover
letter) che la CLI ha già validato in produzione.

**Perché solo LaTeX, non anche HTML (scelta presa esplicitamente con l'utente):** la CLI non ha mai
avuto un equivalente "bring your own template" per HTML — solo per LaTeX (`modes/latex-tex.md`).
Costruire un meccanismo di slot-extraction per HTML arbitrario da zero, senza un riferimento CLI
già validato, avrebbe significato reinventare (con più rischio di rotture su HTML reale) invece di
riusare. HTML resta un gap onesto per una sessione futura, non finto qui.

**Perché il bundle a 3 file per la cover letter, non un singolo file semplificato (scelta presa
esplicitamente con l'utente):** la CLI stessa distingue `info.tex` (campi per-application, patchati
liberamente, nessun budget di lunghezza) da `body.tex` (riscrittura completa, gate post-compile sul
numero di pagine) da `main.tex` (mai toccato). Un singolo file avrebbe richiesto reinventare questa
distinzione da zero, perdendo la protezione "candidate-constant" (nome/email/telefono mai patchati
senza richiesta esplicita) e il length-gate già calibrato (`check-letter-length.mjs`).

**Conseguenze:**
- Nuovo endpoint di upload (`POST /tailor/cv/upload`, `POST /tailor/cover-letter/upload`), quindi
  `@fastify/multipart` come nuova dipendenza — non serviva prima (nessuna route accettava file).
- `documents.content` per il CV canonico/tailorizzato è il testo `.tex` grezzo (non markdown, non
  JSON) — coerente con `format: 'latex'` sull'enum già esistente, nessuna migrazione di schema
  necessaria oltre a quella già fatta per `format: 'pdf'` (D7, invariata).
- La cover letter, essendo un bundle multi-file (+ asset opzionali come una firma), non entra in
  `documents.content` — `documents.fileUrl` punta invece a una **directory** sotto
  `server/storage/` (D7, esteso con `saveDirectoryFiles`/`readDirectoryFile`/`copyDirectoryFiles` in
  `lib/file-storage.mjs`), non a un singolo file. Una route dedicata
  (`GET /tailor/:applicationId/documents/:documentId/bundle/:filename`) serve i singoli file di un
  bundle, distinta dalla route generica per un documento a file singolo (PDF).
- Il guardrail anti-fabbricazione (`guardrail.mjs`, invariato) resta in uso su ENTRAMBI i percorsi:
  per il CV, sul testo di tutti i patch proposti; per la cover letter, sul patch del `body` (e sui
  campi per-application), verificato contro il CV canonico dell'utente quando esiste — un
  degradamento onesto (non un blocco) se l'utente non ha ancora caricato un CV.
- Nessun retry automatico quando i patch superano il budget di ±5 caratteri (CV) — a differenza
  della CLI interattiva, che può chiedere all'utente di riprovare, il backend restituisce
  semplicemente un `422` con il dettaglio degli slot fuori budget: non c'è ancora un meccanismo di
  "riprova con feedback" automatico (gap onesto, non bloccante per l'uso reale).

## D9 — Fase 7 (one-click apply): solo compilazione + anteprima, mai invio automatico

**Decisione:** `modules/apply` compila il modulo di candidatura REALE (Playwright, sulla pagina ATS
vera) con i soli valori che l'utente ha fornito esplicitamente (profilo candidatura, risposte
standard, PDF di CV/cover letter già compilati), produce uno screenshot a pagina intera per la
revisione, **e si ferma lì**. Non esiste, in questo modulo, alcuna route o funzione che clicchi un
pulsante di invio/conferma su un sito reale — l'utente porta a termine la candidatura lui stesso,
sul sito vero, fuori da quest'app.

**Motivazione — presa esplicitamente con l'utente prima di scrivere codice:** questa è la fase a
rischio più alto dell'intera roadmap (lo dice il piano originale stesso, §3: ToS degli ATS,
CAPTCHA, doppia candidatura) — a differenza del tailoring documenti (Fase 6, che modifica solo
i file dell'utente), qui il codice interagisce con siti di terze parti reali e, se estesa fino
all'invio, invierebbe candidature reali a datori di lavoro reali. Tre opzioni erano sul tavolo:
- **Solo compilazione + anteprima (scelta):** il rischio più alto (submission automatica, doppia
  candidatura, invio prematuro) resta escluso per costruzione — non è un interruttore da
  disattivare, il codice per inviare semplicemente non esiste in questa iterazione.
- **Compilazione + invio dietro conferma esplicita (scartata per ora):** più fedele alla visione
  "one-click apply" del piano originale, ma introduce codice che esegue submission reali — rimandata
  a quando l'infrastruttura di anteprima sarà stata usata abbastanza da fidarsene.
- **Non fare Fase 7 ora (scartata):** l'utente ha scelto di procedere con la portata ridotta.

**Ambito tecnico della scelta:**
- Gate rigido su `apply_analyses.mode === 'auto'` (Fase 5) — un modulo classificato `assisted` o
  `manual`, o mai analizzato, viene rifiutato con `422` prima di aprire qualunque pagina.
- **Mai select/radio/checkbox**: `field-mapper.mjs` non tenta mai di indovinare un'opzione — un
  valore sbagliato in un menu a tendina (es. "anni di esperienza") scrive un dato reale sbagliato in
  una candidatura reale, un fallimento peggiore di un campo di testo vuoto che l'utente nota subito
  nello screenshot. Ogni select/radio/checkbox è sempre segnalato come "da completare a mano".
  Stessa filosofia "mai inventare" di D8, applicata qui alle risposte di un modulo invece che al
  contenuto di un documento.
  Nessuna risposta è mai generata da un LLM: solo dati che l'utente ha scritto lui stesso in
  `applicant_profiles` (telefono/LinkedIn/GitHub/portfolio/località/permesso di lavoro/preavviso) o
  nelle sue "risposte standard" (`customAnswers`, coppie pattern→risposta abbinate per sottostringa
  case-insensitive contro l'etichetta reale del campo).
- Un campo che il codice non sa compilare con certezza resta **vuoto**, mai una congettura.

**Conseguenze:**
- Nuova tabella `applicant_profiles` (`modules/applicant-profile`) — dati di form-filling mai
  scritti da un LLM, mantenuti dall'utente in Impostazioni.
- Nuovo valore `'png'` sull'enum `cv_format` esistente, per lo screenshot di revisione (riusa
  `documents` con `kind='apply_preview'` invece di una tabella nuova — stesso pattern di riuso già
  scelto in D7/D8).
- `modules/apply/field-inspector.mjs` è un cugino field-level di
  `modules/apply-analysis/form-inspector.mjs` (Fase 5, che produce solo conteggi per il verdetto
  auto/assistito/manuale) — duplicato deliberatamente invece di refactorizzato in comune, perché i
  due hanno bisogno di forme di ritorno diverse (conteggi vs. descrittori di campo con `label`/
  `name` per il mapping) e il riuso non valeva l'accoppiamento.
- **Verificato dal vivo contro una pagina di produzione reale**, non un fixture: un'offerta reale
  Anthropic su Greenhouse (classificazione forzata manualmente a `auto` per il test, dato che le 3
  offerte reali già classificate dalla Fase 5 sono `assisted`/`manual`/`manual` — nessuna era
  `auto`), 28 campi reali rilevati, 6 compilati correttamente (nome/cognome dal nome utente, email,
  telefono e LinkedIn dal profilo, una risposta standard "why anthropic" abbinata correttamente a
  una vera domanda aperta "Why Anthropic?"), 22 lasciati vuoti con una ragione specifica ciascuno —
  inclusi tutti i menu a tendina, un campo `g-recaptcha-response` (mai avvicinato), e i campi
  riconosciuti come "website"/"visa sponsorship" ma correttamente non compilati perché quei valori
  non erano ancora impostati nel profilo. Screenshot reale prodotto (1280×5449px, PNG valido).

## D10 — Gemini come provider LLM alternativo per test locali gratuiti

**Decisione:** `LLM_PROVIDER` (env var, default `anthropic`) sceglie tra Anthropic (D4, provider di
produzione) e Gemini (tier gratuito, nessuna carta di credito richiesta) tramite un unico punto di
dispatch, `modules/evaluate/llm-client.mjs`, importato da `run-evaluate.mjs` **e** da
`modules/tailor` (che riusava già lo stesso `callModel` di Anthropic) — entrambi ottengono il
provider alternativo senza modifiche proprie.

**Motivazione:** l'utente ha creato una API key Anthropic reale per testare l'app, ma l'account non
aveva credito (`"Your credit balance is too low"`, confermato dal vivo — la chiave stessa
autenticava correttamente, primo momento in cui questo progetto ha mai superato il confine `401`).
Tre opzioni erano sul tavolo: aggiungere $5 di credito Anthropic (zero lavoro, resta su D4), Ollama
locale (gratis per sempre ma richiede installare ~700MB+ di software e modello sul laptop
dell'utente), Gemini (tier gratuito via API, nessuna installazione). L'utente ha scelto Gemini.
Questo **non sostituisce D4** — Anthropic resta il provider di produzione di default — è
un'estensione esplicitamente prevista dalla motivazione originale di D4 stessa: *"L'interfaccia
interna resta multi-provider ... il provider è un dettaglio di configurazione."*

**Ambito tecnico della scelta:**
- `gemini-client.mjs` implementa la stessa forma `callModel({model, systemPrompt, userMessage,
  tier}) -> {text, usage}` di `anthropic-client.mjs`, rispecchiando il pattern già provato in
  `../../gemini-eval.mjs` (system prompt e messaggio utente come due parti di testo semplice, non
  un ruolo system dedicato) invece di inventarne uno mai testato.
- `tier` è accettato ma ignorato lato Gemini: a differenza dei knob `thinking`/`effort` di Anthropic
  (D4), questa versione dell'SDK non ha un equivalente per un "secondo passaggio" di qualità più
  alta — il modello gratuito gira due volte identico se lo score supera la soglia premium.
- **Bug reale scoperto e corretto durante la verifica dal vivo:** il primo modello scelto,
  `gemini-2.5-flash` (stesso nome usato da `gemini-eval.mjs`), ha restituito `404 — This model...
  is no longer available to new users` nonostante fosse ancora elencato nel catalogo modelli
  dell'API — deprecato per le nuove chiavi il 2026-06-17 secondo il commento di deprecazione già
  scritto in quello script, data ormai passata. Corretto passando a `gemini-flash-latest`, l'alias
  mobile che Google stessa mantiene puntato al modello flash corrente (oggi risolve a
  `gemini-3.6-flash`) — un cambio deliberato di filosofia (alias vs. snapshot fisso) per non dover
  ripetere questa correzione al prossimo giro di deprecazioni.
- `pricing.mjs`: i modelli Gemini hanno un costo esplicito **0/0** (non `null`) — `null` in questo
  file significa "modello sconosciuto, costo non stimabile", che è diverso e meno onesto di "questo
  è realmente gratuito". `budget.mjs`'s `coalesce(sum(cost_usd), 0)` tratta entrambi allo stesso
  modo nella somma, ma solo lo `0` esplicito registra la ragione reale nel dato.

**Verificato end-to-end dal vivo (2026-07-25), non solo per costruzione:** con `LLM_PROVIDER=gemini`
e una vera `GEMINI_API_KEY`, `POST /evaluate/:jobId` contro un job Anthropic reale (Account
Executive, Public Sector) e il CV di sviluppo reale ha prodotto la **prima valutazione LLM
end-to-end mai completata da questo progetto, in qualunque sessione** — non solo fino al confine
della chiamata come ogni verifica precedente con Anthropic (sempre fermata da `401`/credito
insufficiente): un report A-G completo, score `1.2/5` motivato correttamente (il CV di sviluppo è
un profilo tecnico ambientale/dati, il ruolo è vendita enterprise senior in Australia — gap reale,
non allucinato), `tier: 'economy'` (la soglia premium 3.8 correttamente non superata, il
secondo passaggio non è scattato — l'imbuto D4 funziona anche con questo provider), `costUsd:
"0.000000"` (zero esplicito, confermato in `evaluations` via risposta API). Riscontrato anche un
`503 Service Unavailable` transitorio ("alta domanda") al primo tentativo — non un bug, riprovato
con successo al secondo.

**Conseguenze:**
- Nuove env var: `LLM_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL_ECONOMY`, `GEMINI_MODEL_PREMIUM`
  (vedi `.env.example`). `config.llm.economyModel`/`premiumModel` risolvono già al provider attivo —
  nessun chiamante (`run-evaluate.mjs`, `modules/tailor`) deve sapere quale provider è in uso.
- Nuova dipendenza `@google/generative-ai` (stessa versione già usata da `../../gemini-eval.mjs` a
  livello di CLI, `^0.24.1`) — introduce zero vulnerabilità proprie (verificato con `npm audit`
  filtrato sul pacchetto). Le 39 vulnerabilità totali oggi in `server/` sono tutte preesistenti in
  `drizzle-kit`/`mjml`/`fastify` — la nota precedente in questo documento ("4 moderate") era
  ormai stale rispetto all'albero delle dipendenze attuale; non risolte qui (richiederebbero
  breaking change a monte), stesso rischio a bassa urgenza già accettato altrove.
- `modules/tailor` (Fase 6, D8) eredita il supporto Gemini gratis, ma **non è stato verificato dal
  vivo in questa sessione** — solo `modules/evaluate` lo è stato. Da fare quando si testa Fase 6
  con questo provider.

## Continuazione (2026-08-03): D8 verificato dal vivo per la prima volta, un vero bug trovato e corretto

**Contesto operativo, non una decisione di prodotto:** questa sessione aveva costruito in parallelo
(senza fare pull prima) una seconda linea di sviluppo per Fase 6/7/multi-LLM, mai pushata. Su
richiesta esplicita dell'utente ("voglio sovrascrivere quello fatto oggi con quello che avevo fatto
in precedenza"), quella linea è stata scartata (conservata su un branch locale
`app-ready-session-2026-08-03` per sicurezza, mai su GitHub) e il branch locale riportato a
combaciare esattamente con `origin/app-ready` — questa architettura (D8/D9/D10 sopra) resta quindi
l'unica in vigore. Il resto di questa nota documenta il test end-to-end reale che è seguito.

**Incidente reale trovato e corretto prima di procedere:** il database Postgres locale di sviluppo
aveva eseguito, nelle ore precedenti, le migration della linea di sviluppo scartata (che aggiungeva
le proprie tabelle/colonne con una propria numerazione 0003+). La tabella di tracking di
drizzle-kit (`__drizzle_migrations`) segna le migration applicate per **posizione numerica**, non
per hash-per-file — risultato: con 8 migration già registrate ma solo 5 file reali (0000-0004) ora
presenti, `npm run db:migrate` ha riportato "successo" senza applicare le due migration reali
(0003/0004, che aggiungono i valori `'pdf'`/`'png'` all'enum `cv_format`) — un tailoring CV è
infatti fallito con `invalid input value for enum cv_format: "pdf"` alla primissima prova reale.
Corretto applicando a mano le due `ALTER TYPE ... ADD VALUE` mancanti direttamente sul database
(operazione additiva, nessuna perdita di dati). Tabelle/colonne orfane della linea scartata
(`apply_executions`, `llm_credentials`, `users.llm_provider`,
`documents.file_data`/`file_mime_type`/`file_name`) restano nel database come **debris innocuo** —
Drizzle non le referenzia mai da `schema.mjs` attuale, quindi non hanno alcun impatto funzionale;
non ripulite per non rischiare operazioni distruttive non necessarie su un database di sviluppo
condiviso tra sessioni. **Lezione operativa:** due linee di sviluppo divergenti che condividono lo
stesso database fisico possono corrompere silenziosamente il tracking delle migration — verificare
sempre `SELECT enumlabel FROM pg_enum WHERE enumtypid = '<enum>'::regtype` (o l'equivalente per la
tabella coinvolta) contro lo schema atteso quando un `db:migrate` "riuscito" produce comunque un
errore di schema a runtime.

**Verificato end-to-end con un account nuovo reale (non il seed di sviluppo) e una vera chiave
Gemini fornita dall'utente:** sign-up → search profile → evaluate (score reale) → swipe destra →
upload CV `.tex` (famiglia `resumeSubheading`, da `examples/latex-tex/`) → **`POST
/:applicationId/cv` completato con successo, `compiled: true`** — la primissima volta in assoluto
che questo percorso raggiunge una compilazione LaTeX riuscita (un motore reale, `tectonic`, risulta
disponibile in questo ambiente; le sessioni precedenti si erano sempre fermate prima, al confine
`401`/nessun motore). PDF scaricato e ispezionato visivamente: valido, contenuto plausibile. Stesso
esito per la cover letter (`examples/cover-letter-tex/`): **`bodyPatched: true`, `compiled: true`**,
length-gate correttamente segnalato come "non valido" (pagina 2 troppo corta) — comportamento
informativo, non bloccante, esattamente come da design.

**Un vero bug trovato ispezionando visivamente il PDF della cover letter, non da un test
automatico:** il saluto risultava "Dear Hiring Team, Hiring Team," — duplicato. Causa: il template
compone `\greeting\ \recipient,` (due macro separate), ma il prompt (`latex-cover-letter-prompt.mjs`)
non spiegava al modello che il campo "greeting" è **solo la parola di saluto** ("Dear"), non l'intera
riga — Gemini ha ragionevolmente prodotto "Dear Hiring Team," come valore del campo, duplicando poi
il destinatario già concatenato dal template. Corretto aggiungendo un chiarimento esplicito nel
prompt con l'esempio del bug stesso; verificato di nuovo dal vivo con una vera chiamata Gemini —
saluto ora corretto ("Dear Hiring Team,").

**Onestamente non ancora verificato in questa continuazione:** il percorso PDF-as-is (percorso
(a), `uploadCanonicalCvPdf`), Fase 7 (`modules/apply`) oltre il gate `422` su un job non-`auto`
(nessun job disponibile in questo ambiente è mai stato classificato `auto`), e Fase 5 su un
campione più ampio di provider ATS.

## Decisioni rimandate — stato

Le tre righe di questa tabella (scritta prima di iniziare a scrivere codice) sono ora tutte
risolte. Lasciate qui con il puntatore alla decisione effettiva, invece di essere cancellate,
così la cronologia di "cosa era aperto e come è stato chiuso" resta leggibile.

| Tema | Quando si decide | Orientamento iniziale | Risolto in |
|---|---|---|---|
| Libreria auth (better-auth vs Auth.js vs Clerk) | Fase 1 | better-auth (self-hosted, niente vendor lock) | ✅ better-auth, invariato — vedi `modules/auth` in `server/README.md` |
| Provider email transazionale | Fase 3 | Resend o Postmark | ✅ Resend, invariato — vedi `modules/mail` in `server/README.md` |
| PWA vs Expo per lo swipe | Fase 4 | PWA React + framer-motion | ✅ Vite + React + TS + framer-motion — vedi D5 sopra |
| Hosting | Fase 9 | VPS singolo (Hetzner/Fly.io) | ⏳ non ancora — Fase 9 non iniziata |
