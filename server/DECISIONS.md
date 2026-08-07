# Decision Record — Sezione 1 della roadmap

> Decisioni architetturali prese il 2026-07-20, prima di scrivere codice (D1-D4); D5 e successive
> aggiunte durante lo sviluppo. Riferimento: [ROADMAP-APP.md](../ROADMAP-APP.md) per l'audit
> aggiornato con lo stato di ogni fase e i prossimi passi.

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

## D11 — Allineamento di visione con l'utente (2026-08-03): quattro decisioni che riformano la roadmap

**Nota di rinumerazione (aggiunta durante il recupero del branch isolato, vedi D14):** questa
decisione e le successive D12/D13 sono state scritte originariamente come D7/D9/D10 su un branch
locale (`app-ready-session-2026-08-03`) che si era divergente da questa linea proprio a partire da
D6. Rinumerate qui in coda (D11+) invece di reinserite nella loro posizione cronologica originale,
per non dover rinumerare (e correggere gli auto-riferimenti sparsi nel codice di) il D7/D8/D9/D10
già in vigore su questa linea. Il contenuto sotto è quello originale, non riscritto, salvo dove
esplicitamente annotato come "nota aggiunta in fase di merge".

**Contesto:** a metà di una sessione di sviluppo autonomo su Fase 6, l'utente ha condiviso la sua
visione completa del prodotto finito. Confrontata con lo stato costruito, emergevano 4 elementi
nuovi o in conflitto con scelte già fatte — troppo grandi/rischiosi per decidere da soli, quindi
sottoposti esplicitamente all'utente prima di continuare. Risposte ricevute, qui registrate come
decisione:

**D11.1 — LinkedIn/Indeed: NESSUNA automazione di account personali.** L'utente ha scelto di restare
sull'approccio attuale, sicuro: solo API pubbliche degli ATS (Greenhouse/Lever/Ashby/Workday/...),
zero login/scraping/automazione su account personali dell'utente. Conferma esplicita del rischio già
noto ("LinkedIn Easy Apply con credenziali dell'utente gestite dal server → rischio ban
dell'account"). **Conseguenza:** questo resta definitivamente fuori scope, non
un "non ancora" — va ridiscusso esplicitamente se mai riconsiderato, non riaperto silenziosamente.

**D11.2 — Multi-LLM: modello ibrido (hosted + bring-your-own-key).** L'utente potrà continuare a
usare l'imbuto Anthropic hosted attuale (D4, invariato come default) OPPURE portare la propria
chiave API (Anthropic/Gemini/altro) o puntare al proprio Ollama locale. **Conseguenza
architetturale, non ancora costruita:** serve (a) una tabella/colonne per la preferenza provider +
storage cifrato della chiave dell'utente, (b) astrarre `evaluate/anthropic-client.mjs` e il
`callModel` riusato da `modules/tailor` dietro un'interfaccia multi-provider (il progetto ha già
`gemini-eval.mjs`/`openai-eval.mjs`/`ollama-eval.mjs` lato CLI come prova del pattern, non ancora
portati nel server). Non ancora iniziato — voce di roadmap a sé, vedi ROADMAP-APP.md §4.

**D11.3 — Chat per-application: livello AGGIUNTIVO, non sostitutivo.** La generazione one-shot di
Fase 6 (`modules/tailor`, il modale con Risultato/Differenze/PDF appena costruito) resta la "prima
bozza"; una chat conversazionale per application si aggiungerà SOPRA per rifinire CV/cover letter
e rispondere a domande sull'azienda/ruolo — non la rimpiazza. **Conseguenza:** il lavoro già fatto
(diff view, render PDF) non va rifatto; la chat è un modulo nuovo e a sé (storico messaggi per
application, un endpoint di conversazione, UI di chat) che si costruirà DOPO aver completato il
resto di Fase 6 nella sua forma attuale. Non ancora iniziato.

**D11.4 — Apply-via-email: quarta via del classificatore Fase 5, confermata e ora implementata.**
Estende le tre classi esistenti (🟢 auto / 🟡 assistito / 🔴 manuale) con 🟣📧 **email**
(`apply_analyses.mode` enum esteso via migration `0003_wealthy_colossus.sql`, solo aggiunta valore,
zero perdita dati). Rilevamento a due livelli, nello stesso spirito conservativo del resto della
Fase 5: (1) un link DOM `a[href^="mailto:"]` sulla pagina ispezionata da Playwright
(`form-inspector.mjs`'s `mailtoAddress`, segnale primario e affidabile), (2) un fallback testuale
sulla JD stessa (`classify.mjs`'s `findApplyEmailInJd`, un indirizzo email vicino a una parola
chiave di candidatura), usato **solo** quando il primo livello Playwright non trova già un form
online (`totalFieldCount === 0`) — per non confondere un contatto recruiter secondario menzionato
in una JD con canale ATS normale con il vero canale di candidatura. Genera anche una bozza mail su
misura (`modules/tailor/apply-email-prompt.mjs` + `run-apply-email.mjs`, porto semplificato di
`modes/email.md`'s variante `hr_application` **soltanto** — le altre quattro varianti richiedono
contesto conversazionale dal vivo che questa pipeline non ha, stessa motivazione già data per la
cover letter e `modes/cover.md`), stesso guardrail anti-fabbricazione riusato invariato. Nuova route
`POST /:applicationId/apply-email` (`409` se l'application non è classificata 'email' — nessun
indirizzo destinatario noto); nessuna route PDF, l'email va copiata in un client di posta, non
scaricata. Frontend: badge 📧 "Via email" nel tracker, bottone "Genera bozza email" (visibile solo
per quel verdetto) apre `ApplyEmailModal.tsx` con oggetto/corpo copiabili singolarmente. Tutto
verificato end-to-end: curl reali per ogni percorso di errore (incluso il `409`), la pipeline reale
fino allo stesso confine Anthropic già raggiunto da CV/cover-letter (`401`, confermato nel log del
server), e un vero browser Playwright per badge→bottone→modale→copia-negli-appunti (con permessi
clipboard concessi esplicitamente al contesto browser, altrimenti bloccata dal browser stesso).
**Incidente operativo durante la verifica, corretto sul momento:** il processo server con
`node --watch` aveva smesso di riavviarsi da solo dopo diverse modifiche consecutive (stesso PID
da prima di tutte le modifiche della sessione) — riscontrato esattamente come il promemoria
operativo già scritto altrove in questo documento ("verificare sempre `ps aux`/`lsof -i :PORT`
prima di fidarsi che un riavvio abbia avuto effetto"), risolto uccidendo il processo e
riavviandolo a mano. **Correzione dati durante lo stesso test:** un `UPDATE` diretto su Postgres
per simulare la classificazione 'email' del job Anthropic aveva sovrascritto una riga
`apply_analyses` reale preesistente (da un'analisi Playwright vera di una sessione precedente)
senza salvarne prima lo stato — rilevato subito e corretto **rieseguendo il classificatore reale**
(`POST /apply-analysis/:jobId`) invece di lasciare il dato mancante o inventato, producendo una
verifica live più fresca (`mode: 'assisted'`, Greenhouse, 10 campi, 1 domanda aperta) al posto di
quella persa.

**Nota minore emersa nella stessa conversazione, aggiornata dopo verifica:** l'utente ha menzionato
un filtro "dimensione azienda" tra i criteri di ricerca — `search_profiles` oggi non ce l'ha (titoli,
località, remote policy, salario minimo, blacklist, deal-breaker sì). **Non è però una semplice
aggiunta di colonna:** verificato che `jobs` non ha (e le API pubbliche degli ATS scansionate —
Greenhouse/Lever/Ashby/Workday — non espongono) alcun segnale di dimensione azienda nei listing.
Aggiungere il campo solo lato `search_profiles` senza un modo di popolarlo/verificarlo
riprodurrebbe esattamente l'anti-pattern già segnalato altrove in questo progetto (la colonna morta
`evaluations.score_breakdown`, mai scritta da nessuna parte della pipeline). Bloccato su una
decisione di fonte dati non ancora presa (es. curation manuale per azienda in `portals.yml`, l'unica
via che non richiede scraping di terze parti — coerente con D11.1) — non implementato per questo
motivo, non per pigrizia.

**Ingestione CV PDF path (b) (import → markdown canonico), tentata sul branch isolato, non
recuperata — vedi D14.** Costruiva un secondo formato di CV canonico (`format='markdown'`) accanto
a quello di D8 (`format='latex'`/`'pdf_uploaded'`), incompatibile con la pipeline di tailoring D8
(che legge solo `.tex`) — avrebbe prodotto un CV canonico che nessuna route di tailoring può usare.
Il percorso (b) dell'ingestione PDF (vedi `ROADMAP-APP.md` §4) resta quindi non tentato su questa
linea, come già documentato in `server/README.md`.

## D12 — Chat per-application (D11.3): seed gratuito, generazione documenti sempre deliberata

**Decisione:** la chat per-application (confermata come livello aggiuntivo in D11.3) è implementata
con due scelte che si scostano deliberatamente dalla formulazione letterale della visione originale
dell'utente:

1. **Il primo messaggio della chat è gratuito.** Ad ogni swipe destra/su, `chat/seed.mjs` genera il
   messaggio di apertura riusando il **report di valutazione già calcolato** dalla pipeline
   giornaliera (`evaluations.reportMarkdown`, trailer `SCORE_SUMMARY` rimosso con lo stesso regex
   già usato lato client in `report.ts`) — **zero chiamate LLM aggiuntive**. Se non esiste ancora
   una valutazione per quel job, un messaggio di fallback onesto lo dice esplicitamente, senza
   inventare un riassunto.
2. **CV e cover letter restano azioni deliberate anche dentro la chat**, mai generate
   automaticamente allo swipe. Sottoposto esplicitamente all'utente (vedi conversazione
   pre-implementazione, 2026-08-03): la visione originale chiedeva la generazione automatica di
   entrambi i documenti ad ogni like, ma questo avrebbe significato due chiamate al modello premium
   non gated su OGNI swipe destra/su, senza alcun tetto di spesa esistente per questo percorso
   (a differenza della pipeline di valutazione bulk, che ha già `budget.mjs`). L'utente ha scelto
   di mantenere la generazione come azione deliberata, coerente con la filosofia di controllo costi
   già stabilita per il resto di Fase 6.

**Conseguenze architetturali:**
- **Una conversazione per application**, non una tabella "conversations" separata:
  `applicationId` stesso è la chiave della conversazione (relazione 1:1, nessuna entità di join
  necessaria). Tabella `chat_messages` (`role`: `'user'|'assistant'`, mai `'system'` — il system
  prompt è ricostruito ad ogni chiamata da `chat-prompt.mjs`, mai salvato come parte dello storico).
- **`callModel` esteso una terza volta** (dopo `documentBase64` per l'ingestione PDF): un parametro
  opzionale `history` — un array di turni `{role, content}` antecedenti, passato prima del nuovo
  turno utente. I valori di `chat_messages.role` combaciano 1:1 con i ruoli dei messaggi dell'API
  Anthropic, quindi è un passthrough diretto, non una struttura parallela da tenere allineata.
- **Tier economy per la Q&A libera**, non premium — a differenza di CV/cover letter/apply-email
  (sempre premium, un'azione singola e ad alto valore), una chat può avere molti turni: lo stesso
  principio dell'imbuto economy→premium di D4, applicato a un nuovo tipo di chiamata.
- **Le due azioni "rigenera" (`POST /chat/:id/regenerate-cv`, `.../regenerate-cover-letter`)
  chiamano `tailorCvForApplication`/`tailorCoverLetterForApplication` — le stesse funzioni di D8
  (`modules/tailor/run-cv-tailor.mjs`/`run-cover-letter-tailor.mjs`, il patch-in-place LaTeX), non
  un percorso di generazione parallelo. **Nota aggiunta in fase di merge (D14):** questa sezione
  descriveva originariamente un `extraInstructions` opzionale piegato nel prompt e la riapertura di
  `TailoredCvModal`/`CoverLetterModal` col risultato — entrambi non recuperabili, perché D8 non
  espone un punto di innesto per istruzioni extra e quei due modali sono stati eliminati col resto
  della generazione da zero (D6 di questa linea). Il risultato della rigenerazione via chat si vede
  quindi da dove si vede sempre un risultato di tailoring D8: il bottone "Tailor CV"/"Tailor Cover
  letter" della card nel Tracker (`TailorActions`), non da un modale aperto dalla chat stessa.
- **Nessun tool-use/agentic loop reale.** Il modello non decide autonomamente di generare un
  documento — sono due bottoni espliciti nella UI che l'utente preme, che portano l'eventuale testo
  scritto nella textarea come istruzioni extra. Scelta deliberata per restare nello scope
  realizzabile in una sessione e verificabile con certezza, non un tentativo mancato di function
  calling — documentato come limite onesto, non presentato come "l'IA ha deciso".
- **Nessun guardrail automatico sulla Q&A libera** (a differenza dei documenti generati): una
  risposta conversazionale non ha la stessa forma di un documento da controllare contro le skill
  JD-gap. La regola "mai fabbricare" resta nel prompt di sistema, ma qui l'enforcement è solo
  a livello di istruzione, non di codice — limite onesto, documentato in `server/README.md`.

**Verificato end-to-end in questo ambiente:** un vero swipe destra su un job **senza** valutazione
ha prodotto il messaggio di fallback corretto; un vero swipe su un job **con** una valutazione
reale seminata ha prodotto il messaggio con score e report corretti, trailer rimosso; tutti i
percorsi di errore con curl reali (`400`/`401`/`404`); la Q&A libera ha raggiunto lo stesso confine
Anthropic reale di ogni altro modulo LLM (`401 invalid x-api-key`) — **con il messaggio utente
comunque salvato** anche se la risposta dell'assistente fallisce (comportamento onesto: l'utente lo
ha davvero inviato); entrambe le azioni di rigenerazione hanno raggiunto lo stesso confine. Lato UI,
un browser Playwright reale ha mostrato: il messaggio seminato con contenuto reale, l'invio di un
messaggio con bolla utente visibile e l'errore mostrato correttamente per la chiamata LLM fallita,
e il click su "Rigenera CV su misura" (con la sola chiamata LLM mockata) — confermato con
screenshot, prova diretta che il livello chat è effettivamente additivo. **Non riverificato dopo il
recupero via merge (D14)** contro D8's `tailorCvForApplication`/`tailorCoverLetterForApplication`
reali (solo `tsc -b`/`oxlint` puliti sul codice adattato) — da fare in una sessione futura con una
vera chiave LLM.

## D13 — Multi-LLM (D11.2): modello ibrido, 3 provider effettivi (non 4), documento-PDF Anthropic-only

**Decisione:** l'utente può scegliere quale LLM alimenta le proprie chiamate (evaluate, tailoring
CV/cover letter/email, chat) — hosted Anthropic (default, imbuto D4 invariato) o una chiave/endpoint
proprio per Anthropic, Google Gemini, o un endpoint compatibile OpenAI. **Confermato dall'utente:
tutti e quattro** (Anthropic BYOK, Gemini, OpenAI, Ollama locale) — ma implementati come **3
provider architetturali**, non 4:

- **`anthropic_hosted`** — default, nessuna riga di credenziali, usa `config.llm.anthropicApiKey`
  di questo server (invariato).
- **`anthropic`** — chiave Anthropic propria dell'utente, stesso client/funnel del percorso hosted.
- **`gemini`** — chiave Google Gemini propria, via `@google/genai` (nuova dipendenza).
- **`openai_compatible`** — copre **sia OpenAI reale sia un Ollama locale sia qualsiasi altro
  endpoint compatibile**, via `openai` npm package (nuova dipendenza) con `baseURL` configurabile.
  **Ollama non è un quarto provider**: la sua API HTTP è già compatibile OpenAI
  (`/v1/chat/completions`), quindi è lo stesso client puntato su un `baseUrl` diverso (es.
  `http://localhost:11434/v1`), non una quarta implementazione da mantenere. Verificato dal vivo:
  con `baseUrl`+modello configurati correttamente ma nessun Ollama in ascolto in questo ambiente,
  il codice ha tentato una vera connessione di rete a `localhost:11434` (`ECONNREFUSED`) — stesso
  pattern "confine reale raggiunto" di ogni altra verifica in questa sessione.

**Storage:** `users.llmProvider` (enum, default `anthropic_hosted`) + nuova tabella
`llm_credentials` (una riga per `(userId, provider)`, mai per `anthropic_hosted`) — un utente può
tenere più provider salvati anche se solo uno è "attivo", così tornare a uno già configurato non
richiede reinserire la chiave. **Cifratura at-rest** (`modules/llm/crypto.mjs`, AES-256-GCM via
`node:crypto`, nessuna dipendenza nuova): formato `iv:authTag:ciphertext` in una singola colonna
text, chiave master da `CREDENTIALS_ENCRYPTION_KEY` (nuova env var, 32 byte/64 hex,
`openssl rand -hex 32`). **Verificato in isolamento:** roundtrip cifra/decifra corretto, e un
ciphertext manomesso viene correttamente rifiutato (GCM auth tag). La chiave in chiaro non è **mai**
restituita al client dopo il salvataggio — `GET /me/llm-credentials` espone solo `hasApiKey:
boolean` + metadati, mai `apiKey`.

**Astrazione (`modules/llm/`):** ogni punto di chiamata esistente (evaluate, tailor CV, cover
letter, apply-email, chat) passa da un client Anthropic-only diretto a `llm/call-model.mjs`'s
`callModel({userId, ...})` — un'unica funzione che risolve il provider dell'utente
(`llm/resolve.mjs`) e dispatcha all'implementazione giusta (`llm/providers/{anthropic,gemini,
openai-compatible}.mjs`), tutte con la stessa forma di ritorno `{text, usage}`. I chiamanti non
passano più `model` esplicitamente — lo ricevono indietro nel risultato (`result.model`) per
`estimateCostUsd`/persistenza, dato che ora dipende dal provider risolto, non da una costante
globale. **Nota aggiunta in fase di merge (D14):** questa astrazione è stata scritta originariamente
per 6 punti di chiamata (includeva anche "import PDF", `modules/documents`) — quel modulo non è
stato recuperato (vedi la nota sotto D11-session-dropped e D14), quindi oggi sono 5. `documentBase64`
resta comunque nel dispatcher (dormiente, nessun chiamante attivo) invece di rimosso, essendo
infrastruttura generica riusabile se un'ingestione PDF compatibile con D8 verrà mai costruita.

**Limiti onesti di v1 (non finti come equivalenti):**
- **`documentBase64` era pensato per l'ingestione CV PDF (Fase 6.3) e resta Anthropic-only** — solo
  Claude supporta un blocco di contenuto `document` nativo nell'API Messages; Gemini/OpenAI-
  compatible non hanno un equivalente wired qui. `call-model.mjs` lancia `DocumentNotSupportedError`
  (422) se un chiamante futuro lo usa con un provider non-Anthropic attivo. **Un bug reale trovato e
  corretto durante la verifica originale:** il controllo iniziale (`if (documentBase64 && ...)`)
  trattava una stringa vuota come "nessun documento" (truthiness, non presenza) — un file di test
  vuoto ha silenziosamente bypassato il blocco e raggiunto Gemini. Corretto con
  `documentBase64 !== undefined`, invariato in questo recupero.
- **Nessuna configurazione di "reasoning effort" equivalente per Gemini/OpenAI-compatible.** Il
  tier premium di Anthropic attiva `thinking: adaptive` + `effort: high` (D4); per gli altri due
  provider il tier seleziona SOLO quale modello usare (economy vs premium), non un tuning di
  ragionamento aggiuntivo — ogni provider ha un meccanismo diverso (Gemini's `thinkingConfig`,
  OpenAI's `reasoning_effort` sui modelli o-series) e implementarli tutti fedelmente è fuori scope
  per questa v1.
- **`estimateCostUsd` resta popolato solo per i modelli Anthropic** (`pricing.mjs`, tabella
  esistente, invariata) — già progettato per restituire `null` su un modello non mappato, quindi
  Gemini/OpenAI-compatible ottengono `costUsd: null` onesto invece di un numero indovinato, non un
  crash.
- **Nessun modello di default universale per un endpoint personalizzato.** Se l'utente configura
  `openai_compatible` con un `baseUrl` custom (es. Ollama) ma non specifica `economyModel`/
  `premiumModel`, `resolveLlmConfig` lancia `LlmModelNotConfiguredError` (422) invece di indovinare
  un nome modello che quasi certamente non esiste su quell'endpoint (un "gpt-4o" locale non ha
  senso) — l'utente deve specificare esplicitamente cosa ha disponibile.

**Un secondo bug reale trovato durante la verifica, di portata più ampia del previsto:** il
bottone "Elimina" delle credenziali LLM ha prodotto un `500` reale — non un bug nel nuovo codice,
ma la **stessa classe di bug già corretta due volte in `apiFetch`** (POST/PUT/PATCH senza body +
`content-type: application/json` → Fastify rifiuta con `FST_ERR_CTP_EMPTY_JSON_BODY`), questa volta
su `DELETE`, che la correzione precedente non copriva. Un test diretto con curl ha confermato che
**non è specifico del client**: `DELETE /search-profiles/:id` con lo stesso pattern falliva
identicamente contro il server reale, a prescindere dal chiamante — un bug latente preesistente in
ogni route DELETE dell'app, semplicemente mai esercitato in questo modo prima. Corretto **alla
radice lato server** (non un terzo patch lato client): un `addContentTypeParser('application/json',
...)` globale in `app.mjs` tratta un body vuoto come `{}` invece di lasciare che il parser JSON di
default di Fastify lanci l'errore — elimina l'intera classe di bug per ogni client/metodo, presente
e futuro, invece di richiedere che ogni chiamata futura ricordi di mandare `'{}'` esplicitamente.
Verificato che un body JSON reale continui a fare il parsing normale dopo il cambio.

**Verificato end-to-end in questo ambiente, tutti e tre i provider effettivi fino al confine reale
di rete/API:** Anthropic hosted (invariato, stesso `401 invalid x-api-key` di sempre); Gemini con
una chiave fittizia salvata/attivata → raggiunto **il vero endpoint
`generativelanguage.googleapis.com`**, `API_KEY_INVALID`; OpenAI-compatible con una chiave fittizia
→ raggiunto **il vero endpoint `api.openai.com`**, `401 Incorrect API key provided` (con la chiave
fittizia persino echeggiata mascherata nel messaggio d'errore di OpenAI); lo stesso provider
ripuntato su un endpoint locale stile Ollama con modelli configurati → tentata una vera connessione
di rete a `localhost:11434`, `ECONNREFUSED` (nessun Ollama in esecuzione qui). Tutti i percorsi di
errore verificati con curl reali (credenziali mancanti → switch bloccato con `400` prima ancora di
toccare l'LLM; modello non configurato su endpoint custom → `422`; documento PDF su provider non-
Anthropic → `422`). Lato UI, un browser Playwright reale ha verificato l'intero ciclo: 4 card
provider mostrate, salvataggio credenziali Gemini (senza mai esporre la chiave in chiaro),
attivazione (badge "Attivo" si sposta), ritorno a hosted, eliminazione della credenziale (badge
sparisce) — confermato con screenshot.

**Un terzo bug reale trovato con una vera chiave Gemini** (fornita dall'utente il 2026-08-03 in
preparazione al test reale di stasera, non più una chiave fittizia): i default `gemini-2.5-flash`/
`gemini-2.5-pro` di `DEFAULT_MODELS` in `resolve.mjs`, mai verificati fino a quel momento contro una
chiave vera, restituivano entrambi `404 — "no longer available to new users"` da Google, pur
comparendo ancora nella risposta di `ListModels` (una trappola silenziosa: la lista modelli non
riflette cosa una chiave può davvero invocare). Interrogando `ListModels` con la chiave reale e
testando `generateContent` sui candidati, `gemini-flash-latest` ha funzionato; `gemini-pro-latest`
ha restituito `429 RESOURCE_EXHAUSTED` con **`limit: 0`** esplicito per il free tier (non un
rate-limit transitorio) — il piano gratuito di Google non concede semplicemente alcuna quota al
modello pro. Corretto puntando **entrambi** i tier di default a `gemini-flash-latest`: un default a
due livelli (`flash`/`pro`) per un provider il cui piano gratuito ha quota zero sul modello premium
avrebbe reso ogni valutazione con score ≥ soglia premium un `500` garantito — esattamente il
provider che questo utente ha detto di voler usare stasera proprio per il piano gratuito. Un utente
con un piano Gemini a pagamento può comunque impostare `economyModel`/`premiumModel` espliciti sulla
propria credenziale salvata (già supportato, invariato) per un vero funnel a due livelli. **Verificato
end-to-end con la valutazione reale di un job reale** (Palantir, JD da 3597 caratteri): `200`, score
`4.1`, report strutturato completo, `parseScoreSummary` (tarato sulle convenzioni di output di
Claude) ha correttamente estratto il blocco `---SCORE_SUMMARY---` anche dall'output di Gemini senza
alcun adattamento — la chiave e l'attivazione sul provider sono poi state rimosse dall'utente dev
di test, lasciandolo su `anthropic_hosted` per non interferire con l'account nuovo che verrà creato
durante il test reale di stasera.

**One-click apply con submit reale (`modules/apply-execute`), tentato sul branch isolato, non
recuperato — vedi D14.** Quella linea aveva costruito un `submit.mjs` che clicca davvero il
pulsante "Submit application" su una pagina Greenhouse reale (dietro un secondo `POST .../submit`
esplicito, come "gate umano" via conferma in-app). Contraddice direttamente D9 sopra — che su questa
linea resta la decisione in vigore: **nessuna route che clicchi un bottone di invio su un sito
reale esiste in questo backend.** Non un'implementazione a metà da completare: uno scarto
deliberato per lo stesso motivo per cui D9 fu scelta invece dell'opzione "compilazione + invio
dietro conferma" già scartata allora (vedi D9's "Compilazione + invio dietro conferma esplicita
(scartata per ora)"). `modules/apply` (D9, sopra) resta l'unico modulo Fase 7 di questa linea.

## D14 — Recupero (parziale) del branch isolato `app-ready-session-2026-08-03`

**Contesto:** questo branch, descritto nella nota "Continuazione (2026-08-03)" sotto D10, era già
stato trovato e scartato una volta lo stesso giorno (l'utente scelse esplicitamente di sovrascriverlo
con l'architettura D8/D9/D10). In una sessione successiva, il branch locale è stato ritrovato di
nuovo (mai pushato su GitHub, sopravvissuto solo come branch locale) mentre si rispondeva a una
domanda apparentemente innocua ("a quando risale l'ultimo commit pushato?"). Riesaminato il contenuto
con l'utente, questa volta la decisione è stata di recuperarne le parti compatibili invece di
scartarlo di nuovo — confermato esplicitamente, inclusa la consapevolezza dello scarto precedente.

**Cosa è stato integrato, riscritto per funzionare sopra D8 invece che sopra l'architettura
da-zero originale:**
- **D11 (ex-D7 di quella linea)** — allineamento di visione con l'utente, incluso l'intero D11.2
  (multi-LLM) come mandato architetturale.
- **D13 (ex-D10)** — multi-LLM bring-your-own-key (`modules/llm/`) — l'unico pezzo integrato senza
  modifiche concettuali, ma con `run-cv-tailor.mjs`/`run-cover-letter-tailor.mjs` (D8) migrati dal
  vecchio `evaluate/llm-client.mjs` (Anthropic-only, ora eliminato insieme a
  `gemini-client.mjs`/`anthropic-client.mjs`) al nuovo `llm/call-model.mjs`, cosa che quella linea
  non aveva mai potuto fare perché D8 non esisteva ancora lì.
- **D12 (ex-D9)** — chat per-application (`modules/chat/`) — riscritta per rigenerare CV/cover
  letter chiamando le funzioni D8 invece delle funzioni da-zero eliminate; perso il parametro
  `extraInstructions` (D8 non ha un punto di innesto equivalente).
- **Apply-via-email (D11.4)** — `modules/tailor/run-apply-email.mjs` + `apply-email-prompt.mjs` —
  integrato senza conflitti concettuali con D8 (è un percorso indipendente, mai un CV/cover letter).
- **Estensioni del classificatore Fase 5** (`apply-analysis/classify.mjs`/`form-inspector.mjs`) —
  rilevamento multi-step (questa linea) + rilevamento apply-via-email (quella linea), combinati
  senza conflitto reale (erano `else if` allo stesso livello sullo stesso ramo vuoto di campi).

**Cosa NON è stato recuperato, e perché:**
- **Tutta la generazione di documenti da zero** (`run-tailor.mjs`, `run-cover-letter.mjs`,
  `TailoredCvModal.tsx`, `CoverLetterAngleForm.tsx`/`CoverLetterModal.tsx`) — è esattamente ciò che
  D8 ha sostituito, per la stessa ragione originale (mai inventare un documento da zero).
- **`modules/apply-execute`'s submit reale** — vedi la nota subito sopra D14. Contraddice D9.
- **`modules/documents`'s ingestione PDF path (b)** (import → CV canonico markdown) — vedi la nota
  subito prima di D11. Incompatibile con la pipeline di tailoring D8 (solo `.tex`).
- **Migration native della linea scartata** (`0003_wealthy_colossus.sql` e seguenti, tabella
  `apply_executions`) — rigenerata da zero con `drizzle-kit generate` sullo schema finale invece di
  fondere gli snapshot a mano: il delta reale si è rivelato essere solo `llm_credentials` +
  `chat_messages` + l'enum `llm_provider` + il valore `'email'` su `apply_mode` (migration
  `0005_big_mentor.sql`).

**Rinumerazione:** le decisioni D6/D7/D9/D10 originali di quella linea sono diventate D11/D11.1-4/
D12/D13 qui, per non dover rinumerare (e correggere gli auto-riferimenti nel codice di) D6-D10 già
in vigore su questa linea — vedi la nota sotto l'intestazione D11. Riferimenti a "D7.2"/"D7.3"/
"D7.4" altrove nel repo (`CLAUDE.md`, `ROADMAP-APP.md`) vanno letti come "D11.2"/"D11.3"/"D11.4"
dopo questo merge; corretti dove trovati nella stessa sessione di questo recupero.

**Non riverificato dopo il recupero:** nessuna delle tre funzionalità integrate (BYOK, chat,
apply-via-email) è stata testata dal vivo in questa forma fusa — solo `tsc -b`/`oxlint`/`node --check`
puliti su tutti i file toccati, e una migration generata pulita contro lo schema finale. La
verifica end-to-end reale di ciascuna (documentata sopra nelle rispettive sezioni originali) risale
a PRIMA del merge, contro l'architettura da-zero ora rimossa — da rifare in una sessione futura con
credenziali reali.

## D15 — Fase 6, terza forma di upload: zip di progetto + PDF-as-is per la cover letter

**Contesto:** D8 aveva chiuso Fase 6 con due gap espliciti lasciati aperti: il CV/cover letter
caricati come `.tex` "nudo" non possono portare asset fratelli (`\includegraphics`, una classe
`.cls` custom, font), e la cover letter non aveva un equivalente del percorso PDF-as-is del CV
(roadmap Fase 6.3 path (a)). Un piano scritto esplicitamente per questo
(`docs/superpowers/plans/2026-08-04-document-upload-zip-pdf.md`, eseguito via
`superpowers:subagent-driven-development`, 8 task) ha chiuso entrambi in una sessione, seguito da
una revisione finale che ha trovato 2 problemi di sicurezza/robustezza sistemati subito e 2 gap di
verifica/documentazione lasciati aperti — chiusi in una sessione successiva (questa nota).

**Decisione:** uno zip è trattato come una **terza forma di popolare le stesse due strutture di
storage già esistenti e già verificate** (D8/D7) — non una terza feature parallela. Per il CV:
stesso `documents.content` a colonna singola più (novità) una directory di asset fratelli
(`documents.fileUrl`), lo stesso schema già usato dalla cover letter. Per la cover letter: stessa
directory-bundle di sempre. Un helper condiviso (`lib/zip-extract.mjs`'s `extractZipEntries`)
produce la stessa forma `{name, buffer}[]` che i gestori multipart esistenti già costruiscono da
campi separati — nessuna libreria di zip esisteva già nel repo, aggiunta `adm-zip` (lettura
sincrona in memoria, sufficiente per un progetto LaTeX di poche decine di file). Nessuna nuova
tabella; nessuna modifica a `cvFormatEnum` (già condiviso tra `cv`/`cover_letter` da D8).

**Compilazione con asset fratelli:** quando il canonico CV viene da uno zip
(`canonical.fileUrl` valorizzato), `tailorCvForApplication` copia gli asset fratelli in una nuova
directory per-application accanto al `cv.tex` patchato e compila lì sul posto
(`compileCvBundleAndStore`) — nessun round-trip per una directory temporanea, a differenza del
percorso plain-`.tex` (`compileTexAndStore`, invariato, ancora basato su `mkdtemp`): gli asset già
vivono accanto al file e `generate-latex.mjs` esegue il motore con `cwd` = la directory del `.tex`,
quindi i riferimenti relativi si risolvono da soli.

**UI (`swipe-web/`):** per **richiesta esplicita dell'utente**, la superficie di upload plain-`.tex`
è stata **rimossa da Impostazioni** nella stessa sessione — solo "zip" o "PDF" restano offerti come
sorgenti del documento canonico. Le route backend per l'upload plain restano intatte (uso
API/script), solo l'interfaccia è cambiata. Vedi `swipe-web/README.md` per il dettaglio completo,
incluso un bug reale trovato e corretto (asimmetria nello state-clearing tra i 6 controlli di
upload) e il fix del passthrough `tailored`/`reason` per la cover letter.

**Guardrail di sicurezza trovati mancanti dalla revisione finale, corretti nella stessa sessione
originale (non rimandati):**
1. `extractZipEntries` non aveva un tetto sulla dimensione totale non-compressa/numero di voci — uno
   zip ben sotto il limite multipart di 5MB può dichiarare una dimensione non-compressa
   sproporzionata (verificato con 60KB → 60MB dichiarati), un vettore reale di OOM sul processo
   Fastify condiviso da un singolo utente autenticato. Corretto con un tetto di 50MB/200 voci
   controllato **prima** di chiamare mai `entry.getData()` (`ZipTooLargeError`, `422`).
2. Il `413` reale di `@fastify/multipart` (file oltre 5MB) veniva inghiottito dal fallback generico
   `500` del modulo tailor — ora passato attraverso con status/messaggio reali.

**Trovato durante la verifica finale di questa nota (2026-08-05), non nel codice del piano ma nel
dispatcher multi-LLM D13:** un bug reale in `modules/llm/resolve.mjs` — `DEFAULT_MODELS.anthropic_hosted`
leggeva `config.llm.economyModel`/`premiumModel`, due campi che **cambiavano ancora in base al
vecchio env var `LLM_PROVIDER`** (residuo pre-D13, mai rimosso quando D13 ha introdotto la scelta
provider per-utente). Con `LLM_PROVIDER=gemini` impostato (l'opzione D10 per test locali gratuiti),
ogni utente `anthropic_hosted` — il default per chiunque non abbia fatto BYOK — riceveva
silenziosamente un nome-modello Gemini per una chiamata realmente diretta ad Anthropic, che in
produzione avrebbe dato un `400` invece di un tailoring riuscito. Scoperto verificando dal vivo la
compilazione con asset fratelli (Task 3 del piano, mai portata a un successo reale nella sessione
originale — si era fermata due volte su un fixture di test troppo minimale): il primo giro ha
prodotto `model: "gemini-flash-latest"` nonostante l'utente di sviluppo sia `anthropic_hosted`.
Corretto rimuovendo interamente `LLM_PROVIDER`/`config.llm.provider`/il toggle da `config.mjs`
(nessun altro consumer nel repo, confermato via grep), sostituito con campi fissi mai scambiati
(`anthropicEconomyModel`/`anthropicPremiumModel`). `GEMINI_API_KEY`/`GEMINI_MODEL_ECONOMY`/`PREMIUM`
a livello di `.env` erano già morti allo stesso modo (Gemini è solo BYOK per-utente da D13, mai un
env var server-wide) e rimossi insieme al resto. Vedi `server/README.md`'s `modules/tailor` per il
dettaglio di verifica completo (prima/dopo il fix, stesso scenario).

**Verificato dal vivo in questa sessione — la compilazione con asset fratelli, mai riuscita
davvero nella sessione originale del piano:** un vero zip costruito dal fixture
`examples/latex-tex/resume-subheading.tex` (già usato dai test `latex-tex` della CLI, quindi
genuinamente compilabile — non un fixture minimale scritto ad hoc) più un asset fratello fittizio,
caricato, tailorizzato (SDK Anthropic monkey-patchato, stessa tecnica del retry-loop budget)
contro un'application reale con JD reale → `compile.compiled: true`, un vero PDF a 1 pagina
(confermato via `pdfinfo`), asset fratello confermato presente nella directory per-application
risultante insieme al `cv.tex` patchato. **Trovato nello stesso giro, non corretto (basso impatto,
rimandato):** il conteggio pagine (`report.pdf.pageCount`) risulta sempre `0` quando il motore è
`tectonic` — il parsing del log cerca una riga solo `pdflatex` emette, e il fallback a scansione
byte del PDF non vede i marcatori `/Type /Page` perché l'output di `tectonic` li comprime in
object stream (`ObjStm`, confermato con `strings`). Non affligge il length-gate della cover letter
(meccanismo indipendente, `check-letter-length.mjs`) e `pageCount` non è mai mostrato nel
frontend — solo un campo informativo API oggi silenziosamente sbagliato. Dettaglio completo in
`server/README.md`.

## D16 — Apollo.io per la ricerca contatti (`contacto`), non automazione LinkedIn

**Contesto:** dopo D15, una nuova feature — trovare un contatto reale (recruiter/hiring manager) a
cui rivolgersi per un'application tracciata — è stata brainstormata
(`docs/superpowers/specs/2026-08-05-apollo-contacto-integration-design.md`) e pianificata in due
piani indipendenti eseguiti via `superpowers:subagent-driven-development`: uno per la CLI
(`docs/superpowers/plans/2026-08-05-apollo-cli-contacto.md`, completo e pushato nella stessa
sessione — `apollo-lookup.mjs` integrato nel mode `contacto` esistente) e uno per il server
(`docs/superpowers/plans/2026-08-05-apollo-server-contacts.md`, 11 task), oggetto di questa voce.

**Decisione: Apollo.io, non automazione LinkedIn/Indeed.** D11.1 aveva già escluso qualsiasi login/
scraping su un account LinkedIn/Indeed personale dell'utente (rischio di ban account, gestito lato
server). Apollo.io è una via strutturalmente diversa — un'API di terze parti con la propria chiave
BYOK (stesso pattern di storage cifrato at-rest di `modules/llm`, D13), mai le credenziali personali
dell'utente su un sito di terzi. Questa distinzione è esplicita: **D16 non riapre D11.1**, ne resta
un'implementazione conforme.

**Cosa è stato costruito:** schema (`apollo_credentials` — chiave per-utente cifrata AES-256-GCM,
PK su `userId`; `contact_lookups` — un contatto salvato per application, upsert su `applicationId`);
`modules/contacts/apollo-client.mjs` (People Search poi Email Enrichment, al massimo 2 chiamate
Apollo per lookup, mai un'eccezione per "nessun risultato" — sempre `{contact: null, reason}`, solo
lo stato Apollo `'verified'` trattato come email realmente utilizzabile, stessa regola già scritta
lato CLI in `apollo-lookup.mjs`); `modules/contacts/repo.mjs` (BYOK get/upsert/delete); routes
`/me/apollo-credential` (GET/PUT/DELETE) e `/contacts/:applicationId` (GET/POST,
`find-contact.mjs`); `GET /applications` estesa con un LEFT JOIN su `contact_lookups`
(`contactProjection` in `modules/applications/repo.mjs`).

**Un bug plan-mandated trovato in review e corretto prima del primo commit (Task 5):** la bozza
LinkedIn/email generata da `contact-draft-prompt.mjs` deve restare ancorata al **CV canonico**
dell'utente per il guardrail anti-fabbricazione — non al report di valutazione. La formulazione
originale del piano passava `evaluation.reportMarkdown` a `classifySkillGaps`, il che neutralizza
il guardrail: la sezione "Gaps:" del report stesso nomina lo skill mancante, quindi
`skillMentionedInText` lo classificava come "esistente/supportato" — esattamente al contrario per
gli skill a rischio più alto. Corretto riusando lo stesso pattern già in
`run-cover-letter-tailor.mjs` (`getCanonicalDocument` + guardia `CanonicalDocumentNotFoundError` +
guardia contenuto-nullo per un CV canonico `pdf_uploaded`). Il report di valutazione resta l'UNICA
fonte di contenuto per la bozza stessa — solo il guardrail è stato spostato sul CV.

**Un bug reale, non ipotetico, trovato e corretto in Task 7 — la stessa sentinella Drizzle già
documentata altrove in questo file per gli array jsonb, ma qui su una projection annidata:**
`getApplicationWithJob`/`listApplicationsWithJobs` usano `.select({contact: {...}})` per un LEFT
JOIN opzionale. Drizzle ORM usa la **prima chiave** di quell'oggetto di projection come sentinella
interna per "questo LEFT JOIN ha trovato una riga" — indipendentemente da qualsiasi controllo di
collasso scritto a valle nell'applicazione. La prima stesura di `contactProjection` metteva `name`
per prima (colonna nullable), quindi un contatto Apollo reale trovato ma senza nome
(`parseEnrichedContact`'s `name: person.name ?? null`) faceva collassare l'**intero** oggetto
`contact` a `null` — anche con `emailVerified`/`email` realmente popolati — prima che qualsiasi
controllo applicativo potesse intervenire. **Diagnosi e fix, in due round:** il primo round (review
di Task 7) aveva corretto il controllo di collasso applicativo (`row.contact.name === null` →
`row.contact.emailVerified === null`, l'unico campo NOT NULL della projection) — necessario ma non
sufficiente, perché Drizzle collassa l'oggetto PRIMA che quel controllo giri. Un implementer del
primo round di fix ha riportato successo attribuendo il problema residuo a un vago "limite di
Drizzle... fuori scope" — **non verificato, si è rivelato falso**: il controller ha isolato la causa
esatta con uno script diretto contro Postgres (bypassando l'HTTP), confermato riordinando
`contactProjection` per mettere `emailVerified` come prima chiave. Fix applicato in un secondo round
(`contactProjection`'s ordine campi, entrambe le funzioni), riverificato con query dirette (un
match con `name = NULL` ora popolato correttamente; un'application senza contatto ancora `null`
correttamente). **Promemoria da questo episodio:** un implementer che attribuisce un fallimento
osservato a un "limite noto della libreria" senza citare una fonte verificabile va trattato come
un'ipotesi da controllare, non un fatto — esattamente la stessa lezione già scritta altrove in
questo file per report "ad alta confidenza" su comandi che in realtà erano falliti.

**Frontend (`swipe-web/`):** `ApolloCredentialForm` in Impostazioni (BYOK, stessa forma UI del
resto delle credenziali LLM); bottone "Trova contatto"/"Aggiorna contatto" + `ContactModal.tsx` nel
Tracker. Due bug auto-scoperti e corretti nello stesso giro (Task 10): il modale non si apriva al
primo click riuscito (`runFindContact` leggeva un `entries` non ancora ricaricato invece del
risultato appena arrivato — corretto con uno state dedicato `foundContact` derivato direttamente
dalla risposta), e mancava un `catch` sul lookup (unico handler della pagina senza gestione errori,
rispetto a `runTailor`/`runPrepareApplication`/`generateApplyEmail`).

**Verificato dal vivo in questa sessione (Task 11), fino allo stesso confine reale di ogni altro
modulo di questo progetto — non solo per costruzione:** con Postgres/Redis reali e i server di
sviluppo confermati sani (`ss -tlnp`/`lsof -i:3000`/`lsof -i:5173`, un processo ciascuno; un secondo
processo backend stantio da una `npm run dev` precedente — mai arrivato a occupare la porta, quindi
mai servito risposte stantie, ma comunque terminato per pulizia) — login reale come
`dev@career-ops.local`, salvataggio di una chiave Apollo deliberatamente invalida via la vera UI di
Impostazioni (`PUT /me/apollo-credential` → `200`, riga reale confermata con una query Postgres
diretta), click reale su "Trova contatto" sull'application Hume AI (`9030d3b5-...`, con
un'evaluation reale) in un vero browser Chromium via Playwright. **Osservato, non presunto:**
`POST /contacts/:applicationId` → `200`, `{"found": false, "reason": "search_error_401"}` — la
prova che la richiesta ha raggiunto davvero l'API reale di Apollo e ha ricevuto un rifiuto reale
(401 di Apollo per chiave non valida, non un errore di rete), stesso standard di verifica già usato
per Anthropic (`401`), Resend (`validation_error`) e Google OAuth in questo progetto. Questo
conferma anche che l'ambiente ha accesso outbound reale a internet. La UI ha mostrato esattamente
questo risultato ("Nessun contatto trovato (search_error_401)", bottone rimasto "Trova contatto");
`GET /applications` ha confermato `contact: null` per quella application, coerente con la regola
documentata "un lookup fallito non viene mai persistito" — confermato anche con una query diretta
su `contact_lookups` (0 righe). La chiave di test e la riga di credenziale sono state rimosse a fine
verifica, lasciando l'utente di sviluppo pulito.

**Non verificato in questo ambiente (nessuna chiave Apollo reale disponibile, stessa limitazione di
ogni altro confine esterno di questo progetto):** un percorso `found: true` genuino — un contatto
reale restituito, con nome/email/LinkedIn popolati e (per un'email verificata) le bozze generate da
`contact-draft-prompt.mjs`. Solo il percorso di rifiuto (`401`/chiave invalida) e la meccanica di
codice a valle sono stati esercitati dal vivo; la generazione delle bozze stessa è verificata solo
fino al confine reale del modello LLM configurato (stesso limite di `modules/tailor`), mai con un
output realmente generato.

**Corretto in questa sessione, non rimandato (banale, un solo commento):** il riferimento
`server/DECISIONS.md D15` nel commento di `contactProjection`
(`modules/applications/repo.mjs`) puntava alla decisione sbagliata (D15 riguarda upload zip/PDF,
non questa sentinella Drizzle) — corretto a D16, questa voce.

**Revisione finale sull'intero branch (dopo Task 11), due bug Important trovati e corretti prima
del merge — non plan-mandated, bug di integrazione reali visibili solo guardando l'intera feature
insieme, non nella review scoped di un singolo task:**
1. `find-contact.mjs`: la chiamata `await callModel({...})` per generare le bozze non era protetta
   — un fallimento (chiave BYOK LLM invalida, quota esaurita, errore di rete) usciva
   dall'eccezione fino alla route, che rispondeva un `500` generico **perdendo un contatto Apollo
   già trovato e già pagato in crediti**, senza persisterlo né restituirlo. Poche righe più sotto
   esisteva già un commento che spiegava esattamente questo rischio per un fallimento diverso (il
   parsing JSON della risposta) senza applicare la stessa protezione alla chiamata stessa, che è il
   fallimento più probabile dei due. Corretto avvolgendo la sola `callModel` in un try/catch che
   degrada a `drafts: null` mantenendo il salvataggio del contatto — stesso stile della guardia
   JSON.parse preesistente, verificata con un test reale (`node --test` con
   `--experimental-test-module-mocks`, `lookupContact` e `callModel` mockati, Postgres reale) che
   conferma il contatto viene persistito con `drafts: null` invece di far esplodere la richiesta.
2. `ContactModal.tsx` non mostrava mai `contact.email` o `contact.linkedinUrl` a meno che non
   esistesse anche una bozza generata — quindi sui due percorsi che il piano stesso prevede come
   esiti normali (`emailVerified: false`; email verificata ma nessun report di valutazione ancora
   collegato, quindi bozze intenzionalmente `null`) l'utente vedeva un contatto trovato senza
   *nulla* di azionabile. Corretto rendendo email (con bottone copia, stesso pattern delle altre
   righe) e LinkedIn (link cliccabile) sempre visibili, indipendentemente dalle bozze — verificato
   dal vivo con un vero browser Playwright contro i server di sviluppo reali, con una risposta
   `POST /contacts/:id` simulata (email verificata + `linkedinUrl` popolato, bozze `null`).

Entrambi fix in un unico commit dopo un'unica review finale (`opus`, il modello più capace
disponibile, per una revisione di architettura/sicurezza sull'intero branch — non i modelli più
economici usati per le singole task), poi una singola re-review scoped che ha confermato entrambi
risolti senza nuove regressioni Critical/Important.

**Gap noti, deferred, non bloccanti — non corretti (elenco completo dopo la revisione finale, che
ne ha trovati diversi in più oltre ai 2 già notati da Task 11):**
1. In `ApolloCredentialForm`, un fallimento del fetch iniziale (`GET /me/apollo-credential`, es. un
   vero `401`/`500`) è indistinguibile da "nessuna chiave ancora salvata" — entrambi renderizzano lo
   stato vuoto. Stesso pattern già noto per il form credenziali LLM.
2. Nel Tracker, `foundContact` è un unico stato condiviso, non keyed per application — click rapidi
   su "Trova contatto" di due application diverse potrebbero mostrare il risultato di quella che
   risponde per ultima (i dati restano comunque corretti/non mescolati, solo un ordine di comparsa
   nella UI).
3. Il catch aggiunto al fix Important #1 sopra non logga l'errore: un fallimento persistente della
   chiave BYOK LLM, una quota esaurita o un provider down non lasciano più nessun segnale
   server-side — la risposta (`200, drafts: null`) è indistinguibile da quella legittima "nessun
   report di valutazione ancora" (vedi gap 5 sotto).
4. Sempre sul percorso di fallimento del fix #1: il blocco guardrail (`getCanonicalDocument` +
   `classifySkillGaps`) gira comunque anche quando `callModel` è già fallito, un round-trip DB
   sprecato — innocuo ma non necessario.
5. `upsertApolloCredential`/`getDecryptedApolloKey` (`modules/settings/routes.mjs`) non catturano
   `EncryptionKeyMissingError` come fa invece la route gemella `PUT /llm-credentials/:provider` —
   un `CREDENTIALS_ENCRYPTION_KEY` mancante produce un `500` generico invece del messaggio
   azionabile dell'errore stesso.
6. `find-contact.mjs` non passa mai un `domain` a `lookupContact` — solo `organization_name` in
   free-text — quindi il ramo `q_organization_domains` di `buildSearchBody` (`apollo-client.mjs`) è
   morto lato server. Con un solo candidato primario selezionato (`pickPrimaryCandidate` prende
   `people[0]`, nessuna seconda possibilità), un nome azienda comune rischia di far combaciare la
   persona sbagliata.
7. `contact-draft-prompt.mjs` interpola `${contact.name} — ${contact.title}` senza fallback, mentre
   entrambi i campi sono nullable (`apollo-client.mjs`) — un contatto reale senza nome (esattamente
   il caso per cui Task 7 è stato corretto) manda al modello la stringa letterale `null — Recruiter
   at Acme` invece di un fallback leggibile come quello già usato nel modale.
8. `apollo-client.mjs`: il placeholder `email_not_unlocked@...` di Apollo forza correttamente
   `emailVerified: false`, ma il placeholder resta salvato verbatim in `email` — innocuo finché
   nulla rendeva `contact.email` fuori dal blocco bozze, ma dal fix Important #2 sopra quel campo
   è sempre visibile: da impostare a `null` quando il placeholder viene rilevato.
9. Nessun segnale distingue una bozza rifiutata dal guardrail anti-fabbricazione (`guard.ok ===
   false`, violazioni scartate) da una risposta del modello malformata — entrambe producono
   `drafts: null` senza indicazione del motivo, e `guard.violations` viene scartato invece che
   loggato.
10. `find-contact.mjs`: la variabile `application` destrutturata non è mai usata (warning oxlint) —
    un carattere da correggere, lasciato deliberatamente per non allargare lo scope dei fix.
11. `server/README.md` documenta le route `/me/apollo-credential` come parte di
    `modules/contacts/routes.mjs` — in realtà vivono in `modules/settings/routes.mjs` (corretto per
    architettura, rispecchia `/me/llm-credentials`, ma la prosa del README non lo rifletteva).
12. `modules/applications/repo.mjs`: la condizione del LEFT JOIN su `contact_lookups` non include
    `userId` (`eq(contactLookups.applicationId, applications.id)` da solo) — sicuro oggi perché
    `applications` è single-owner e `contact_lookups.application_id` è unique, ma non è
    strutturalmente imposto come richiede la regola D1 per una tabella per-utente come
    `contact_lookups`.
13. Il limite di 300 caratteri per il messaggio LinkedIn (`contact-draft-prompt.mjs`) è solo
    un'istruzione nel prompt, senza verifica post-generazione nel codice — a differenza del budget
    ±5 caratteri del tailoring CV, che è imposto in codice.
14. `GET /contacts/:applicationId` non viene mai chiamato da `swipe-web/` (il Tracker legge il
    contatto dal LEFT JOIN di `GET /applications`) — superficie plan-mandated ma mai esercitata,
    nemmeno nella verifica di Task 11.
15. `getCanonicalDocument` in `find-contact.mjs` rilancia qualunque errore diverso da
    `CanonicalDocumentNotFoundError` — un problema DB su quella chiamata sfuggirebbe ancora
    all'invariante "mai perdere un contatto Apollo già pagato" che il fix Important #1 ha appena
    chiuso per la chiamata LLM. Stessa classe di rischio, molto meno probabile, non corretta in
    questa sessione.

## D17 — Swipe binario (sì/no) e tailoring automatico su "mi interessa" (supersede D9)

**Decisione (2026-08-07, richiesta esplicita dell'utente):** lo swipe deck di `swipe-web/` passa da
quattro direzioni (destra "mi interessa", sinistra "scarta", su "super interesse", "salva per dopo")
a due sole: **sì** (destra) e **no** (sinistra). Un "mi interessa" ora avvia automaticamente sia il
tailoring del CV che quello della cover letter (D8, patch in-place LaTeX) — **questo sovrascrive
esplicitamente D9**, che aveva scelto "sempre un'azione deliberata dentro la chat" proprio per evitare
due chiamate LLM premium non gated ad ogni swipe destra.

**Cosa cambia:**
- **Frontend** — `SwipeCard.tsx`: drag ristretto all'asse orizzontale (`drag="x"`), via soglia/badge/
  motion-value verticale "Super". `SwipePage.tsx`: due bottoni soli (✖/❤). `SwipeDirection` ristretto
  a `'left' | 'right'` ovunque, incluso il grafico "Esiti dello swipe" in `AnalyticsPage.tsx`.
- **Backend** — nuovo `modules/tailor/auto-trigger.mjs`'s `triggerAutoTailoring(userId,
  applicationId)`, fire-and-forget (stesso contratto di `apply-analysis/trigger.mjs` e
  `chat/seed.mjs`), agganciato in `swipes/repo.mjs`'s `createSwipe` subito dopo `triggerChatSeed`,
  solo su `direction === 'right'` (l'`|| direction === 'up'` di prima è stato tolto, ormai
  irraggiungibile). Lancia `tailorCvForApplication`/`tailorCoverLetterForApplication` **in
  parallelo e indipendentemente** (un documento canonico mancante non blocca l'altro); ogni successo
  aggiunge un messaggio di conferma nella chat (stesso testo/pattern di
  `regenerateCvViaChat`/`regenerateCoverLetterViaChat`), ogni fallimento viene solo loggato — mai un
  errore che rompe lo swipe (`POST /swipes` risponde comunque in ~100ms, prima ancora che il
  tailoring finisca).
- **`swipes/routes.mjs`**: la validazione zod accetta solo `z.enum(['left', 'right'])` — un client che
  mandasse ancora `up`/`save` riceve `400`.
- **I bottoni manuali "Tailor CV"/"Tailor Cover letter" del Tracker restano invariati** — utili per un
  secondo giro dopo un aggiornamento del profilo, o come fallback se l'auto-trigger è scattato prima
  che i documenti canonici fossero caricati.

**Cosa NON è stato toccato, deliberatamente:**
- **L'enum Postgres `swipe_direction`** resta `['left', 'right', 'up', 'save']` a livello di tipo DB —
  restringerlo richiederebbe ricreare il tipo (nessun `ALTER TYPE ... DROP VALUE` diretto) per zero
  beneficio pratico, dato che la validazione app-level già impedisce a un nuovo swipe di scrivere
  `up`/`save`.
- **Nessun tetto di spesa dedicato** per il nuovo trigger — ogni "mi interessa" con documenti
  canonici già caricati costa ora sempre 2 chiamate premium, non capate (`pipeline/budget.mjs` copre
  solo `evaluate`). Segnalato esplicitamente all'utente durante il brainstorming, non aggiunto perché
  non richiesto.
- **Nessun link "salva"/"super" esisteva già nel digest email** (`mail/digest-template.mjs` ha sempre
  avuto solo "❤️ Mi interessa") — nessuna modifica necessaria lì.

**Dati di test:** su richiesta esplicita dell'utente, tutti i dati di test dell'utente dev
precedenti a questa decisione sono stati svuotati (`npm run reset-dev-data`, nuovo script
`scripts/reset-dev-data.mjs`) — `evaluations`/`swipes`/`applications`/`chat_messages`/`documents`/
`contact_lookups` per l'utente dev, più la tabella globale `apply_analyses` (si rigenera da sola al
prossimo swipe destra). Non toccati: `users`, `search_profiles`, `llm_credentials`/
`apollo_credentials`, `applicant_profiles`, `jobs`.

**Verificato end-to-end in questo ambiente contro Postgres reale:** `node --check` su tutti i file
server toccati, `tsc -b`/`oxlint` puliti su `swipe-web/`; un vero swipe destra via browser
Playwright reale ha mostrato solo 2 bottoni (`["Scarta", "Mi interessa"]`), zero elementi
`.badge-super` nel DOM, drag orizzontale funzionante, e `POST /swipes` rispondere `201` in ~100ms
senza attendere il tailoring. Il trigger stesso verificato in due scenari reali: (1) un job senza
JD sufficiente → `InsufficientJdError` catturato e loggato correttamente per entrambi i documenti,
senza rompere lo swipe; (2) un job con JD sintetica abbastanza lunga → entrambe le chiamate hanno
raggiunto il vero confine Anthropic (`401 invalid x-api-key`), lo stesso standard "confine reale
raggiunto" di ogni altro modulo LLM di questo progetto.

**Un bug operativo reale, non di codice, catturato durante questa stessa verifica — la stessa classe
già documentata più volte in questo file:** il processo `node --watch src/app.mjs` avviato da
`scripts/dev-up.mjs` **non ha ricaricato** dopo le modifiche a `swipes/repo.mjs` (nuovo import) — il
PID che teneva la porta 3000 aveva lo stesso orario di avvio del processo originale, ~15 minuti
*prima* delle modifiche. Il primo giro di verifica è quindi girato contro codice vecchio (nessun log
`[tailor] auto-trigger`, nessuna riga generata). Catturato solo confrontando `ps -p <pid> -o lstart=`
con l'orario di modifica dei file (non un riavvio "a fiducia"), poi risolto uccidendo il processo e
riavviando pulito con `scripts/dev-up.mjs`. Motivo esatto non diagnosticato (Node's `--watch`
dovrebbe rilevare la modifica a un file già nel grafo delle dipendenze) — resta un gap operativo da
tenere a mente, non solo un rischio teorico.

## D18 — Fetch del JD completo, a livelli, per chiudere il gap "metadata-only" dello scan

**Decisione (2026-08-07):** dopo il fix D17-adiacente a `MAX_CANDIDATES_PER_RUN`/concorrenza
liveness, un test reale con `/pipeline/run` mostrava ancora `evaluated: 0` — non per un bug, ma
perché **solo 2.648 delle 86.384 offerte scansionate (3%)** avevano un `description_raw` salvato:
la maggior parte dei provider ATS restituisce solo metadata in fase di scan (titolo/azienda/URL),
mai il corpo dell'annuncio. Verificato dal vivo, non per ipotesi, quali provider potessero fornire
il testo completo e a che costo:

| Provider | Quota di `jobs` | Testo completo come |
|---|---|---|
| Workday | 68.116 (79%) | non nella risposta di lista; un endpoint JSON per-offerta separato (`GET {origin}/wday/cxs/{tenant}/{site}{externalPath}` → `jobPostingInfo.jobDescription`) — confermato dal vivo su un'offerta Akumin reale (7.417 caratteri). |
| Greenhouse | 6.530 (8%) | l'endpoint di lista supporta `?content=true` nella **stessa richiesta** — confermato dal vivo su un'offerta Anthropic reale (9.098 caratteri di HTML entity-encoded). |
| Ashby | 4.113 (5%) | l'endpoint di lista lo **restituisce già** (`descriptionPlain`, 5.905 caratteri confermati dal vivo su un'offerta Sierra reale) — il provider semplicemente non lo leggeva. |
| Lever | 4.078 (5%) | già funzionante (`providers/lever.mjs` legge già `descriptionPlain`). |
| Altro | 3.547 (4%) | nessun percorso API gratuito o per-offerta noto — serve un fallback generico. |

**Tre livelli implementati** (dettaglio completo in
`docs/superpowers/specs/2026-08-07-full-jd-fetch-design.md`):

1. **Livello 1 — gratis, al momento dello scan** (`providers/greenhouse.mjs`,
   `providers/ashby.mjs`): nessuna richiesta in più, il campo `description` già esistente sui
   job restituiti da un provider fluisce già in `jobs.description_raw` via `run-scan.mjs`/
   `jobs-repo.mjs` (lo stesso meccanismo che fa già funzionare Lever). Nuovo `htmlToPlainText()`
   condiviso in `providers/_html-entities.mjs`, che già centralizza `decodeEntities()` proprio per
   evitare il drift di logica duplicata — un'undicesima copia in meno rispetto alla decina di
   provider che oggi duplicano il proprio regex di strip-tag.
2. **Livello 2a — Workday, fetch JSON per singola offerta** (`providers/workday.mjs`'s nuova
   `fetchWorkdayJobDescription(url)`): non chiamata dal proprio `fetch()` di scan (che resta
   "zero richieste extra per offerta", lo stesso principio già documentato in `providers/_types.js`
   per il campo `description`) — chiamata solo dalla pipeline, per i pochi candidati che la
   sopravvivono.
3. **Livello 2b — fallback generico via browser headless** (nuovo
   `modules/pipeline/fetch-jd-fallback.mjs`): riusa il singleton Chromium condiviso
   (`lib/headless-browser.mjs`, terzo consumer dopo liveness e apply-analysis), legge
   `document.body.innerText`. Il passo deliberatamente più lento — tetto dedicato
   `MAX_BROWSER_JD_FETCHES_PER_RUN` (default 30), separato e più basso di
   `MAX_CANDIDATES_PER_RUN`, per non riaprire il rischio di timeout del proxy appena chiuso.

**Orchestrazione** (`modules/pipeline/fetch-jd.mjs`'s `ensureJobDescription`): prova Workday se
riconoscibile dall'URL, poi il fallback browser; se trovato, **lo salva in `jobs`** — tabella
condivisa (D1), quindi ogni offerta arricchita una volta beneficia ogni utente per sempre. Agganciato
nello stesso passaggio concorrente della liveness (stesso `mapWithConcurrency`), solo per candidati
non scartati per scadenza.

**Un bug reale trovato e corretto mentre si collegava questo pezzo, non plan-mandated:**
`jobs-repo.mjs`'s `upsertJob` sovrascriveva incondizionatamente `description_raw` ad ogni
re-scan, incluso con `null` quando il provider di quel job non fornisce testo (Workday, sempre,
dato che il Livello 2 vive solo nella pipeline). Senza fix, una descrizione recuperata dal
Livello 2 per un'offerta Workday sarebbe stata cancellata silenziosamente al prossimo scan dello
stesso tenant. Corretto con un `COALESCE`-style: il nuovo valore vince solo se non vuoto, altrimenti
resta quello già in colonna.

**Verificato end-to-end in questo ambiente, con dati reali non seminati a mano:**
- Un vero scan (`POST /scan`, 100 aziende) ha aggiornato **1.425/1.425 (100%)** job Greenhouse e
  **1.899/1.899 (100%)** job Ashby toccati con un `description_raw` reale — confermato con una query
  diretta su Postgres, non solo tramite la risposta dell'API.
- `fetchWorkdayJobDescription` chiamato direttamente contro un'offerta Workday reale (Akumin) ha
  restituito 4.614 caratteri di testo pulito.
- `fetchJdViaBrowser` chiamato contro una pagina reale non riconosciuta (Bozzuto, dietro un dominio
  proprio) ha restituito 14.983 caratteri.
- **La stessa identica richiesta `/pipeline/run` con lo stesso profilo "engineer" reale, attraverso
  l'URL Codespace forwarded** (la stessa riproduzione del bug originale di oggi): `prescoreExcluded`
  è sceso da **128/150 a 11/150** — 127 candidati che prima non avevano mai un testo ora lo hanno
  avuto e sono arrivati fino al vero confine Anthropic (`401 invalid x-api-key`, lo stesso limite di
  ogni altro modulo LLM di questo progetto), non più scartati prima ancora di essere considerati.
  Tempo totale: **56.7s**, ben dentro il tetto di ~100s del proxy identificato oggi stesso.

**Costo onesto non nascosto:** lo stesso scan da 100 aziende, con `content=true` su Greenhouse, è
passato da ~20-46s (baseline storico) a diversi minuti — payload di risposta molto più grandi per
le aziende Greenhouse con molte offerte aperte. Non riapre il problema di oggi: `POST /scan` è
invocato solo dal worker BullMQ schedulato (`modules/pipeline/queue.mjs`), mai direttamente
dall'interfaccia di `swipe-web/` (confermato: nessuna chiamata a `/scan` nel frontend), quindi non
è soggetto allo stesso timeout di un proxy in attesa di una risposta HTTP interattiva. Non
ottimizzato oltre in questa sessione — segnalato, non nascosto.

**Fuori scope, deliberatamente:** backfill delle 83.736 offerte già scansionate prima di questo
fix (si arricchiscono da sole, una alla volta, quando incontrate come candidate in una run futura);
un fetcher API dedicato per qualunque provider oltre a Workday/Greenhouse/Ashby/Lever (il fallback
browser generico li copre tutti uniformemente per ora).

**Continuazione stessa giornata — il vero test con una chiave LLM reale scopre due gap ulteriori,
non ancora coperti da D18.** Subito dopo aver spedito D18, l'utente ha fornito una vera chiave
Gemini (già presente ma inutilizzata in `.env`, D10-era) e l'ha attivata come provider BYOK del
proprio utente (`PUT /me/llm-credentials/gemini` + `PATCH /me {llmProvider: 'gemini'}`) — la prima
volta in questa sessione con un provider realmente funzionante attivo. Una `POST /evaluate/<jobId>`
diretta ha prodotto un report reale (Spotify, score 1.5, `gemini-flash-latest`, `costUsd: 0.000000`)
— la pipeline **funziona davvero**, end-to-end, per la prima volta in questo ambiente. Ma il primo
`POST /pipeline/run` reale col provider attivo si è bloccato di nuovo (>10 minuti senza risposta,
nessun `request completed` nel log), stesso sintomo di oggi ma per una causa diversa e più
profonda:

1. **Il tetto `spentSoFar >= dailyBudget` non scatta mai con un provider a costo zero.** Gemini free
   tier riporta `costUsd: "0.000000"` su ogni chiamata reale — nulla limitava quante chiamate LLM
   sequenziali una singola run potesse tentare. Fix: nuovo `MAX_EVALUATIONS_PER_RUN` (config.mjs),
   un tetto per conteggio indipendente dal costo in $, controllato in `run-user-pipeline.mjs` prima
   di ogni tentativo di evaluate.
2. **Nessuna chiamata LLM, in nessun provider di questo codebase, aveva mai un timeout.** Un
   diagnostico strumentato (`node .dev-logs/diagnose-pipeline.mjs`, eseguito fuori dall'HTTP per
   isolare la causa) ha mostrato che le chiamate normali impiegano ~20-30s ciascuna, ma sotto
   pressione reale di rate-limit una singola chiamata può bloccarsi molto più a lungo — confermato
   dal vivo con un vero `503 UNAVAILABLE` ("high demand") e, nella run successiva, una chiamata mai
   risolta entro l'attesa. Fix: nuovo `withTimeout()` in `modules/llm/call-model.mjs`, l'unico punto
   di dispatch per tutti e tre i provider — un `Promise.race` contro `LLM_CALL_TIMEOUT_MS` (default
   30s) attorno a ciascuna chiamata, così il chiamante riceve sempre una risposta definita anche se
   la richiesta reale continua in background (nessuno dei tre SDK espone un hook di abort pulito
   attraverso questo dispatcher generico).
3. **Un terzo bug, trovato verificando il fix #1 dal vivo, non ipotetico:** `MAX_EVALUATIONS_PER_RUN`
   controllava `summary.evaluated` (solo i successi) — con la quota gratuita di Gemini esaurita da
   tutti i test di oggi, ogni chiamata falliva velocemente con un vero `429`, `evaluated` non
   raggiungeva mai il tetto, e il loop continuava a tentare ogni candidato rimasto sopravvissuto al
   prescore (123 tentativi in una run reale). Corretto contando i **tentativi**
   (`evaluateAttempts`), non i successi — l'unico modo di limitare davvero il lavoro nel caso peggiore
   indipendentemente dal tasso di successo del provider.

`MAX_EVALUATIONS_PER_RUN` abbassato da 5 (primo tentativo) a **2** dopo aver visto dal vivo quanto
può volerci: con `LLM_CALL_TIMEOUT_MS=30000`, il caso peggiore è ~2×30s più il pre-pass di
liveness/JD-fetch (~20-25s osservato) — sotto il tetto di ~100s del proxy con margine.

**Verificato end-to-end in questo ambiente, l'ultima run reale attraverso l'URL Codespace
forwarded** (stessa identica riproduzione usata per tutti i fix di oggi): `evaluated: 0`,
`budgetStopped: true`, **3 errori** (2× `429` reale — quota Gemini esaurita, atteso dato il volume
di test di oggi — più 1× fallimento digest atteso, `RESEND_API_KEY` non reale), **25.9 secondi**
totali. Bloccato in modo prevedibile e veloce indipendentemente dall'esito del provider — non più
un'attesa indefinita. La chiave Gemini reale resta attiva per l'utente dev; una valutazione reale
tornerà a completare quando la quota giornaliera si resetta (o con un'altra chiave/provider), la
meccanica stessa è già provata funzionante (vedi la valutazione Spotify sopra).

**Stessa giornata, terza continuazione — Ollama locale (provato, timeout troppo corto su CPU) e
OpenRouter (provato, funzionante).** Su richiesta dell'utente, installato Ollama in locale
(`llama3.2:1b`, l'unico modello che entra nelle risorse disponibili — 2 core CPU, poca RAM libera)
come provider `openai_compatible` senza chiave. Un vero `POST /evaluate` è fallito al timeout di
30s: il prompt di valutazione reale (molto più lungo di un test banale) su CPU pura impiega più dei
~20-30s osservati per i provider hosted. Non approfondito oltre — l'utente ha fornito nel frattempo
una vera chiave **OpenRouter**, che risulta compatibile con l'API OpenAI standard e quindi con lo
stesso provider `openai_compatible` **senza alcuna modifica al codice**, solo cambiando `baseUrl` a
`https://openrouter.ai/api/v1`. **Nota architetturale:** Ollama e OpenRouter condividono lo stesso
slot di credenziale (`openai_compatible`, una riga per utente) — passare dall'uno all'altro
significa risalvare la credenziale, non tenerle entrambe attive in parallelo.

Un vero `POST /evaluate` via OpenRouter (`openai/gpt-4o-mini`) è riuscito: score 4.2, tier
`premium` (la soglia economy→premium è scattata, quindi 2 vere chiamate), `costUsd: null` (limite
noto D13 — il costo è tracciato solo per Anthropic). Il primo giro di `/pipeline/run` attraverso
l'URL Codespace si è però bloccato di nuovo per minuti — non lo stesso bug di prima: un processo
Ollama orfano dal test precedente (la promise abortita da `withTimeout` non interrompe la richiesta
reale sottostante, come già documentato nel suo stesso commento) teneva il 73% della CPU disponibile
(2 core totali), affamando tutto il resto. Fermato Ollama del tutto. Una **seconda run**, con le
risorse libere, si è comunque bloccata per diversi minuti — isolata con tre diagnostici mirati
(pre-pass sequenziale: 15 candidati in 12.6s; pre-pass concorrente reale, 150 candidati in 24.8s;
`runDailyPipelineForUser` chiamata direttamente, bypassando HTTP: 95.1s, nessun blocco) — nessuno dei
tre ha riprodotto il blocco, la causa più probabile è traffico reale concorrente (es. una sessione
browser dell'utente stesso che polla altri endpoint) mai isolato con certezza. Dato che anche il
percorso pulito (95.1s) restava vicino al tetto di ~100s del proxy, `MAX_EVALUATIONS_PER_RUN`
abbassato ulteriormente da 2 a **1** (ogni "valutazione" può essere fino a 2 chiamate reali —
economy poi premium — quindi anche 2 tentativi nel caso peggiore erano 4 chiamate). **Verificato
end-to-end nell'ultima run reale attraverso l'URL Codespace**, la stessa identica riproduzione
usata tutto il giorno: **74.0 secondi**, nessun blocco, un tentativo di valutazione fallito in modo
pulito (report del modello senza il blocco `SCORE_SUMMARY` atteso — varianza del modello, non un
guasto di infrastruttura) catturato correttamente dal try/catch per-candidato senza interrompere la
run.

## D19 — Tre bug reali nel tailoring LaTeX, trovati testando output reali dell'utente

**Contesto:** l'utente ha segnalato tre problemi concreti dopo aver usato "Tailor CV"/"Tailor Cover
letter" nell'app: la cover letter falliva sempre a compilare con un errore criptico
(`free(): invalid pointer`); il CV compilava ma con un pezzo di testo visibilmente rotto
(`extit{Master Thesis:}` invece di corsivo); e una seconda pagina quasi vuota nel PDF del CV. Le
tre cause sono state isolate con evidenza diretta (i file `.tex` reali dell'utente in
`server/storage/`, non ipotesi) prima di proporre un fix.

**Bug 1 — Tectonic crasha su `fontawesome5`, `pdflatex` no.** Riprodotto isolatamente: anche un
documento minimo ("Hello world") con `\usepackage{fontawesome5}` manda in crash Tectonic 0.16.9
con un vero `SIGABRT` (exit code 134, non 0 — un pipe `| tail` nel primo tentativo di riproduzione
aveva mascherato questo, lezione a parte). `pdflatex` (già installato in questo ambiente,
contraddicendo la nota storica "nessun motore installato" — verificato con `which pdflatex`)
compila lo stesso identico contenuto senza problemi. `generate-latex.mjs` sceglieva già tectonic o
pdflatex in base a quale fosse **installato**, ma non ritentava con l'altro motore se quello
scelto **crashava a runtime**. Corretto: ora prova ogni motore disponibile in ordine e passa al
successivo su un fallimento reale, non solo su un binario mancante. Verificato dal vivo
ricompilando il file esatto della cover letter che aveva fallito per l'utente — ora produce un PDF
reale (icone incluse), confermato visivamente pagina per pagina.

**Bug 2 — `\textit{Master Thesis:}` corrotto in modi diversi ad ogni tentativo.** La sezione tesi
del CV originale dell'utente contiene già `\textit{Master Thesis:}` (corsivo) **dentro** il testo
che il modello riscrive — non è preambolo/struttura, `extractSlots` lo include nel blob di prosa
patchabile. Confrontando 5 tentativi reali di tailoring per la stessa applicazione, sono uscite 3
varianti diverse: corretta (`\textit{Master Thesis:}`), completamente escapata
(`\textbackslash{}textit\{Master Thesis:\}`, quando il modello scrive il comando e il sistema lo
scappa per sicurezza come farebbe con prosa qualunque), e corrotta con un carattere TAB al posto di
`\t` (quando il modello non raddoppia il backslash nella risposta JSON — `\t` in JSON valido
decodifica a un TAB, non ai due caratteri "\t"). Fix scelto dall'utente: istruire il modello, non
toccare il meccanismo di escaping condiviso col CLI. Aggiunta un'eccezione esplicita nel prompt
(`latex-cv-prompt.mjs`, sia il giro iniziale che il retry): se lo slot inizia con un comando LaTeX
tipo `\textit{...}`/`\textbf{...}`, riprodurlo carattere per carattere, e raddoppiare ogni
backslash nella risposta JSON. **Un bug reale trovato scrivendo questo stesso fix, non ipotetico:**
la prima versione del testo del prompt aveva lo stesso identico problema che stava descrivendo —
`\textit`/`\textbf` scritti con un solo backslash dentro un template literal JS diventano un vero
carattere TAB più "extit"/"extbf" a runtime, esattamente come nel bug originale. Catturato
stampando la stringa reale del prompt (non assumendo che il sorgente fosse corretto), corretto
raddoppiando i backslash nel sorgente, riverificato stampando di nuovo.

**Bug 3 — nessun controllo sul numero di pagine del CV.** Il budget di ±5 caratteri per slot limita
ogni singola patch ma non la lunghezza totale del documento — poche sezioni ciascuna un po' più
lunga (comunque nel budget) possono comunque spostare l'a-capo automatico abbastanza da traboccare
su una pagina extra, quasi vuota. La cover letter ha già un controllo post-compilazione sul numero
di pagine (`check-letter-length.mjs`); il CV no. Aggiunta una nuova `getCanonicalPageCount()` in
`run-cv-tailor.mjs`: dopo la compilazione, ricompila (in un file temporaneo, mai salvato) anche il
CV canonico non modificato per avere un confronto reale, e se il CV tailorizzato ha più pagine di
quello originale, aggiunge un `pageCountWarning` onesto al risultato — mai un fallimento silenzioso
di consegna di un PDF con una pagina vuota. **Verificato dal vivo che il meccanismo di confronto
funzioni**: il CV canonico reale dell'utente compila effettivamente a 2 pagine (non 1, come ci si
aspetterebbe da un CV "standard") — la soglia di confronto è quindi quella vera del documento
dell'utente, non un numero fisso assunto, cosa che avrebbe prodotto falsi positivi.
`swipe-web`'s `TailorActions` mostra il nuovo avviso con lo stesso stile del già esistente
"sezioni lasciate invariata (budget)".

**Limite onesto su questa sessione:** i Bug 1 e 3 sono verificati end-to-end con compilazioni LaTeX
reali (nessuna chiamata LLM necessaria). Il Bug 2 è verificato solo a livello di prompt — la
stringa che il modello riceverà ora è corretta e priva del bug di TAB che l'ha afflitta lei stessa
durante la scrittura del fix — ma non con un vero giro di tailoring end-to-end con un modello
reale, che avrebbe un costo reale (la quota gratuita Gemini di oggi è esaurita, OpenRouter ha un
costo reale per chiamata). Il comportamento del modello di fronte alla nuova istruzione resta da
confermare all'utente al prossimo vero utilizzo.

### D19 continuazione — il fix "istruisci il modello" per Bug 2 non bastava; due bug aggiuntivi

**Contesto:** al primo vero retest dal vivo dell'utente dopo il fix sopra, sono emersi tre fatti
nuovi nello stesso giro: (1) `\textit{...}` non era più corrotto nella sezione "Master Thesis", ma
lo stesso identico problema è ricomparso in un'altra sezione (`\textit{Selected impact case –
...}`) che il modello aveva evidentemente "corretto" rispetto al giro precedente — cioè il fix a
prompt funzionava solo probabilisticamente, non deterministicamente; (2) la seconda pagina bianca
del CV c'era ancora nonostante D19's `pageCountWarning`; (3) due richieste esplicite dell'utente
mai implementate prima: la cover letter deve essere sempre lunga "una pagina e mezza" (solo il
body) — un requisito dichiarato fin dall'inizio, non nuovo — e nessun testo generato dal modello
deve mai usare il trattino ("-") come segno di punteggiatura.

**Bug 2, causa vera (non quella ipotizzata la volta scorsa).** Il "fix" precedente istruiva il
modello a riprodurre l'etichetta `\textit{...}` carattere per carattere e a raddoppiare i backslash
nella risposta JSON. Anche quando il modello ubbidiva **perfettamente**, il risultato finiva
comunque corrotto: `applyPatches` (condiviso col CLI, `lib/latex-content.mjs`) chiama
`escapeLatex()` su tutto il testo di uno slot senza eccezioni, perché non ha modo di sapere che una
parte della risposta del modello era LaTeX letterale voluto e non prosa. Un'istruzione a livello di
prompt è quindi strutturalmente inadeguata al problema: nessuna formulazione del prompt può rendere
`escapeLatex` consapevole di una distinzione che non esiste nei suoi input. **Fix strutturale**:
`extractSlots` ora esclude qualsiasi comando di formattazione LaTeX (`\textit{...}`/`\textbf{...}`)
che apre uno slot dalla porzione di span effettivamente editabile (`excludeLeadingLabel` in
`lib/latex-content.mjs`) — l'etichetta diventa parte permanente e strutturale del template
circostante, mai vista né toccata dal modello, quindi impossibile da corrompere per costruzione,
indipendentemente da cosa risponde il modello. Le eccezioni a livello di prompt aggiunte la volta
scorsa (`latex-cv-prompt.mjs`) sono state rimosse perché ridondanti — il modello non vede più
l'etichetta, quindi non c'è più nulla da istruirlo a preservare. **Verificato dal vivo contro il CV
canonico reale dell'utente** (non un fixture sintetico): sia lo slot "Master Thesis" sia quello
"Selected impact case – September 2025 Seveso & Bevera flood event:" (che contiene esso stesso un
trattino en-dash, testo originale dell'utente mai riscritto — corretto che resti così, dato che non
è mai passato dal modello) risultano ora correttamente esclusi dallo span patchabile, confermato
leggendo lo span reale calcolato da `extractSlots` sul contenuto reale in DB.

**Bug 3, causa vera.** Il confronto `getCanonicalPageCount` di D19 non poteva mai scattare per
questo utente: il CV **canonico** stesso compila già a 2 pagine con la seconda vuota (lo stesso bug
del CV tailorizzato, ereditato dal template LaTeX dell'utente) — tailorato e canonico avevano
sempre lo stesso pageCount, quindi nessun warning. **Fix**: nuovo modulo `lib/pdf-blank-page.mjs`
(`stripTrailingBlankPages`) che, dopo ogni compilazione riuscita di un CV tailorizzato
(`run-cv-tailor.mjs`'s `compileTexAndStore`/`compileCvBundleAndStore`), controlla se l'ultima
pagina del PDF **compilato** è realmente vuota (meno di 10 caratteri non-whitespace via
`pdftotext`) e, in tal caso, la rimuove con `mutool clean <in> <out> 1-{n-1}`, iterando fino a 3
volte per il caso di più pagine vuote in coda. Tocca solo il PDF renderizzato finale, mai il
sorgente `.tex` — resta valido il vincolo D8 di non toccare mai il layout dell'utente. Il
`pageCountWarning` esistente resta come seconda rete di sicurezza per un overflow non-vuoto (poco
contenuto reale su una pagina extra, non zero) che questo controllo non cattura per costruzione.
**Verificato dal vivo nel modo più diretto possibile senza spendere una vera chiamata LLM**: preso
il `cv.pdf` reale e più recente dell'utente già su disco (quello con la stessa identica pagina 2
vuota segnalata: `pdfinfo` → 2 pagine, `pdftotext` pagina 2 → 0 caratteri), copiato in uno
scratchpad e passato a `stripTrailingBlankPages` — risultato: `{stripped: true, removedPages: 1,
pageCount: 1}`, pagina 1 confermata intatta byte per byte via `pdftotext` (stesso testo, stesso
conteggio caratteri) prima e dopo lo strip.

**Cover letter "una pagina e mezza" — non un bug nuovo, un gate che rilevava ma non correggeva.**
`check-letter-length.mjs` (già esistente) rilevava correttamente il problema post-compilazione
(pageCount ≠ 2, o pagina 2 sotto il 45% dei caratteri di pagina 1) ma `run-cover-letter-tailor.mjs`
non aveva alcun retry — il risultato finiva solo in un piccolo avviso UI facile da ignorare, mai
corretto. Aggiunto un retry loop identico nello spirito a quello già esistente per il budget di
caratteri del CV: `buildCoverLetterLengthRetryPrompt` (nuova funzione in
`latex-cover-letter-prompt.mjs`) chiede al modello di riscrivere solo `body` con una direzione
esplicita derivata dalla diagnosi del gate (troppo corta/lunga/pagina 2 troppo scarna), fino a
`MAX_LENGTH_RETRIES = 2` tentativi, ricompilando ad ogni giro. `compileBundleAndStore` è stato
diviso in `compileBundleOnly` (compila + controlla, nessuna scrittura su DB — riusabile ad ogni
tentativo) e `storeCompiledPdf` (salva il PDF finale come riga `documents` una sola volta, dopo che
il loop si è fermato) per non lasciare righe PDF orfane per ogni tentativo intermedio.

**Trattino come punteggiatura — nuova regola, non un bug.** Il prompt della cover letter aveva già
questa regola (non scritta in questa sessione); aggiunta la stessa regola esplicita anche al prompt
del CV (`latex-cv-prompt.mjs`, sia il giro iniziale che il retry di budget) — "mai un trattino (`
- `, `--`, `–`, `—`) come punteggiatura per introdurre una proposizione; trattini interni a parole
composte genuine vanno bene". Verificata solo a livello di stringa del prompt (stampata a runtime,
non assunta corretta dal sorgente — la stessa lezione del giro precedente).

**Limite onesto su questa continuazione:** il Bug 2 (esclusione strutturale dell'etichetta) e il
retry di lunghezza della cover letter sono verificati solo a livello di meccanismo (contenuto reale
in DB per il primo, unit-level per la logica del secondo) — non con un vero giro di tailoring
end-to-end con un modello reale, stesso limite economico della volta scorsa. Il Bug 3 (pagina
bianca) è invece verificato nel modo più realistico possibile senza spesa: contro il vero file
`cv.pdf` più recente dell'utente, con la vera pagina vuota già presente su disco da un tailoring
reale precedente.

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
