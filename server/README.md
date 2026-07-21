# career-ops server

Backend multi-utente del servizio "job swipe" costruito sopra il motore di
[career-ops](../AGENTS.md). Vedi [ROADMAP-APP.md](../ROADMAP-APP.md) per il piano completo
e [DECISIONS.md](DECISIONS.md) per le scelte architetturali già prese (§1 della roadmap).

La **Fase 1** (backend + database + autenticazione + scan/liveness/evaluate/search-profiles) e la
**Fase 2** (`modules/pipeline` — scheduler giornaliero automatico) sono complete. La **Fase 3**
(+ 3b) è ora implementata sopra: digest giornaliero via email (Resend + MJML) con link one-click
"mi interessa/scarta" firmati, una route minima di swipe (necessaria perché quei link scrivano
da qualche parte), e ingestione/classificazione delle risposte via Gmail OAuth (opzionale, per
utente). Swipe UI completa e tracking application (Fase 4/8) restano i prossimi passi.

**Testato end-to-end su infrastruttura Docker reale** (Postgres 17 + Redis 7, non mock): `/health`
verde, migration applicate, uno scan reale su 100 aziende ha scritto **5282 offerte** in Postgres,
una liveness check reale ha aggiornato correttamente `is_live`, la pipeline giornaliera (scheduler
BullMQ per-utente + una run reale del worker fino alla chiamata Anthropic, `401 invalid x-api-key`)
e ora anche il digest fino alla chiamata Resend reale (`validation_error — API key is invalid`) e
il flusso OAuth Google fino a un vero URL di autorizzazione `accounts.google.com` — sono tutti
verificati dal vivo. Dettagli nelle sezioni sotto.

## Stack

- **Fastify** — server HTTP (D2)
- **PostgreSQL + Drizzle ORM** — fonte di verità multi-utente (D1)
- **Redis + BullMQ** — coda/scheduler (`modules/pipeline` + `worker.mjs` — vedi sotto)
- **Anthropic API** — provider LLM per la pipeline di valutazione (D4, wiring completo, verificato
  solo fino al confine della chiamata — nessuna `ANTHROPIC_API_KEY` nell'ambiente di build)
- **Resend + MJML** — digest email giornaliero (Fase 3, `modules/mail` — vedi sotto)
- **Google OAuth (better-auth account linking) + Gmail API** — ingestione risposte recruiter
  (Fase 3b, opzionale, `modules/gmail` — vedi sotto)

## Avvio locale

```bash
# 1. Infrastruttura (Postgres + Redis) in Docker
npm run infra:up

# 2. Variabili d'ambiente
cp .env.example .env
# apri .env e imposta almeno ANTHROPIC_API_KEY quando arriverai al modulo evaluate

# 3. Dipendenze
npm install

# 4. Schema del database
npm run db:generate   # genera le migration da src/db/schema.mjs
npm run db:migrate    # le applica al Postgres locale

# 5. Server di sviluppo
npm run dev

# 6. Worker della pipeline giornaliera (processo separato — vedi modules/pipeline sotto)
npm run worker
```

Verifica che tutto sia in piedi:

```bash
curl http://localhost:3000/health
# {"status":"ok","checks":{"db":"ok","redis":"ok"}}
```

Per fermare l'infrastruttura Docker: `npm run infra:down` (i dati restano nei volumi Docker
`career-ops-server_careerops_pg_data` / `..._careerops_redis_data` finché non li rimuovi esplicitamente).

> **Nota Windows:** se Docker Desktop è installato in modalità "solo utente corrente" (percorso
> tipo `%LOCALAPPDATA%\Programs\DockerDesktop`), il suo `resources\bin` potrebbe non finire nel
> PATH di ogni terminale. Se `docker`/`docker compose` non vengono trovati, aggiungi quella
> cartella al PATH utente da Windows (Impostazioni → Variabili d'ambiente) o, per una singola
> sessione PowerShell: `$env:PATH = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin;$env:PATH"`.

## Struttura

```
server/
├── DECISIONS.md          decisioni architetturali (sezione 1 della roadmap)
├── docker-compose.yml    Postgres + Redis per lo sviluppo locale
├── drizzle.config.mjs    config di drizzle-kit (migration)
├── .env.example
├── scripts/
│   ├── seed-dev-user.mjs        dev user + CV canonico di sviluppo (npm run seed:dev-user)
│   └── resync-schedulers.mjs    ri-registra gli scheduler BullMQ senza riavviare il worker
└── src/
    ├── app.mjs           bootstrap Fastify + healthcheck (processo API)
    ├── worker.mjs         bootstrap Worker BullMQ (processo separato) — vedi modules/pipeline
    ├── config.mjs        lettura e validazione (zod) delle env vars
    ├── redis.mjs         connessione Redis condivisa (BullMQ)
    ├── auth.mjs          istanza better-auth + helper sessione — vedi sotto
    ├── db/
    │   ├── schema.mjs    tabelle Drizzle (vedi sotto)
    │   └── client.mjs    connessione Postgres + istanza drizzle
    └── modules/
        ├── auth/         handler HTTP /api/auth/* + preHandler requireAuth — vedi sotto
        ├── search-profiles/  CRUD criteri di ricerca per-utente — vedi sotto
        ├── scan/         wrapping di ../../providers/ — vedi sotto
        ├── liveness/     wrapping di ../../liveness-api.mjs — vedi sotto
        ├── evaluate/     wrapping di ../../modes/oferta.md + _shared.md — vedi sotto
        ├── pipeline/     scheduler BullMQ giornaliero (Fase 2) — vedi sotto
        ├── mail/         digest Resend+MJML + link firmati (Fase 3) — vedi sotto
        ├── swipes/       route minima di swipe + azione one-click — vedi sotto
        ├── gmail/         ingestione/classificazione risposte (Fase 3b) — vedi sotto
        └── email-events/ log condiviso digest inviati + risposte classificate — vedi sotto
```

## Moduli collegati

### `modules/scan`

Riusa `providers/_registry.mjs` (+ `providers/_http.mjs`) dalla root **senza copiarli**: carica
i 57 provider esistenti (Greenhouse, Ashby, Lever, Workday, ...) via import relativo. La lista
aziende (`portals.yml` → `tracked_companies`, con fallback su `templates/portals.example.yml`
se l'utente non ha ancora il suo) è trattata come **condivisa**, non per-utente — è una
semplificazione MVP documentata in `DECISIONS.md`/`ROADMAP-APP.md` §1.1: ogni scan alimenta
la stessa tabella `jobs` globale, il filtro per-utente (`filter.mjs`, titoli/località/blacklist
da `search_profiles`) si applica a valle, non in fase di scan.

L'identità di un job è l'**URL** (`jobs_url_unique`), non il fingerprint: `fingerprintText()`
(da `fingerprint-core.mjs`) ritorna stringa vuota per qualsiasi JD troppo corta da shinglare —
la maggior parte dei provider restituisce solo metadata in fase di scan, non il body completo —
e un indice unico sul fingerprint sarebbe collassato sulla prima coppia di job "senza descrizione".

```bash
curl -X POST http://localhost:3000/scan
# {"entriesScanned":100,"entriesFailed":26,"jobsFound":5288,"jobsUpserted":5288,"errors":[...]}
```

Testato end-to-end contro Postgres reale in Docker: 100 aziende dal template, 74 risolte con
successo (26 fallite per motivi legittimi — es. `OpenAI` richiede `scan_method: websearch`, non
un'API pubblica; alcuni board URL del template non più validi), **5288 offerte scritte in
`jobs`** in ~46s, verificate con una query diretta su Postgres (non solo tramite la risposta
dell'API).

### `modules/liveness`

Riusa `liveness-api.mjs` dalla root (zero-token, verifica via API pubblica dell'ATS). Nessun
fallback Playwright ancora — un URL non riconosciuto o una risposta ambigua (429/5xx/redirect)
torna `uncertain` invece di un verdetto indovinato, per non marcare come "scaduta" un'offerta
viva per errore (stessa filosofia conservativa di `liveness-core.mjs`).

```bash
curl -X POST http://localhost:3000/liveness/<job-uuid>
# {"result":"active","code":"greenhouse_api_ok","reason":"ATS API returns the posting (live)"}
```

Verificato sia in isolamento (offerta Anthropic reale → `active`; id inventato → `expired`,
HTTP 404; URL non-ATS → `null` → `uncertain` lato wrapper) sia end-to-end: chiamata reale su un
job scritto dallo scan, con conferma diretta su Postgres che `is_live` e `liveness_checked_at`
sono stati aggiornati correttamente.

### `modules/auth`

Autenticazione via [better-auth](https://www.better-auth.com), email+password, remappata sulla
tabella `users` già esistente invece di crearne una parallela (vedi il commento su `users` in
`schema.mjs` e `DECISIONS.md` D1) — `name`/`email_verified`/`image` sono le tre colonne che
better-auth richiede, aggiunte a `users`; `sessions`/`accounts`/`verifications` sono tabelle nuove
(schema di default di better-auth, `id` nativo `uuid` grazie a `advanced.database.generateId: false`
in `src/auth.mjs`, così ogni FK verso `users.id` resta coerente). Espone l'intera superficie HTTP
di better-auth sotto `/api/auth/*` (`sign-up/email`, `sign-in/email`, `sign-out`, `get-session`, ...)
— nessuna route di signup/login scritta a mano.

```bash
curl -c session.txt -X POST http://localhost:3000/api/auth/sign-up/email \
  -H 'content-type: application/json' \
  -d '{"email": "you@example.com", "password": "at-least-8-chars", "name": "Your Name"}'
# {"token":"...","user":{"id":"<uuid>","email":"you@example.com",...}}
```

Le route per-utente si proteggono con `requireAuth` (`modules/auth/require-auth.mjs`), un
preHandler Fastify che risolve la sessione dai cookie/header della richiesta e valorizza
`request.userId` — **mai** fidarsi di uno `userId` passato dal client nel body (vedi
`modules/evaluate/routes.mjs` per il pattern; prima di questo modulo `POST /evaluate/:jobId`
accettava un `userId` arbitrario senza alcuna verifica).

**Verificato end-to-end in questo ambiente** (a differenza di `evaluate`, qui non serve una
chiamata Anthropic): `npm run db:generate && npm run db:migrate` su Postgres reale, poi via
`curl` reali — sign-up (utente + colonne custom popolate coi default corretti), `POST
/evaluate/:jobId` senza sessione → `401`, con sessione → passa il gate e arriva alla logica di
business (`404` job not found), `npm run seed:dev-user` (ora crea l'utente via
`auth.api.signUpEmail`, idempotente) seguito da sign-in e da una evaluate autenticata.

**Caveat noti:** nessuna verifica email (`requireEmailVerification: false` — nessun provider di
mail ancora, vedi Fase 3 della roadmap), nessun provider OAuth (solo email+password), nessuna UI
di reset password.

### `modules/evaluate`

Chiama l'API Anthropic per valutare un job contro il CV canonico dell'utente, riusando la
stessa metodologia A-G di `modes/oferta.md` + `modes/_shared.md` — il pattern (system prompt =
shared+oferta+cv, blocco `---SCORE_SUMMARY---` finale parsato via regex) è portato pari pari da
`../../../openai-eval.mjs`. Imbuto economy→premium come da `DECISIONS.md` D4: Haiku 4.5 valuta
sempre per primo; Sonnet 5 rivaluta (e diventa il risultato finale, con thinking adattivo ed
effort alto) solo se lo score provvisorio raggiunge `EVAL_PREMIUM_SCORE_THRESHOLD` (default 3.8).
Il risultato — report completo + score + modello + tier + costo stimato in USD — viene scritto
in `evaluations` con upsert su `(user_id, job_id)`. Protetta da `requireAuth` (vedi sopra):
`userId` viene dalla sessione, non dal body.

```bash
curl -b session.txt -X POST http://localhost:3000/evaluate/<job-uuid> \
  -H 'content-type: application/json' \
  -d '{}'
```

Guardrail deliberati, nello stesso spirito conservativo di liveness:
- **Nessuna sessione valida → 401** (vedi `modules/auth` sopra).
- **JD troppo corta (< 200 caratteri) → 422**, invece di valutare (e rischiare un report
  fabbricato) su un testo quasi vuoto. Molti provider di `scan.mjs` restituiscono solo metadata,
  non il body completo della JD (vedi sezione `modules/scan` sopra) — questo errore emergerà
  spesso finché non esiste un fetch della JD completa. Il chiamante può forzare il testo con
  `jdText` nel body.
- **Nessun CV canonico per l'utente → 404** (`documents` non ha ancora una route di upload — vedi
  checklist sotto). Usa `npm run seed:dev-user` per popolarne uno di sviluppo da `cv.md` (o un
  placeholder se `cv.md` non esiste in root) e per ottenere una sessione di sviluppo.
- **Report senza blocco `SCORE_SUMMARY` valido → 422**, non un fallback silenzioso: l'imbuto
  economy→premium dipende da uno score reale.

**Non ancora verificato con una vera chiamata Anthropic** (l'ambiente di build non aveva
`ANTHROPIC_API_KEY`) — il gate di autenticazione e tutta la logica fino alla chiamata LLM sono
invece verificati end-to-end (vedi sopra), inclusa una run reale della pipeline di Fase 2 che ha
raggiunto l'endpoint Anthropic vero e ricevuto `401 invalid x-api-key` (vedi `modules/pipeline`
sotto). Per verificare anche la chiamata reale in locale: `npm run infra:up` →
`npm run seed:dev-user` → imposta `ANTHROPIC_API_KEY` in `server/.env` → `npm run dev` → sign-in
con le credenziali stampate dal seed script → la `curl` sopra col cookie di sessione.

`GET /evaluate?limit=10` (stessa auth) restituisce la classifica del giorno per l'utente —
`evaluations` ordinate per score, con un `LEFT JOIN` su `swipes` che esclude i job già decisi
(oggi la tabella è vuota, non esiste ancora una route per registrare uno swipe — Fase 4; il join
resta corretto e gratuito da subito).

### `modules/search-profiles`

CRUD sui criteri di ricerca per-utente — l'equivalente per-utente di `portals.yml` +
`config/profile.yml` + `modes/_profile.md` (titoli, alias, località, remote policy, salario
minimo, blacklist aziende, deal-breaker, archetipo). Nessun vincolo di unicità su `user_id`: un
utente può tenere più profili attivi in parallelo (es. archetipi diversi), coerente con
`search_profiles_user_idx` in `schema.mjs` (indice, non `unique`). Protetta da `requireAuth`
come `evaluate` — ogni query è scoperta su `(id, userId)` insieme, mai solo su `id`, quindi un
profilo di un altro utente dà **404**, identico a un id inesistente: nessuna conferma di
esistenza cross-utente.

```bash
curl -b session.txt -X POST http://localhost:3000/search-profiles \
  -H 'content-type: application/json' \
  -d '{"titles": ["AI Engineer"], "locations": ["Remote"], "salaryMin": 80000}'
# 201, con i default DB applicati ai campi omessi (titleAliases: [], salaryCurrency: "EUR", ...)

curl -b session.txt http://localhost:3000/search-profiles              # elenca i profili dell'utente
curl -b session.txt http://localhost:3000/search-profiles/<id>         # uno
curl -b session.txt -X PATCH http://localhost:3000/search-profiles/<id> -d '{"isActive": false}'
curl -b session.txt -X DELETE http://localhost:3000/search-profiles/<id>
```

Validazione con zod (`validation.mjs`), schema `.strict()` — un campo non riconosciuto nel body
è un `400`, non un'inserzione silenziosa ignorata.

**Verificato end-to-end in questo ambiente** contro Postgres reale: intero ciclo CRUD
(create → list → get → patch → delete → get-dopo-delete → 404), errori di validazione (tipo
sbagliato, campo sconosciuto → `400`), e isolamento cross-utente con due utenti reali (il
profilo del primo utente dà `404` per il secondo; la lista del secondo utente resta vuota).

### `modules/pipeline` (+ `worker.mjs`) — Fase 2

Lo scheduler giornaliero automatico. Gira in un **processo separato** dall'API (`npm run worker`
→ `src/worker.mjs`), convenzione standard per i worker BullMQ anche dentro un "monolite
modulare" (D2). Due tipi di job su un'unica coda (`daily-pipeline`), uno `Worker` che li smista
per `job.name`:

- **`global-scan`** — uno scheduler fisso (`SCAN_CRON`, default `0 6 * * *` UTC) che richiama
  `runScan()` (`modules/scan/run-scan.mjs`, invariato) per rinfrescare la tabella globale `jobs`.
- **`user-evaluate`** — uno scheduler **per utente attivo** (`schedulerId = user.id`), cron
  costruito da `digestHour` + `timezone` dell'utente (colonne già su `users`). Esegue
  `runDailyPipelineForUser(userId)`.

La pseudocodice della roadmap parte da "scan" come primo passo per-utente, ma `jobs` è una
tabella **globale** (D1): farla girare una volta per ogni cron-tick di ogni utente duplicherebbe
lo stesso scan N volte. Lo scan resta un job a sé, condiviso.

**Pipeline per-utente** (`run-user-pipeline.mjs`), tutta costruita riusando moduli di Fase 1 —
nessuna logica di business duplicata:

1. **Candidati** (`candidates.mjs`) — `search_profiles` attivi dell'utente, `jobs` recenti
   (finestra `CANDIDATE_WINDOW_DAYS`, default 14, per non riscansionare l'intera tabella ogni
   giorno), filtrati con `jobMatchesSearchProfile` esistente (`modules/scan/filter.mjs`) su
   *qualsiasi* profilo attivo, esclusi i job già valutati per quell'utente.
2. **Liveness** — riusa `checkAndUpdateJobLiveness` (Fase 1); esclude solo un `expired`
   definitivo, stessa regola conservativa della liveness stessa.
3. **Pre-score zero-LLM** (`prescore.mjs`) — riusa `extractJdSkills`/`classifySkillGaps` da
   `../../../../jd-skill-gap.mjs` (funzioni pure esportate, non solo CLI) contro `descriptionRaw`
   e il CV canonico dell'utente; sotto `PRESCORE_MIN_MATCH_RATIO` (default 0.2, deliberatamente
   permissivo) niente chiamata LLM. Un job senza `descriptionRaw` (metadata-only dallo scan, vedi
   `modules/scan` sopra) è escluso qui, prima ancora di arrivare al controllo di `evaluate`.
4. **Evaluate con budget** (`budget.mjs`) — prima di ogni candidato sopravvissuto, somma
   `evaluations.cost_usd` di oggi (UTC) per l'utente contro un tetto per `spend_tier`
   (`DAILY_BUDGET_USD_ECONOMY`/`STANDARD`/`PREMIUM`); superato il tetto la run si ferma — i
   candidati restanti non hanno ancora una riga in `evaluations`, quindi la run di domani li
   riprende automaticamente, gratis, senza bisogno di uno stato "in coda per domani" a parte.
   I sopravvissuti passano per `evaluateJobForUser` esistente (`modules/evaluate`, invariato) —
   l'imbuto Haiku→Sonnet vive già lì.
5. Ogni chiamata a `evaluateJobForUser` è in try/catch per singolo candidato: un fallimento (JD
   insufficiente, report malformato, o in questo ambiente "nessuna `ANTHROPIC_API_KEY`") non
   deve interrompere il resto della run né far fallire il job BullMQ.

**Scheduler lifecycle:** `bootstrapSchedulers()` (`queue.mjs`) registra `global-scan` + uno
scheduler per ogni utente con `digestEnabled`, e rimuove quello degli utenti disattivati. Gira
all'avvio del worker. Non esiste ancora una route "impostazioni" che lo richiami quando un
utente cambia `digestHour`/`timezone`/`digestEnabled` (nessuna route del genere esiste in
generale, non solo per questo) — gap onesto, non risolto con polling non richiesto altrove.
`npm run resync-schedulers` (`scripts/resync-schedulers.mjs`) lo richiama a mano, utile dopo un
nuovo signup in sviluppo senza riavviare il worker.

**Rate limiting:** `Worker` limitato a `WORKER_CONCURRENCY` job paralleli (default 2) — prima
risposta, grezza, alla "cortesia" di Fase 2.2 già segnalata come gap aperto nel commento di
`run-scan.mjs`. Il throttling per dominio resta un follow-up documentato, non ancora costruito.

**Verificato end-to-end in questo ambiente** contro Postgres + Redis reali:
- `queue.getJobSchedulers()` mostra `global-scan` + uno scheduler per ogni utente esistente con
  il cron/timezone corretti, dopo l'avvio del worker.
- Un job `user-evaluate` accodato a mano (senza aspettare il cron reale) è stato processato dal
  worker: su un candidato reale senza `descriptionRaw`, correttamente escluso dal pre-score
  prima di spendere token; su un candidato reale **con** descrizione (Palantir, dalla scan reale
  di 5282 offerte), la pipeline ha attraversato candidati → liveness (chiamata ATS reale) →
  pre-score → `evaluateJobForUser`, arrivando fino all'endpoint reale di Anthropic e ricevendo
  `401 invalid x-api-key` (nessuna chiave reale in questo ambiente) — catturato per candidato,
  loggato in `errors[]`, il job BullMQ è comunque terminato `completed`, non `failed`.
- `GET /evaluate` dopo la run restituisce `[]` (coerente: nessuna valutazione scritta, essendo
  fallite tutte prima dello `INSERT`), senza errori.

### `modules/mail` + `modules/swipes` — Fase 3

Il digest giornaliero. Aggiunto come **ultimo passo della pipeline per-utente esistente**
(`run-user-pipeline.mjs`), non un nuovo scheduler — attivato dallo stesso `user.digestEnabled`
che già decide se lo scheduler esiste (un utente che non vuole la pipeline non vuole nemmeno un
digest; un flag, nessuna colonna nuova).

- `resend-client.mjs` — wrapper sottile su Resend (`sendEmail({to, subject, html})`), stesso
  pattern di `evaluate/anthropic-client.mjs`: costruzione lazy del client, errore di config
  chiaro se `RESEND_API_KEY` manca.
- `digest-template.mjs` — MJML (non react-email: nessun toolchain React/frontend esiste ancora
  in `server/`, MJML è un compilatore standalone). **Nota tecnica reale, non presunta:** l'export
  di `mjml` è **asincrono** a partire dalla v5 (`await mjml2html(...)`, non più sincrono come in
  v4) — scoperto durante la verifica dal vivo (un `TypeError` reale, non ipotetico), non assunto
  dalla documentazione.
- `swipe-token.mjs` — firma HMAC-SHA256 dei link one-click, riusando `config.auth.secret`
  (già un segreto da 32+ caratteri) invece di conirne uno nuovo. Il token include una scadenza
  (`SWIPE_LINK_TTL_HOURS`, default 168h); "monouso" in pratica viene dall'idempotenza della
  creazione dello swipe (ricliccare un link vecchio non duplica, non erroa), non da una tabella
  di token-usati a parte.
- `send-digest.mjs` — `sendDailyDigest(userId)`: `listTopEvaluations` (già in `modules/evaluate`,
  Fase 2) → skip silenzioso se vuoto (non ha senso mandare un digest vuoto) → render → invio →
  `recordEmailEvent` (solo se l'invio è riuscito — un fallimento non scrive mai un evento falso).
- `swipes/repo.mjs` + `routes.mjs` — `POST /swipes` (`{jobId, direction, reason?}`,
  `requireAuth`) idempotente su `(userId, jobId)`, `GET /swipes`. Route minima costruita ora
  perché i link one-click del digest non avrebbero altrimenti dove scrivere — lo swipe-stack
  completo resta Fase 4.
- `swipes/actions-routes.mjs` — `GET /digest-actions/swipe?token=...`, **non** dietro
  `requireAuth` (un client di posta non ha un cookie di sessione — il token firmato È
  l'autenticazione). Torna una pagina HTML minima (è un link cliccato da un umano, non un
  consumer di API).

**Verificato end-to-end in questo ambiente** contro Postgres reale: ciclo swipe completo
(create → idempotenza sul reclick → list → 401 senza auth), link firmato reale creato e
verificato (crea lo swipe **senza** cookie di sessione, un token manomesso o mancante viene
rifiutato con `400`), e — dopo aver corretto il bug reale dell'API async di `mjml` scoperto
proprio in questa verifica — `sendDailyDigest` che raggiunge l'endpoint reale di Resend e riceve
`validation_error — API key is invalid` (nessuna chiave reale in questo ambiente), sia in
isolamento sia come passo finale di una run reale della pipeline (`errors[]` cattura il
fallimento, il job resta `completed`). `GET /email-events` conferma nessun evento scritto quando
l'invio fallisce.

### `modules/gmail` (+ `socialProviders.google` in `auth.mjs`) — Fase 3b (opzionale)

Ingestione e classificazione delle risposte recruiter via Gmail, riusando `classifyReply(cand)`
da `../../../../reply-matcher.mjs` (funzione pura, `cand = {from, subject, body_snippet, signal}`,
zero I/O su file — confermato leggendo il sorgente, non assunto).

**Limite reale scoperto durante la progettazione, non nascosto:** `invite-match.mjs` e
`followup-cadence.mjs` (le altre due parti logiche di `reply-watch.mjs` nel CLI) hanno bisogno
di righe del tracker (`applications`) per fare qualcosa di utile, e in questo server **non esiste
ancora nessuna API per la tabella `applications`** (è territorio Fase 8 della roadmap, mai
costruito qui). Questo modulo quindi **classifica e registra** le risposte (`email_events`,
`applicationId` resta sempre `null`) ma **non le abbina** a un'application tracciata — metà del
valore di `reply-watch.mjs` non ha ancora dati con cui lavorare.

- `auth.mjs` — `socialProviders.google` registrato **solo** quando `GOOGLE_CLIENT_ID`/
  `GOOGLE_CLIENT_SECRET` sono impostate (stesso pattern opzionale di `ANTHROPIC_API_KEY`/
  `RESEND_API_KEY`), con `accessType: 'offline'` + `prompt: 'consent'` per ottenere sempre un
  refresh token. Riusa la tabella `accounts` di Fase 1 così com'è — un account Google collegato
  è solo un'altra riga lì (`provider_id: 'google'`), nessuna tabella identità nuova.
- Collegare Gmail è un flusso **guidato dal client** già esposto dal catch-all `/api/auth/*`
  esistente: `authClient.linkSocial({provider: 'google', scopes: ['.../auth/gmail.readonly']})`
  da un browser con cookie di sessione — nessuna route nuova necessaria.
- `gmail-client.mjs` — `fetchRecentMessages(userId)`: `auth.api.getAccessToken({body:{userId,
  providerId:'google'}})` (confermato **utilizzabile senza sessione/richiesta HTTP**, esattamente
  ciò di cui un worker in background ha bisogno) → chiama la vera API REST di Gmail, stessi
  endpoint di `../../../../plugins/gmail/index.mjs` (citato come riferimento, non copiato — quel
  plugin è single-tenant/a chiave-env, questo è per-utente/a token OAuth).
- `ingest.mjs` — dedup via `email_events.external_message_id` (nuova colonna + indice unico su
  `(user_id, external_message_id)` — senza, ogni run ri-registrerebbe lo stesso messaggio).
- **Scheduling:** un terzo tipo di job BullMQ (`gmail-ingest`), scheduler per-utente
  (`GMAIL_INGEST_CRON`, default ogni 4h) creato **solo** per utenti con un account Google
  effettivamente collegato — `bootstrapSchedulers()` controlla `accounts` prima di registrarlo.

**Verificato, con un limite onesto:** completare un vero consenso OAuth Google non è possibile
da un ambiente headless nemmeno con credenziali reali (è un redirect guidato da un browser
umano), e senza un client OAuth Google Cloud registrato (richiede una Console Google Cloud reale
dell'utente — non creabile qui) non si può nemmeno raggiungere i server di Google come è stato
fatto con Anthropic/Resend. Verificato invece, tutto dal vivo: `socialProviders.google` assente
quando le credenziali non sono impostate, presente con la config corretta quando lo sono, e
**`auth.api.signInSocial` ha prodotto un vero URL `accounts.google.com/o/oauth2/v2/auth`** con
`access_type=offline`&`prompt=consent` corretti (più forte di quanto pianificato: prova che
better-auth costruisce la richiesta OAuth reale, non solo che la config è presente); il flag
`bootstrapSchedulers()` per `gmail-ingest` verificato in entrambi gli stati con un account Google
fittizio inserito e poi rimosso da Postgres reale; `ingestGmailReplies` fallisce in modo pulito e
descrittivo quando il token non è utilizzabile, senza crashare il job. Il vero fetch/classify di
messaggi Gmail resta non verificabile finché l'utente non fa il proprio setup OAuth Google Cloud.

## Schema del database

Tabelle principali (dettagli e motivazioni nei commenti di `src/db/schema.mjs`):

| Tabella | Per-utente? | Corrisponde a (nel progetto CLI originale) |
|---|---|---|
| `users` | — | account + preferenze (spend_tier, orario digest); doppia come `user` model di better-auth |
| `sessions` / `accounts` / `verifications` | sì | nuovo — schema di better-auth (`modules/auth`) |
| `search_profiles` | sì | `portals.yml` + `config/profile.yml` + `modes/_profile.md` — CRUD in `modules/search-profiles` |
| `jobs` | no (globale) | `data/pipeline.md` + `data/scan-history.tsv` |
| `evaluations` | sì | `reports/{NNN}-*.md` (+ il blocco `## Machine Summary`) |
| `swipes` | sì | route minima in `modules/swipes` (Fase 3); stack completo resta Fase 4 |
| `documents` | sì | `cv.md` / CV in LaTeX o HTML tailorizzati / PDF caricati |
| `applications` | sì | `data/applications.md` — **nessuna API ancora** (Fase 8); vedi `modules/gmail` |
| `apply_analyses` | no (per job) | nuovo — output del classificatore auto/assistito/manuale (Fase 5) |
| `email_events` | sì | digest inviati + risposte classificate — `modules/mail` + `modules/gmail` (Fase 3/3b) |

**Regola non negoziabile (D1):** ogni query su una tabella per-utente filtra sempre per `user_id`.
Non esistono ancora test automatici che lo verifichino — vanno aggiunti prima di esporre qualunque
route reale sopra queste tabelle.

## Cosa manca ancora (prossimi passi della roadmap)

- [x] Infrastruttura Docker (Postgres + Redis) verificata end-to-end
- [x] Scan e liveness verificati con dati reali, non mock
- [x] Modulo `evaluate` che chiama l'API Anthropic con l'imbuto economy→premium — implementato e
      verificato solo a livello di sintassi (`npm run check`); manca ancora una verifica end-to-end
      con una vera chiamata Anthropic (nessuna `ANTHROPIC_API_KEY` nell'ambiente di build), vedi
      sezione `modules/evaluate` sopra per come farla in locale
- [x] Libreria di autenticazione (better-auth, email+password, self-hosted — vedi `modules/auth`
      sopra) — verificata end-to-end contro Postgres reale (migration, sign-up, sign-in, gate su
      `POST /evaluate/:jobId`). Mancano ancora: verifica email, provider OAuth, reset password.
- [x] search_profiles reali da API — CRUD completo (`modules/search-profiles`), protetto da
      `requireAuth`, scoping per-utente su ogni query. Verificato end-to-end contro Postgres reale:
      ciclo CRUD completo, validazione zod, isolamento cross-utente con due utenti reali.
- [x] Coda BullMQ per lo scan giornaliero per-utente (Fase 2 — `modules/pipeline` + `worker.mjs`).
      Verificato end-to-end contro Postgres + Redis reali, inclusa una run reale del worker fino
      all'endpoint Anthropic vero (vedi `modules/pipeline` sopra). Mancano ancora: throttling per
      dominio (solo un limite di concorrenza globale per ora), una route "impostazioni" che
      richiami `bootstrapSchedulers()` reattivamente invece che via `resync-schedulers.mjs` a mano.
- [x] Digest giornaliero via Resend + MJML, con link one-click firmati (Fase 3 — `modules/mail`,
      `modules/swipes`). Verificato end-to-end contro Postgres reale e l'endpoint reale di Resend
      (`validation_error — API key is invalid`, nessuna chiave reale nell'ambiente di build);
      durante la verifica corretto un bug reale (l'export di `mjml` è async dalla v5, non più
      sincrono). Mancano ancora: dominio con SPF/DKIM/DMARC verificato (setup account, non codice),
      contenuti "follow-up in scadenza"/"variazioni di stato" nel digest (bloccati sulla stessa
      mancanza di API `applications` di Fase 8).
- [x] Ingestione risposte via Gmail OAuth (Fase 3b, opzionale — `modules/gmail`,
      `socialProviders.google` in `auth.mjs`). Classifica e registra le risposte
      (`email_events`), **non** le abbina a un'application tracciata — non esiste ancora un'API
      per `applications` (Fase 8). Verificato fino al confine di un vero URL OAuth
      `accounts.google.com`; il fetch/classify reale di messaggi Gmail richiede un client OAuth
      Google Cloud vero (setup dell'utente, non creabile in questo ambiente).
- [ ] Fallback Playwright per la liveness quando l'API ATS è inconclusiva (`uncertain`)
- [ ] Modulo `evaluate` verificato solo a livello di sintassi/wiring, non con una vera chiamata
      Anthropic (nessuna `ANTHROPIC_API_KEY` nell'ambiente di build) — vedi `modules/evaluate` e
      `modules/pipeline` sopra per come verificarla in locale
- [ ] API per `applications` (Fase 8) — sblocca sia i contenuti mancanti del digest sia
      l'abbinamento delle risposte Gmail a un'application tracciata
- [ ] Tutto il resto oltre la Fase 3: vedi [ROADMAP-APP.md](../ROADMAP-APP.md)

## Vulnerabilità note (npm audit)

`npm audit` segnala 4 vulnerabilità moderate in una dipendenza transitiva di `drizzle-kit`
(esbuild dev-server, usato solo da `drizzle-kit studio`/tooling locale — non è codice che gira
in produzione). Non applicare `npm audit fix --force`: forzerebbe un downgrade a
`drizzle-kit@0.18.1`, incompatibile con la sintassi di `drizzle.config.mjs` usata qui.
Da rivalutare quando `drizzle-kit` rilascia un aggiornamento che risolve la dipendenza a monte.

## Verifica rapida senza infrastruttura

```bash
npm run check   # node --check su tutti i file sorgente, nessuna connessione richiesta
```
