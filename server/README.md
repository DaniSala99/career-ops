# career-ops server

Backend multi-utente del servizio "job swipe" costruito sopra il motore di
[career-ops](../AGENTS.md). Vedi [ROADMAP-APP.md](../ROADMAP-APP.md) per l'audit aggiornato (stato
per fase, dubbi aperti, prossimi passi) e [DECISIONS.md](DECISIONS.md) per le scelte
architetturali già prese.

La **Fase 1** (backend + database + autenticazione + scan/liveness/evaluate/search-profiles) e la
**Fase 2** (`modules/pipeline` — scheduler giornaliero automatico) sono complete. La **Fase 3**
(+ 3b) è ora implementata sopra: digest giornaliero via email (Resend + MJML) con link one-click
"mi interessa/scarta" firmati, una route minima di swipe (necessaria perché quei link scrivano
da qualche parte), e ingestione/classificazione delle risposte via Gmail OAuth (opzionale, per
utente). Il tracker (`modules/applications`, Fase 8) è ora implementato sopra, e i suoi due
consumer sono collegati: il digest include contenuti "follow-up in scadenza"/"risposte ricevute",
e l'ingestione Gmail abbina le risposte a un'application tracciata. La **Fase 4** (swipe UI,
`swipe-web/`) è ora completa lato applicativo: oltre alla prima fetta (auth, swipe deck, tap-to-flip),
questa sessione ha aggiunto il kanban tracker, il feedback loop (Fase 4.3) e le schermate
Analytics/Impostazioni — vedi `swipe-web/README.md` per il dettaglio frontend e i tre nuovi moduli
server sotto (`modules/settings`, `modules/analytics`, `modules/swipes/insights.mjs`). Restano
aperti solo il touch reale su device fisico e il "save for later" che risorge — entrambi honest
gaps, non silenziosi (vedi `swipe-web/README.md`).

**Fase 5** (il classificatore auto/assistito/manuale, `modules/apply-analysis`) è ora **collegata
al flusso swipe**: un swipe destra/su attiva l'analisi in background (fire-and-forget,
`modules/apply-analysis/trigger.mjs`), e `GET /applications` la espone via LEFT JOIN così il
tracker la mostra senza round-trip aggiuntivi — vedi le sezioni sotto per il dettaglio e i due bug
reali corretti in questa sessione (un JOIN "tutto null" da collassare a `null`, e un vecchio
processo server rimasto attivo da una sessione precedente che ha mascherato il primo giro di test).
**Fase 6** (tailoring documenti) è **rifatta da capo nella stessa giornata**: una prima versione
generava CV/cover letter da zero via LLM a partire da un canonico in markdown — l'utente ha
chiarito che il sistema non deve **mai** farlo, e quella versione è stata rimossa prima di essere
committata. La versione attuale (D8 in `DECISIONS.md`) fa esattamente quello che la CLI già fa in
`modes/latex-tex.md`/`modes/cover-letter-tex.md`: l'utente carica il proprio `.tex` (CV singolo
file, cover letter bundle a 3 file `main.tex`+`info.tex`+`body.tex`), e ogni application lo
tailorizza **in place** patchando solo la prosa estratta, mai preambolo/struttura — riusando
`lib/latex-content.mjs`/`lib/letter-content.mjs` invariati, inclusa una vista diff prima/dopo
(`GET /cv/canonical`/`GET /cover-letter/canonical` + `swipe-web/`'s `DiffModal.tsx`). Vedi sotto
per il dettaglio completo.

**Fase 7** (one-click apply) è **iniziata, scope deliberatamente ridotto** (D9 in `DECISIONS.md`,
deciso esplicitamente con l'utente): `modules/apply` compila un modulo di candidatura **reale**
(Playwright, solo per job classificati `auto` dalla Fase 5) con i soli valori noti dal profilo
candidatura dell'utente (`modules/applicant-profile`, mai scritti da un LLM) o dai PDF già
compilati in Fase 6, produce uno screenshot per la revisione, **e si ferma lì — nessun invio
automatico esiste in questo modulo**. Verificato dal vivo contro una vera offerta Anthropic su
Greenhouse (classificazione forzata ad `auto` per il test): 28 campi reali rilevati, 6 compilati
correttamente inclusa una risposta standard abbinata a una vera domanda aperta, 22 lasciati vuoti
con una ragione specifica ciascuno — mai un menu a tendina toccato, mai il token reCAPTCHA
avvicinato. Vedi sotto per il dettaglio completo.

**Recuperato via merge da un branch locale mai pushato** (`app-ready-session-2026-08-03`, vedi
`DECISIONS.md`'s **D14** per la storia completa — trovato, scartato, ritrovato, parzialmente
recuperato), riscritto per funzionare sopra D8/D9 invece che sopra l'architettura da-zero originale
di quella linea: **multi-LLM bring-your-own-key** (`modules/llm`, D13 in `DECISIONS.md` — ogni
chiamata LLM del server, evaluate incluso, passa ora da un unico dispatcher che risolve quale
provider l'utente ha configurato: hosted Anthropic di default, o una chiave/endpoint propri per
Anthropic, Gemini, o un endpoint compatibile OpenAI/Ollama, chiavi cifrate at-rest); **una chat
per-application** (`modules/chat`, D12 — le azioni "rigenera" chiamano le stesse funzioni D8 di
tailoring in-place, non un percorso di generazione parallelo); e il **quarto verdetto
apply-via-email** di Fase 5 (`modules/tailor/run-apply-email.mjs`, D11.4). **Non recuperati**,
perché contraddicevano decisioni già in vigore: la generazione di documenti da zero (D8 l'aveva
già sostituita), il submit reale di Fase 7 (contraddice D9), e l'ingestione PDF verso un CV
canonico markdown (incompatibile con la pipeline di tailoring D8, solo `.tex`). Vedi sotto per il
dettaglio di ciascun pezzo recuperato, incluso cosa non è ancora stato riverificato dal vivo in
questa forma fusa.

**Testato end-to-end su infrastruttura Docker reale** (Postgres 17 + Redis 7, non mock): `/health`
verde, migration applicate, uno scan reale su 100 aziende ha scritto **5282 offerte** in Postgres,
una liveness check reale ha aggiornato correttamente `is_live`, la pipeline giornaliera (scheduler
BullMQ per-utente + una run reale del worker fino alla chiamata Anthropic, `401 invalid x-api-key`)
e ora anche il digest fino alla chiamata Resend reale (`validation_error — API key is invalid`) e
il flusso OAuth Google fino a un vero URL di autorizzazione `accounts.google.com` — sono tutti
verificati dal vivo. Dettagli nelle sezioni sotto.

**Aggiornamento (2026-07-25, DECISIONS.md D10): la pipeline di valutazione è stata verificata
end-to-end per la prima volta in assoluto**, non solo fino al confine della chiamata. Una chiave
Anthropic reale creata dall'utente ha autenticato correttamente (primo superamento del `401`) ma
l'account non aveva credito; passando a Gemini (`LLM_PROVIDER=gemini`, tier gratuito, nessun
provider nuovo da installare) tramite un nuovo dispatcher (`modules/evaluate/llm-client.mjs`) che
Anthropic e Gemini condividono senza che i chiamanti sappiano quale provider è attivo,
`POST /evaluate/<job-uuid>` ha prodotto un report A-G completo reale contro un job Anthropic vero e
il CV di sviluppo. Vedi `modules/evaluate` sotto e `DECISIONS.md` D10 per il dettaglio completo,
incluso un bug reale (un nome di modello Gemini apparentemente valido ma già bloccato per le nuove
chiavi API).

## Stack

- **Fastify** — server HTTP (D2)
- **PostgreSQL + Drizzle ORM** — fonte di verità multi-utente (D1)
- **Redis + BullMQ** — coda/scheduler (`modules/pipeline` + `worker.mjs` — vedi sotto)
- **Anthropic API** — provider LLM di default/produzione per la pipeline di valutazione (D4, wiring
  completo, verificato solo fino al confine della chiamata — una chiave reale autentica ma senza
  credito nell'ambiente di questa sessione). **Gemini API** — provider alternativo a tier gratuito
  per test locali senza billing (D10, `LLM_PROVIDER=gemini`), verificato end-to-end con una vera
  chiamata completa.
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

**Avvio "smart" (`npm run dev:up`, in `server/`):** orchestrata i passi 1/5/6 sopra (minus il
worker, opzionale) in un colpo solo — `scripts/dev-up.mjs` avvia l'infra Docker, il backend e
`swipe-web` in background (log in `server/.dev-logs/`, gitignored), è **idempotente** (se una
porta è già occupata la riusa invece di duplicare il processo, e avvisa se il processo che la
tiene non sembra un `node --watch` fresco — mitiga la classe di bug descritta sotto, non la
elimina: resta comunque buona norma verificare `ss -tlnp` prima di fidarsi di un test dal vivo).
**In una GitHub Codespace**, applica anche due fixup automatici scoperti da un `"failed to
fetch"` ricorrente all'avvio dell'app in browser: (1) la porta 3000 (API) di default è forwarded
come **privata** — un `fetch()` in background dalla SPA su quella porta finisce contro il
redirect di login GitHub invece che contro l'API, e il browser lo riporta come un generico
"failed to fetch" (nessun header CORS sul redirect); lo script la imposta **pubblica** via `gh
codespace ports visibility 3000:public` (la porta 5173 del frontend può restare privata: la
navigazione a pagina intera completa l'handshake OAuth di GitHub senza problemi). (2)
rigenera `swipe-web/.env.local`'s `VITE_API_URL` e aggiunge l'origin frontend forwarded a
`AUTH_TRUSTED_ORIGINS` in `server/.env`, così un nome-Codespace diverso (dopo un rebuild) non
lascia quei valori stantii puntati al Codespace sbagliato.

> **Nota Windows:** se Docker Desktop è installato in modalità "solo utente corrente" (percorso
> tipo `%LOCALAPPDATA%\Programs\DockerDesktop`), il suo `resources\bin` potrebbe non finire nel
> PATH di ogni terminale. Se `docker`/`docker compose` non vengono trovati, aggiungi quella
> cartella al PATH utente da Windows (Impostazioni → Variabili d'ambiente) o, per una singola
> sessione PowerShell: `$env:PATH = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin;$env:PATH"`.

> **Nota operativa permanente — verifica SEMPRE quale processo tiene davvero la porta prima di
> fidarti di un test dal vivo.** Un processo backend senza `--watch` (avviato con `node
> src/app.mjs`/`npm run start` invece di `npm run dev`), o un secondo `npm run dev`/`npm run worker`
> duplicato rimasto attivo da una sessione precedente, ha fatto sembrare fallita una verifica dal
> vivo (in realtà eseguita contro codice vecchio o contro un processo diverso da quello atteso) **più
> volte** in sessioni diverse di questo progetto — il caso più denso è nel piano Apollo lato
> server (D16 in `DECISIONS.md`; il ledger di lavorazione del piano è stato cancellato a fine
> piano per convenzione, la cronologia vive nei messaggi di commit `c9078b7..d1d6992`), dove è
> ricomparso 4 volte nello stesso piano, inclusa una volta in cui un implementer ha riportato
> "verificato dal vivo" con il commit del fix arrivato *dopo* l'avvio del processo che diceva di
> aver testato. Prima di fidarti di
> qualunque esito di test dal vivo: `ss -tlnp` o `lsof -i:<porta>` per vedere quale PID tiene
> davvero la porta (mai solo `ps aux`, che mostra processi vivi ma non chi ha vinto il bind), e
> `ps -p <pid> -o lstart=,cmd=` per confermare che sia un `node --watch src/app.mjs` partito dopo
> l'ultima modifica di codice — non un processo più vecchio, e non un secondo worker duplicato che
> consuma la stessa coda Redis in parallelo (trovato anche questo, almeno una volta).
>
> **`npm run db:migrate` è rotto in questo ambiente, per un motivo preesistente non legato a nessuna
> feature specifica** (scoperto nel Task 1 del piano Apollo): la migration `0004_lush_epoch`
> (`CREATE TYPE chat_role`) fallisce con "already exists" perché quel tipo esiste già nel database
> senza essere mai stato registrato in `drizzle.__drizzle_migrations` — un disallineamento storico
> tra lo stato reale del DB e la tabella di tracking di `drizzle-kit`. Ogni migration successiva
> (inclusa `0006_last_klaw.sql` di questo piano) va applicata **manualmente** via `psql`/
> `docker exec ... psql` finché qualcuno non riconcilia la tabella di tracking con la storia reale
> delle migration — non un problema del codice di `schema.mjs` o dei file di migration stessi, che
> restano corretti.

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
    ├── lib/
    │   └── headless-browser.mjs   browser Chromium headless condiviso (singleton) — vedi sotto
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
        ├── email-events/ log condiviso digest inviati + risposte classificate — vedi sotto
        ├── applications/ il tracker (Fase 8) — vedi sotto
        ├── settings/     preferenze utente (Fase 4 Settings) + scheduler reattivo — vedi sotto
        ├── analytics/    rollup funnel/spesa per l'utente (Fase 4 Analytics) — vedi sotto
        ├── apply-analysis/  classificatore auto/assistito/manuale (Fase 5) — vedi sotto
        ├── tailor/       upload + tailoring .tex in place, mai da zero (Fase 6, D8) — vedi sotto
        ├── applicant-profile/  dati form-filling mai scritti da un LLM (Fase 7) — vedi sotto
        ├── apply/        one-click apply, solo compilazione + anteprima (Fase 7, D9) — vedi sotto
        ├── chat/         chat per-application, recuperata via merge (D12/D14) — vedi sotto
        └── llm/          dispatcher multi-provider, recuperato via merge (D13/D14) — vedi sotto
```

## Moduli collegati

### `modules/scan`

Riusa `providers/_registry.mjs` (+ `providers/_http.mjs`) dalla root **senza copiarli**: carica
i 57 provider esistenti (Greenhouse, Ashby, Lever, Workday, ...) via import relativo. La lista
aziende (`portals.yml` → `tracked_companies`, con fallback su `templates/portals.example.yml`
se l'utente non ha ancora il suo) è trattata come **condivisa**, non per-utente — è una
semplificazione MVP documentata in `DECISIONS.md` (D1): ogni scan alimenta
la stessa tabella `jobs` globale, il filtro per-utente (`filter.mjs`, titoli/località/blacklist
da `search_profiles`) si applica a valle, non in fase di scan.

L'identità di un job è l'**URL** (`jobs_url_unique`), non il fingerprint: `fingerprintText()`
(da `fingerprint-core.mjs`) ritorna stringa vuota per qualsiasi JD troppo corta da shinglare —
la maggior parte dei provider restituisce solo metadata in fase di scan, non il body completo —
e un indice unico sul fingerprint sarebbe collassato sulla prima coppia di job "senza descrizione".

**Aggiornamento (D18 in `DECISIONS.md`):** Greenhouse (`?content=true`, stessa richiesta di lista)
e Ashby (`descriptionPlain`, già nella risposta) ora popolano `description` gratis, come Lever già
faceva — verificato dal vivo: uno scan reale ha portato entrambi al 100% di copertura sui job
toccati. Workday (79% della tabella `jobs`) e i provider minori restano metadata-only allo scan
per design (mai una richiesta extra per offerta qui) — il loro testo viene recuperato lazy, solo
per i candidati della pipeline, da `modules/pipeline/fetch-jd.mjs` sotto.

```bash
curl -X POST http://localhost:3000/scan
# {"entriesScanned":100,"entriesFailed":26,"jobsFound":5288,"jobsUpserted":5288,"errors":[...]}
```

Testato end-to-end contro Postgres reale in Docker: 100 aziende dal template, 74 risolte con
successo (26 fallite per motivi legittimi — es. `OpenAI` richiede `scan_method: websearch`, non
un'API pubblica; alcuni board URL del template non più validi), **5292 offerte scritte in
`jobs`** in ~20s, verificate con una query diretta su Postgres (non solo tramite la risposta
dell'API).

**Throttling per dominio (chiude il gap di "cortesia" verso gli ATS segnalato nel piano
originale):**
`run-scan.mjs` raggruppava tutte le 100 entry sotto un unico `CONCURRENCY=5` globale — un limite
che non impediva a 5 richieste concorrenti di finire tutte sullo stesso host condiviso (es. tutte
le aziende Greenhouse vivono dietro lo stesso `boards-api.greenhouse.io`) se lo scheduling ne
pescava 5 di fila dallo stesso provider. Ora le entry sono raggruppate per provider id
(`resolveProviderId()`, sincrona, nessuna chiamata di rete — un proxy pragmatico per "stesso host
condiviso" senza duplicare la logica di URL-building di ciascun provider, che resta invariata per
D3) e ogni gruppo ha il proprio `PER_PROVIDER_CONCURRENCY=3`; gruppi diversi (host diversi) girano
in parallelo tra loro. Verificato con uno scan reale sulle 100 aziende del template: stesso profilo
di errori di prima (`OpenAI`/`Retool` senza provider risolto, alcuni 404 legittimi), 5292 offerte
scritte, tempo totale più basso di prima (~20s vs ~46s) grazie al parallelismo aggiuntivo tra
provider diversi con poche entry ciascuno — effetto collaterale positivo atteso, non un regressione.

### `modules/liveness`

Riusa `liveness-api.mjs` dalla root (zero-token, verifica via API pubblica dell'ATS) come primo
gradino. **Secondo gradino ora wired:** `browser-fallback.mjs` riusa
`liveness-browser.mjs`'s `checkUrlLiveness` (pura, invariata) dietro un browser Chromium headless
gestito come singleton lazy per il processo server (`chromium.launch()` una sola volta, riusato
per ogni check successivo — un nuovo contesto/pagina per check, chiuso dopo l'uso), chiuso
nell'hook `onClose` di Fastify insieme a Postgres/Redis. Attivato solo quando il primo gradino
torna `null` (URL non riconosciuto o risposta ambigua — 429/5xx/redirect/errore di rete): un URL
ATS riconosciuto resta veloce (nessun browser coinvolto). **Solo headless:** il retry con browser
"headed" per superare le sfide anti-bot che `check-liveness.mjs` (CLI) usa non è applicabile qui
(un container server non ha un display) — una sfida anti-bot resta `uncertain` anche dopo il
fallback, stessa filosofia conservativa di sempre (mai indovinare "scaduta").

```bash
curl -X POST http://localhost:3000/liveness/<job-uuid>
# {"result":"active","code":"greenhouse_api_ok","reason":"ATS API returns the posting (live)"}
```

Verificato sia in isolamento (offerta Anthropic reale → `active`; id inventato → `expired`,
HTTP 404; URL non-ATS → `null` → `uncertain` lato wrapper) sia end-to-end: chiamata reale su un
job scritto dallo scan, con conferma diretta su Postgres che `is_live` e `liveness_checked_at`
sono stati aggiornati correttamente. **Il fallback Playwright verificato dal vivo, non solo in
isolamento:** un job reale con l'URL temporaneamente sostituito con `https://example.com` (non un
ATS riconosciuto) ha attivato il secondo gradino — `chromium.launch()` reale, navigazione reale,
risultato `expired`/`insufficient_content` corretto (una pagina senza contenuti da job posting) in
~2.7s, con `is_live` scritto `false` su Postgres, confermato con una query diretta; l'URL/stato
originali sono stati poi ripristinati. Un job con URL ATS riconosciuto (Greenhouse) nello stesso
giro è rimasto sul primo gradino (~0.3s, nessun browser coinvolto) — nessuna regressione sul
percorso veloce esistente.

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

**Colonna morta, scoperta costruendo `swipe-web/`'s vista di dettaglio (Fase 4):**
`evaluations.score_breakdown` (jsonb, "per-block A-G detail" nel commento di `schema.mjs`) è
accettata da `upsertEvaluation` ma **nessuno la valorizza mai** — `run-evaluate.mjs` non la passa
mai a `upsertEvaluation`, e `parse-summary.mjs` estrae solo i campi del trailer
`---SCORE_SUMMARY---` (company/role/score/archetype/legitimacy), non un breakdown strutturato
per blocco. È `null` su ogni riga. `swipe-web/`'s vista di dettaglio (tap-to-flip) mostra invece
`reportMarkdown` (il testo completo del report, con il trailer rimosso lato client) — vedi
`swipe-web/README.md`. Decisione da prendere in una prossima sessione backend: o si inizia a
estrarre/scrivere un breakdown strutturato per blocco, o la colonna va rimossa come peso morto.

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

**Anthropic non ancora verificato con una vera chiamata** (nessun account con credito disponibile
in questo ambiente — una chiave reale creata dall'utente ha autenticato correttamente, primo
momento in cui questo progetto ha superato il confine `401`, ma l'account non aveva credito:
`"Your credit balance is too low to access the Anthropic API"`, un problema di billing
sull'account, non di codice). Il gate di autenticazione e tutta la logica fino alla chiamata LLM
restano invece verificati end-to-end (vedi sopra), inclusa una run reale della pipeline di Fase 2
che ha raggiunto l'endpoint Anthropic vero e ricevuto `401 invalid x-api-key` (vedi `modules/pipeline`
sotto).

**Ma verificato end-to-end con Gemini (DECISIONS.md D10), la prima volta in assoluto per questo
progetto:** `LLM_PROVIDER=gemini` instrada `callModel` (vedi `modules/evaluate/llm-client.mjs`)
verso `gemini-client.mjs` invece di `anthropic-client.mjs` — stessa interfaccia, stessa logica di
imbuto economy→premium, zero modifiche a `run-evaluate.mjs`/`modules/tailor`. Con una vera
`GEMINI_API_KEY` (tier gratuito, nessuna carta di credito), `POST /evaluate/<job-uuid>` contro un
job Anthropic reale (Account Executive, Public Sector) e il CV di sviluppo reale ha prodotto un
report A-G completo, `score: 1.2`, `tier: 'economy'` (soglia premium 3.8 correttamente non
raggiunta), `costUsd: "0.000000"`. Un bug reale scoperto nel farlo: il modello `gemini-2.5-flash`
(lo stesso nome usato da `../../gemini-eval.mjs`) è **bloccato per le nuove chiavi API** (`404 —
no longer available to new users`) nonostante sia ancora elencato nel catalogo modelli — corretto
passando a `gemini-flash-latest`, l'alias mobile di Google (oggi risolve a `gemini-3.6-flash`),
deliberatamente per non ripetere questa correzione al prossimo giro di deprecazioni. Dettaglio
completo, incluse le conseguenze su `pricing.mjs`, in `DECISIONS.md` D10.

Per verificare la chiamata reale in locale (con l'uno o l'altro provider): `npm run infra:up` →
`npm run seed:dev-user` → imposta `ANTHROPIC_API_KEY` **oppure** `LLM_PROVIDER=gemini` +
`GEMINI_API_KEY` in `server/.env` → `npm run dev` → sign-in con le credenziali stampate dal seed
script → la `curl` sopra col cookie di sessione (con `jdText` nel body se il job non ha una JD
completa salvata — vedi il guardrail sopra).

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
   *qualsiasi* profilo attivo, esclusi i job già valutati per quell'utente. **Capato a
   `MAX_CANDIDATES_PER_RUN`** (default 150, più recenti prima) — trovato dal vivo: un profilo con
   un solo titolo comune ("engineer") può far match su migliaia di righe di `jobs`, e senza tetto
   `POST /pipeline/run` (il bottone "Cerca ora") girava per minuti finché il proxy di forwarding
   di Codespaces non chiudeva la connessione prima che il server rispondesse ("failed to fetch"
   lato browser, server comunque al lavoro). I candidati oltre il tetto non si perdono — nessuna
   riga in `evaluations`, quindi la prossima run li riprende.
2. **Liveness** — riusa `checkAndUpdateJobLiveness` (Fase 1); esclude solo un `expired`
   definitivo, stessa regola conservativa della liveness stessa. **Concorrente** (`mapWithConcurrency`,
   stesso pattern di `run-scan.mjs`, `LIVENESS_CONCURRENCY=10`) invece che una chiamata di rete
   alla volta — anche capata a 150, la versione sequenziale impiegava ~2 minuti; con concorrenza,
   ~20s per la stessa richiesta attraverso l'URL Codespace forwarded reale (stesso identico test
   della riproduzione del bug sopra).
3. **Fetch del JD completo, lazy** (`fetch-jd.mjs`, D18 in `DECISIONS.md`) — per un candidato non
   scaduto ancora senza `descriptionRaw`, prova prima l'endpoint JSON per-offerta di Workday
   (`fetch-jd.mjs`/`providers/workday.mjs`, economico), poi un fallback generico via browser
   headless condiviso (`fetch-jd-fallback.mjs`, capato separatamente a
   `MAX_BROWSER_JD_FETCHES_PER_RUN=30` perché è il passo lento). Se trovato, salvato in `jobs`
   (condivisa — beneficia ogni utente futuro). Vedi `modules/scan` sopra per il Livello 1
   (Greenhouse/Ashby, gratis allo scan) dello stesso lavoro.
4. **Pre-score zero-LLM** (`prescore.mjs`) — riusa `extractJdSkills`/`classifySkillGaps` da
   `../../../../jd-skill-gap.mjs` (funzioni pure esportate, non solo CLI) contro `descriptionRaw`
   e il CV canonico dell'utente; sotto `PRESCORE_MIN_MATCH_RATIO` (default 0.2, deliberatamente
   permissivo) niente chiamata LLM. Un job senza `descriptionRaw` anche dopo il passo 3 è escluso
   qui, prima ancora di arrivare al controllo di `evaluate`.
5. **Evaluate con budget** (`budget.mjs`) — prima di ogni candidato sopravvissuto, somma
   `evaluations.cost_usd` di oggi (UTC) per l'utente contro un tetto per `spend_tier`
   (`DAILY_BUDGET_USD_ECONOMY`/`STANDARD`/`PREMIUM`); superato il tetto la run si ferma — i
   candidati restanti non hanno ancora una riga in `evaluations`, quindi la run di domani li
   riprende automaticamente, gratis, senza bisogno di uno stato "in coda per domani" a parte.
   I sopravvissuti passano per `evaluateJobForUser` esistente (`modules/evaluate`, invariato) —
   l'imbuto Haiku→Sonnet vive già lì. **Anche `MAX_EVALUATIONS_PER_RUN`** (default 1, abbassato da
   5→2→1 nella stessa giornata via test dal vivo — D18 continuazione) ferma la run allo stesso
   modo, indipendente dal $ — il tetto in dollari non scatta mai con un provider BYOK a costo zero
   (Gemini free tier), trovato dal vivo con una chiave reale attivata dall'utente. Conta i
   **tentativi**, non i successi (altro bug reale trovato dal vivo: con la quota del provider
   esaurita, ogni chiamata falliva veloce e `evaluated` non saliva mai, quindi il tetto sui soli
   successi non fermava nulla).
6. Ogni chiamata a `evaluateJobForUser` è in try/catch per singolo candidato: un fallimento (JD
   insufficiente, report malformato, o in questo ambiente "nessuna `ANTHROPIC_API_KEY`") non
   deve interrompere il resto della run né far fallire il job BullMQ.

**Scheduler lifecycle:** `bootstrapSchedulers()` (`queue.mjs`) registra `global-scan` + uno
scheduler per ogni utente con `digestEnabled`, e rimuove quello degli utenti disattivati. Gira
all'avvio del worker. Non esiste ancora una route "impostazioni" che lo richiami quando un
utente cambia `digestHour`/`timezone`/`digestEnabled` (nessuna route del genere esiste in
generale, non solo per questo) — gap onesto, non risolto con polling non richiesto altrove.
`npm run resync-schedulers` (`scripts/resync-schedulers.mjs`) lo richiama a mano, utile dopo un
nuovo signup in sviluppo senza riavviare il worker.

**Rate limiting:** `Worker` limitato a `WORKER_CONCURRENCY` job paralleli (default 2), più il
throttling per-provider di `run-scan.mjs` (vedi sezione `modules/scan` sopra) per la "cortesia"
di Fase 2.2.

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
- `send-digest.mjs` — `sendDailyDigest(userId)` assembla tre fonti: `listTopEvaluations` (già in
  `modules/evaluate`, Fase 2), `listApplicationsAwaitingFollowup` (`modules/applications`, Fase 8
  — vedi sotto) e `listMatchedRepliesSince` (`modules/email-events`, ancorata a
  `getLastDigestSentAt` così niente viene mostrato due volte tra un digest e il successivo, con
  fallback a `REPLY_LOOKBACK_DAYS` se l'utente non ha mai ricevuto un digest). Skip silenzioso solo
  se **tutte e tre** sono vuote (non ha senso mandare un digest vuoto) → render → invio →
  `recordEmailEvent` (solo se l'invio è riuscito — un fallimento non scrive mai un evento falso).
  Il subject si compone dinamicamente dalle sezioni effettivamente presenti (`"3 nuove offerte · 1
  follow-up in scadenza — career-ops"`), mai un conteggio fisso a zero.
- `swipes/repo.mjs` + `routes.mjs` — `POST /swipes` (`{jobId, direction, reason?}`,
  `requireAuth`) idempotente su `(userId, jobId)`, `GET /swipes`. **Binario dal 2026-08-07 (D17
  in `DECISIONS.md`, supersede il precedente set a quattro direzioni destra/sinistra/su/salva):**
  `direction` accetta solo `'left'|'right'` (validazione zod in `routes.mjs`); l'enum Postgres
  `swipe_direction` mantiene comunque `up`/`save` come valori di tipo per le righe storiche, mai
  più scritti da un client. Route minima costruita ora perché i link one-click del digest non
  avrebbero altrimenti dove scrivere — lo swipe-stack completo resta Fase 4. **Uno swipe destra
  ora crea anche un'application tracciata** (`createApplication`, `modules/applications`) e —
  dal 2026-08-07 — **avvia automaticamente il tailoring di CV e cover letter** (D17,
  `modules/tailor/auto-trigger.mjs`, vedi la sezione `modules/tailor` sotto), centralizzato
  dentro `createSwipe` stesso —
  vedi il commento in `repo.mjs` e `DECISIONS.md` D5 per il perché (chiudeva un'inconsistenza:
  vedi sotto). Non gira mai sul percorso idempotente-di-ritorno: la direzione di uno swipe non
  cambia mai dopo il fatto, quindi se un'application andava creata lo era già, la prima volta.
  `POST /swipes` include `application` nella risposta solo quando ne è stata appena creata una.
- `swipes/actions-routes.mjs` — `GET /digest-actions/swipe?token=...`, **non** dietro
  `requireAuth` (un client di posta non ha un cookie di sessione — il token firmato È
  l'autenticazione). Torna una pagina HTML minima (è un link cliccato da un umano, non un
  consumer di API). Chiamando lo stesso `createSwipe` di sopra, **ora crea l'application
  tracciata anche da qui** — chiude l'inconsistenza scoperta durante il primo giro di sviluppo
  di `swipe-web/` (Fase 4): prima "mi interessa" dall'app e "❤️ Mi interessa" nella mail
  producevano due stati finali diversi (uno tracciava, l'altro no) perché quella logica viveva
  solo nel frontend invece che qui. `swipe-web/`'s `SwipePage.tsx` non chiama più `POST
  /applications` separatamente — si appoggia a questo comportamento server-side (vedi
  `swipe-web/README.md`).

**Verificato end-to-end in questo ambiente** contro Postgres reale: ciclo swipe completo
(create → idempotenza sul reclick → list → 401 senza auth), link firmato reale creato e
verificato (crea lo swipe **senza** cookie di sessione, un token manomesso o mancante viene
rifiutato con `400`), e — dopo aver corretto il bug reale dell'API async di `mjml` scoperto
proprio in questa verifica — `sendDailyDigest` che raggiunge l'endpoint reale di Resend e riceve
`validation_error — API key is invalid` (nessuna chiave reale in questo ambiente), sia in
isolamento sia come passo finale di una run reale della pipeline (`errors[]` cattura il
fallimento, il job resta `completed`). `GET /email-events` conferma nessun evento scritto quando
l'invio fallisce.

**Centralizzazione swipe→application, verificata end-to-end contro Postgres reale su entrambi i
percorsi:** `POST /swipes` con `direction: "right"` su un job reale ha creato lo swipe **e**
un'application (`status: "evaluated"`), con la riga `application` inclusa nella risposta; un
token firmato reale per un secondo job, consumato via `GET /digest-actions/swipe?token=...`
(stesso percorso di un click reale nella mail), ha creato l'application anche da lì, senza
cookie di sessione — provando che i due client ora condividono lo stesso comportamento invece
di doverlo replicare ciascuno per conto proprio; uno swipe `direction: "left"` su un terzo job
non ha creato nulla in `applications`, confermando che il comportamento resta condizionato alla
direzione come previsto.

**Contenuti Fase 8 (follow-up + risposte), verificati separatamente contro Postgres reale:**
un'application reale portata a `applied` con `appliedAt` retrodatato di 10 giorni è stata
correttamente restituita da `listApplicationsAwaitingFollowup`; una riga `email_events` inserita a
mano con `application_id` valorizzato è stata correttamente restituita da
`listMatchedRepliesSince`; `renderDigestHtml` con entrambi i contenuti ha prodotto le sezioni
"Follow-up in scadenza" e "Risposte ricevute" con azienda/ruolo/classificazione corretti;
`sendDailyDigest` chiamato direttamente su questi dati ha raggiunto lo stesso confine reale di
Resend (`validation_error — API key is invalid`) di prima — la nuova composizione a tre fonti non
ha introdotto un percorso diverso da quello già verificato.

### `modules/gmail` (+ `socialProviders.google` in `auth.mjs`) — Fase 3b (opzionale)

Ingestione e classificazione delle risposte recruiter via Gmail, riusando `classifyReply(cand)`
da `../../../../reply-matcher.mjs` (funzione pura, `cand = {from, subject, body_snippet, signal}`,
zero I/O su file — confermato leggendo il sorgente, non assunto).

**Ora abbina anche le risposte a un'application tracciata**, sfruttando `modules/applications`
(Fase 8, vedi sotto): `ingest.mjs` carica `listApplicationsWithJobs(userId)` e passa
`{num, company, role, notes}` per ciascuna al matcher `matchCandidates(candidates, apps,
followups)` — la stessa funzione che il CLI usa in `reply-watch.mjs`, riusata pari pari da
`../../../../reply-matcher.mjs` — con `num` valorizzato all'uuid reale dell'application, così un
match torna direttamente scrivibile in `email_events.applicationId` senza un secondo lookup.
`followups` resta `[]`: questo server non ha un equivalente di `data/follow-ups.md`, quindi il
segnale "dominio del contatto" di `getAppDomains()` non scatta mai — i segnali su nome azienda,
titolo ruolo e dominio-aziendale-indovinato restano attivi. `application_num` è `null` quando
`matchCandidates` giudica il match ambiguo o assente: questo modulo non aggiunge una soglia più
severa sopra quella decisione, la eredita così com'è.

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
messaggi Gmail resta non verificabile finché l'utente non fa il proprio setup OAuth Google Cloud —
stesso limite di prima, non aggravato dal matching: il **matching stesso** è stato verificato dal
vivo contro Postgres reale con un'application tracciata reale (company "Anthropic", ruolo reale
dallo scan) e un candidato email fabbricato (`from: recruiting@anthropic.com`, oggetto e corpo
plausibili) — `matchCandidates` ha restituito `confidence: "high"` con l'uuid corretto
dell'application come `application_num`, e `classifyReply` sullo stesso candidato ha classificato
correttamente `"Interview"`. Solo il *fetch* reale da Gmail resta dietro il confine OAuth non
raggiungibile qui — la logica che lo consuma è verificata.

### `modules/applications` — Fase 8

Il tracker: l'equivalente per-utente di `data/applications.md`, CRUD completo su `applications`
(`POST`/`GET`/`GET :id`/`PATCH :id`/`DELETE :id`), protetto da `requireAuth`, ogni query scoperta
su `(id, userId)` insieme come `search-profiles` — un'application di un altro utente dà **404**,
identico a un id inesistente.

- **Create idempotente, non un errore di duplicato:** un secondo `POST` con lo stesso `jobId`
  per lo stesso utente non inserisce una riga duplicata (bloccato da
  `applications_user_job_unique`) — ritorna la riga esistente con `200` invece di un `409`,
  stesso pattern di `swipes/repo.mjs` e diretta applicazione della regola già scritta in
  AGENTS.md: *"NEVER create new entries in applications.md if company+role already exists —
  update the existing entry."*
- **`jobId` deve esistere:** verificato con `getJobById` (`modules/scan/jobs-repo.mjs`, invariato)
  prima dell'insert — `404` altrimenti, stesso stile di errore di `modules/evaluate`.
- **Nessuna macchina a stati sulle transizioni:** `set-status.mjs` (il CLI) valida solo che lo
  stato sia uno di quelli canonici in `templates/states.yml` — non impedisce alcuna transizione
  specifica. Questa API non inventa un vincolo più stretto di quello che il CLI ha mai imposto.
- **`appliedAt` si auto-stampa** quando una `PATCH` fa transitare `status` **verso** `'applied'`
  (non su una riconferma dello stesso stato) e il chiamante non l'ha passato esplicitamente — e la
  risposta include `followupSeedCandidate: true` esattamente in quel caso, stesso nome/stesso
  hook-point del commento in `set-status.mjs` ("the hook point for seeding data/follow-ups.md").
  Non c'è ancora nulla che consumi quel segnale (`followup-cadence.mjs` non è stato portato nel
  server) — è un gancio onesto, non una funzionalità completa.
- **`GET /` e `GET /:id` tornano `{application, job}`, non la riga nuda:** una vista tracker non ha
  uso per un `jobId` senza il job a cui punta (company/title/url) — stesso motivo di
  `listApplicationsWithJobs` in `modules/gmail`. `POST`/`PATCH`/`DELETE` restano sulla riga piatta
  (agiscono sull'application stessa, non su una vista di lettura) — un command result e un read
  model non devono avere per forza la stessa forma.
- **Ora includono anche `applyAnalysis`** (Fase 5, `modules/apply-analysis`): un LEFT JOIN
  leggero (solo `mode`/`atsVendor`/`hasCaptcha`/`requiresLogin`, non l'intero `formInventory` —
  quello resta dietro `GET /apply-analysis/:jobId`'s dettaglio on-demand), `null` quando nessuna
  analisi esiste ancora per quel job. **Un dettaglio di implementazione non ovvio:** un LEFT JOIN
  senza corrispondenza torna comunque una riga con ogni campo della proiezione a `null`, non
  l'assenza della chiave — `getApplicationWithJob`/`listApplicationsWithJobs` collassano
  esplicitamente quel caso a un vero `applyAnalysis: null` (controllando `mode === null`), così il
  client fa un controllo verità semplice invece di dover sapere che "tutti i campi null" significa
  "nessuna riga".

```bash
curl -b session.txt -X POST http://localhost:3000/applications \
  -H 'content-type: application/json' -d '{"jobId": "<job-uuid>"}'
# 201 la prima volta, 200 (stessa riga) su un secondo POST con lo stesso jobId — riga piatta

curl -b session.txt -X PATCH http://localhost:3000/applications/<id> \
  -H 'content-type: application/json' -d '{"status": "applied", "via": "Hays"}'
# appliedAt stampato automaticamente + "followupSeedCandidate": true nella risposta — riga piatta

curl -b session.txt "http://localhost:3000/applications?status=applied"   # [{application, job}, ...]
curl -b session.txt http://localhost:3000/applications/<id>               # {application, job}
curl -b session.txt -X DELETE http://localhost:3000/applications/<id>
```

**Verificato end-to-end in questo ambiente** contro Postgres reale: create → create idempotente
(200, stessa riga) → get (`{application, job}`) → patch a `applied` (appliedAt auto-stampato +
`followupSeedCandidate` solo sulla transizione reale, non su una riconferma) → filtro `?status=`
→ validazione (`400` su uno stato non canonico nel filtro, `400` su un campo sconosciuto nel body
via `.strict()`, `404` su un `jobId` inventato in create) → isolamento cross-utente con due utenti
reali (get dell'altro utente → `404`, lista del secondo utente vuota) → delete → `404` dopo il
delete.

**I due consumer che questa API sblocca sono ora collegati:** il digest (`modules/mail`) include
contenuti "follow-up in scadenza" via `listApplicationsAwaitingFollowup` e "risposte ricevute" via
`listMatchedRepliesSince` (vedi sezione `modules/mail` sopra), e `modules/gmail`'s `ingest.mjs`
abbina le risposte classificate a una riga qui tramite `listApplicationsWithJobs` +
`matchCandidates` (vedi sezione `modules/gmail` sopra) invece di lasciare `applicationId` sempre
`null`.

**Semplificazione dichiarata:** `listApplicationsAwaitingFollowup` non è un porting di
`followup-cadence.mjs` — quello script CLI ricorda anche *quanti* follow-up sono già stati mandati
(via `data/follow-ups.md`) per distinguere un primo sollecito da uno successivo; questo schema non
ha ancora una tabella di storico follow-up, quindi ogni chiamata rispunta la stessa application
"in scadenza" finché lo stato non cambia, senza ricordare cosa è già stato suggerito. Una
"variazioni di stato" vera e propria (un feed di transizioni di stato, non solo di risposte) resta
fuori: senza una tabella di audit sulle transizioni, distinguere "lo stato è cambiato" da "è stata
solo modificata una nota" non è affidabile — si è scelto di non inventare un segnale che rischia
di fuorviare, stessa filosofia conservativa di liveness/evaluate in questo progetto.

### `modules/settings` — Fase 4 (Settings screen)

`GET`/`PATCH /me` — le preferenze pipeline/digest dell'utente autenticato (`timezone`,
`spendTier`, `digestHour`, `digestEnabled`; non l'identità account, che resta sulla superficie
propria di better-auth). Chiude anche il gap "route impostazioni reattiva" segnalato nella
sezione `modules/pipeline` sopra: una `PATCH` che tocca `timezone`/`digestHour`/`digestEnabled`
richiama subito `upsertUserScheduler`/`removeUserScheduler` (`pipeline/queue.mjs`, invariate) —
niente più riavvio del worker né `resync-schedulers.mjs` a mano per vedere l'effetto.

```bash
curl -b session.txt http://localhost:3000/me
curl -b session.txt -X PATCH http://localhost:3000/me -H 'content-type: application/json' \
  -d '{"digestHour": 14, "timezone": "Europe/Rome"}'
```

**Verificato end-to-end in questo ambiente** contro Postgres + Redis reali: una `PATCH` con
`digestHour`/`timezone` nuovi ha aggiornato immediatamente lo scheduler BullMQ dell'utente
(`queue.getJobSchedulers()` mostra `tz`/`pattern` nuovi subito dopo la chiamata, senza riavviare
il worker); `digestEnabled: false` rimuove lo scheduler dello stesso utente, verificato con la
stessa ispezione diretta della coda.

### `modules/analytics` — Fase 4 (Analytics screen)

`GET /analytics/summary` — il rollup per l'utente autenticato che alimenta la schermata
Analytics di `swipe-web/`: application per stato, swipe per direzione, totale/score medio/costo
per tier delle evaluations. Non un porting di `stats.mjs`/`analyze-patterns.mjs` (quelli leggono
`data/applications.md` + `reports/*.md`), un'aggregazione nuova sulle stesse tabelle già viste da
`modules/applications`/`modules/swipes`/`modules/evaluate` — tre query `GROUP BY` indipendenti
invece di un unico join, perché application/evaluation/swipe non condividono una chiave di join
naturale che non moltiplichi le righe.

**Verificato end-to-end in questo ambiente** contro Postgres reale, con dati veri (non
placeholder): 6 evaluations seminate su job reali dallo scan da 5282 offerte, swipe reali in ogni
direzione, application reali portate a `applied`/`interview` — `GET /analytics/summary` ha
restituito i conteggi corretti per ciascuna delle tre aggregazioni, confermati anche visivamente
nella UI (vedi `swipe-web/README.md`).

### `modules/swipes/insights.mjs` — il segnale del feedback loop (Fase 4.3)

`GET /swipes/insights` (in `modules/swipes/routes.mjs`) guarda gli ultimi scarti "motivati"
dell'utente (uno `swipes.reason` opzionale, chiesto "ogni tanto" dal client — vedi
`swipe-web/README.md`) e, solo quando un motivo è sia frequente (≥3) sia dominante (≥50% del
campione), propone un'unica azione concreta: per `location` → impostare `remotePolicy: 'remote'`
sul profilo di ricerca attivo; per `company` (con ≥2 ripetizioni della STESSA azienda, non solo
dello stesso motivo) → aggiungerla a `companyBlacklist`. Per `salary`/`seniority` non propone un
valore — nessuna soglia numerica o titolo alternativo è deducibile dal solo conteggio degli
scarti, quindi il messaggio rimanda alle Impostazioni invece di indovinare. Non tocca mai
`search_profiles` da solo: la scrittura resta un `PATCH` esplicito fatto dal client dopo che
l'utente preme "Applica" (`swipe-web/`'s `FeedbackBanner.tsx`).

**Un bug reale scoperto e corretto durante la verifica dal vivo:** la primissima versione
calcolava il suggerimento solo dallo storico degli swipe, senza controllare lo stato attuale del
profilo — così un suggerimento già applicato (es. "escludi on-site") continuava a ripresentarsi a
ogni reload, perché lo storico degli scarti che lo generava non spariva. Corretto verificando il
profilo attivo dell'utente prima di restituire un suggerimento: se `remotePolicy` è già `'remote'`
il motivo `location` non riappare, se l'azienda è già in blacklist il motivo `company` non riappare.

**Verificato end-to-end in questo ambiente** contro Postgres reale: 3 scarti reali con
`reason: 'location'` su job reali hanno prodotto il suggerimento atteso; cliccando "Applica" nella
UI reale (Playwright) il profilo attivo dell'utente ha ricevuto `remotePolicy: 'remote'` (
confermato con una query diretta su Postgres, non solo tramite la risposta dell'API); dopo quel
cambiamento lo stesso endpoint, richiamato di nuovo, è tornato correttamente `{"hasSuggestion":
false}` invece di riproporre lo stesso suggerimento — la correzione del bug sopra, non solo la
prima versione.

### `lib/headless-browser.mjs` — singleton Chromium condiviso

Un solo browser Chromium headless lazy-singleton per l'intero processo server, condiviso da
`modules/liveness/browser-fallback.mjs` (Fase 1) e `modules/apply-analysis/form-inspector.mjs`
(Fase 5 — vedi sotto), così due controlli Playwright indipendenti non aprono ciascuno il proprio
processo browser.

**Bug reale scoperto e corretto durante la verifica dal vivo di Fase 5:** la prima versione
cachava per sempre il browser risolto da `chromium.launch()`, senza mai controllare che fosse
ancora vivo — sotto pressione di memoria (ambiente con poca RAM libera) il processo Chromium
sottostante può morire da solo tra una chiamata e l'altra, e ogni chiamata successiva falliva con
`TargetClosedError` ("Target page, context or browser has been closed") invece di recuperare.
Corretto controllando `browser.isConnected()` prima di riusare l'istanza cachata e rilanciando se
risulta morta — verificato dal vivo: dopo il fix, due chiamate reali successive a
`modules/apply-analysis` (vedi sotto) sullo stesso processo hanno funzionato correttamente dove
prima fallivano entrambe.

### `modules/apply-analysis` — Fase 5 (classificatore auto/assistito/manuale)

Per ogni offerta con un like, risponde: *"posso applicare io con un click, o serve l'umano?"*
(`apply_analyses`, per-JOB non per-utente — la struttura del form è una proprietà del job/ATS,
identica per ogni utente che potrebbe candidarsi, a differenza di evaluations/swipes/applications).

**Livello 1 — euristica per-vendor, zero-costo** (`vendor-heuristic.mjs`): nessuna chiamata di
rete, decide solo da `jobs.provider` + `jobs.url`. Deliberatamente conservativa: asserisce un
verdetto definitivo solo per i casi il piano stesso indicava con sicurezza —
`workday` → `manual` (multi-step, account quasi sempre richiesto) e qualsiasi URL che contenga
`linkedin.com` → `manual` (mai gestire le credenziali dell'utente lato server, rischio ban
account). Per `greenhouse`/`ashby`/`lever` **non asserisce mai `auto` da sola** — anche un form
Greenhouse standard ha quasi sempre domande aperte custom (confermato dal vivo, vedi sotto), quindi
il vendor da solo non basta a dire "zero tocco umano": questi casi passano sempre al Livello 2.
Ogni altro provider sconosciuto passa anch'esso al Livello 2.

**Livello 2 — ispezione Playwright del form reale** (`form-inspector.mjs`), attivato solo quando
il Livello 1 non ha un verdetto definitivo. **Progettato sulla base di pagine reali ispezionate dal
vivo, non per assunzione:**
- Un job Greenhouse reale (Anthropic) ha il form **inline** sulla pagina dell'offerta stessa: 26
  campi, 3 `<textarea>` di domande aperte (una letteralmente "Why Anthropic?"), nessun campo
  password.
- Un job Lever reale (Palantir) ha **zero campi** sulla pagina dell'offerta — il form vero vive
  solo su un URL `/apply` separato, raggiunto tramite un link "APPLY". Da lì: 76 campi, 2
  `<textarea>`, nessuna password.

Questo ha guidato due scelte di design: un **singolo hop** "segui il link Apply se questa pagina
non ha campi" (mai una catena di redirect/hop multipli), e il **conteggio di `<textarea>`** come
segnale concreto di "domande aperte custom" (il trigger ASSISTITO del piano: *"richiede
generazione + revisione umana"*) invece di provare a indovinare l'intento dai nomi/id dei campi —
molti campi Greenhouse sono `<input>` senza `name`/`id` riconoscibile (dropdown custom-renderizzati
dietro JS), confermato dal vivo: una mappatura affidabile campo-per-campo resta lavoro futuro
documentato (il piano stesso lo definisce "manutenzione continua... non sottovalutarla"), non
finto qui.

**Un bug reale scoperto e corretto durante la verifica dal vivo, non ipotetico:** la prima versione
trattava QUALSIASI iframe recaptcha/hcaptcha come una sfida interattiva bloccante — il che
forzava sia il job Greenhouse SIA quello Lever reali a `manual`, ma utenti reali si candidano a
entrambi ogni giorno senza risolvere nulla. Verificato ispezionando l'iframe reale sulla pagina
Greenhouse: il suo `src` conteneva letteralmente `size=invisible` (la variante invisibile
enterprise di Google reCAPTCHA, che punteggia in background senza mostrare nulla da risolvere) più
un elemento `.grecaptcha-badge`. Corretto distinguendo questa variante invisibile (→
`captchaSignal: 'badge_only'`, non bloccante) da una sfida realmente interattiva. **Verificato che
la distinzione sia corretta su ENTRAMBI i lati:** dopo il fix, il job Greenhouse è tornato
`assisted` (corretto — nessun blocco reale); il job Lever è rimasto `manual`, e ispezionando il suo
iframe reale si è confermato che è **genuinamente diverso**: hCaptcha con
`title: "Widget containing checkbox for hCaptcha security challenge"` — una sfida interattiva vera,
non un falso positivo. Il classificatore distingue correttamente i due casi reali, non solo per
fortuna.

**Combinazione finale** (`classify.mjs`): `hasCaptcha` (solo `interactive_challenge`, mai
`badge_only`) o `requiresLogin` → `manual` (mai automatizzare CAPTCHA-solving o login wall, regola
esplicita del piano); altrimenti `openQuestionCount > 0` → `assisted`; altrimenti nessun campo
trovato (nemmeno dopo l'hop) → controlla un segnale email (vedi sotto, D11.4 — recuperato via
merge, D14) → `email` se trovato, altrimenti `manual` conservativo; altrimenti **`multiStep` →
`assisted`** (vedi sotto); altrimenti → `auto`. **Se l'ispezione stessa fallisce** (browser non
disponibile, errore di navigazione) → **sempre `assisted`, mai un errore silenzioso** —
applicazione letterale della regola F5.4 del piano originale: *"se la mappatura fallisce → degrada
da AUTO ad ASSISTITO, mai errore silenzioso."*

**Rilevamento multi-step (F5.4's "resta da fare", chiuso in questa sessione):** un'ispezione a
singola pagina non vede i campi degli step successivi al primo, quindi un form multi-step rischia
di sembrare "piccolo e pulito" e ottenere `auto` a torto. `inspectCurrentPage` ora cerca segnali di
struttura a step **senza cliccare "Next"** (cliccare avanzerebbe un vero form di terze parti prima
che il gate esplicito di Fase 7 si applichi, e rischierebbe effetti collaterali di validazione/
analytics su una pagina che dovremmo solo ispezionare): testo "Step N of M", un elemento
`[role="progressbar"]`/`[aria-current="step"]`/`.stepper`, oppure un bottone "Next"/"Continue"
presente senza alcun bottone "Submit"/"Apply" visibile sulla pagina corrente. Quando rilevato,
`classify.mjs` degrada un verdetto altrimenti `auto` ad `assisted` — mai `manual`: un form
multi-step senza login wall né CAPTCHA resta qualcosa che l'utente può rivedere step-per-step,
esattamente la definizione di ASSISTITO del piano.

**Verificato dal vivo (2026-07-25), non solo per costruzione:**
- Un vero form Workday multi-step (Applied Materials, `amat.wd1.myworkdayjobs.com/.../apply/applyManually`)
  mostra letteralmente "current step 1 of 7 ... step 7 of 7" nel testo della pagina —
  `stepTextMatch` risulta `true`. (Questo caso specifico è comunque già `manual` per il login wall —
  `hasPassword`/account wall reali sulla stessa pagina — quindi il segnale multi-step qui è
  ridondante ma confermato corretto, non un falso positivo dovuto a coincidenza.)
- Lo stesso identico controllo su un vero posting Greenhouse single-page (Anthropic,
  `job-boards.greenhouse.io/anthropic/jobs/5186067008`) risulta `false` su tutti e tre i segnali —
  nessun falso positivo sulla forma "buona" già nota.

**Copertura euristica di Livello 1 estesa (F5.4's altro "resta da fare"):** `successfactors`
aggiunto a `MANUAL_FORCED_PROVIDERS`, verificato dal vivo (`career4.successfactors.com`) — la
pagina di un requisition reale (Montefiore) è un vero login wall (`input[type=password]` +
"Create an account to apply for our career opportunities") prima di qualunque form specifico
dell'offerta, stessa forma di evidenza già raccolta per Workday. Altri candidati noti nel settore
per lo stesso pattern (`csod`/Cornerstone, `oraclecloud`/Oracle Recruiting Cloud, `avature`,
`radancy`, `jibeapply`) **non sono stati aggiunti**: un tentativo di trovare un posting live per
`csod` in questo ambiente è finito su un requisition scaduto (pagina vuota), quindi restano
`unknown` (→ Livello 2) finché non c'è la stessa evidenza diretta — mai un'aggiunta per reputazione
di settore senza verifica, stessa regola già seguita per gli altri vendor di questo file.
`workable` è stato ispezionato dal vivo per validare che la logica del Livello 2 generalizzi oltre
i 3 vendor originali (form single-page standard, 7 campi reali, 1 `<textarea>`, nessuna password,
nessun segnale multi-step — si comporterebbe correttamente come `assisted`), ma **non è stato
aggiunto a nessun insieme**: non esiste un `providers/workable.mjs` in questo fork, quindi
`jobs.provider` non può mai valere `'workable'` — l'euristica per-vendor lavora solo sui provider
che `scan.mjs` conosce davvero.

**Blind spot scoperto dal vivo, documentato non aggirato:** un vero posting SmartRecruiters
("Easy Apply", `jobs.smartrecruiters.com`) rende i campi reali dentro web component custom
(`spl-input`, `spl-textarea`, `spl-dropzone`...) ciascuno col proprio shadow root — invisibili a
`document.querySelectorAll` da fuori. `form-inspector.mjs` oggi vede `totalFieldCount: 0` su
quella pagina e degrada correttamente a `manual` per la via già esistente ("nessun campo trovato"),
ma per il motivo sbagliato (campi invisibili, non complessità reale). Non risolto con
un'override per-vendor: quello bloccherebbe silenziosamente un futuro miglioramento (attraversare
gli shadow root aperti) dal far scattare mai per questo vendor. Commento e dettaglio in
`form-inspector.mjs`.

**Quarto verdetto — `email` (D11.4, recuperato via merge — D14 — da D7.4 sul branch isolato):**
quando non c'è nessun form online, un job può comunque avere un canale di candidatura reale via
email. Rilevato a due livelli, controllati solo quando si è già nel ramo "nessun campo trovato"
(per non confondere un contatto recruiter secondario con il vero canale): (1) **primario** — un
link DOM `a[href^="mailto:"]` sulla pagina ispezionata (`form-inspector.mjs`'s `mailtoAddress`, il
segnale più affidabile perché è un elemento cliccabile reale, non solo testo); (2) **fallback** —
un indirizzo email trovato nella JD stessa vicino a una parola chiave di candidatura
(`classify.mjs`'s `findApplyEmailInJd`, es. "send your CV to..."). L'indirizzo rilevato è salvato
in `formInventory.applyEmail` (non una colonna a sé — riusa il campo jsonb già esistente per
l'evidenza grezza). `apply_analyses.mode` è un enum Postgres esteso con una migration
one-value-add (zero perdita dati) da `'auto'|'assisted'|'manual'` a includere `'email'`. Combinato
col rilevamento multi-step già esistente su questa linea senza conflitto reale (due `else if` sullo
stesso ramo "zero campi"), verificato solo con `tsc -b`/`oxlint`/`node --check` dopo il merge, non
riverificato dal vivo in questa forma combinata.

```bash
curl -b session.txt -X POST http://localhost:3000/apply-analysis/<job-uuid>
curl -b session.txt http://localhost:3000/apply-analysis/<job-uuid>   # legge il verdetto cachato
```

**Verificato end-to-end in questo ambiente contro Postgres reale e pagine reali (non mock):** tre
casi distinti, tutti con esito verificato manualmente contro la pagina reale prima di fidarsi del
risultato dell'API — Greenhouse reale (Anthropic) → `assisted`, `openQuestionCount: 3`,
`captchaSignal: 'badge_only'`; Lever reale (Palantir) → `manual`, `hasCaptcha: true` (hCaptcha
interattivo reale, confermato); Workday (euristica pura, nessun browser coinvolto) → `manual`
istantaneo; un URL `linkedin.com` fittizio → `manual` istantaneo. Righe scritte in `apply_analyses`
confermate con una query diretta su Postgres (2 righe, non solo tramite la risposta dell'API).

**Verdetto `email` verificato end-to-end** (D11.4): con un job reale temporaneamente classificato
`email` + un indirizzo destinatario fittizio in `formInventory.applyEmail`, l'intera pipeline a
valle (bozza mail, vedi `modules/tailor` sotto) ha funzionato correttamente; il rilevamento
`mailtoAddress` stesso è stato confermato **su una pagina reale** (una nuova ispezione Playwright
dal vivo del job Anthropic/Greenhouse ha correttamente restituito `mailtoAddress: null`, coerente
con un form Greenhouse che non usa mai email come canale). **Incidente durante questa verifica,
corretto sul momento:** un `UPDATE` diretto su Postgres per simulare temporaneamente la
classificazione `email` di un job aveva sovrascritto una riga reale preesistente senza salvarne
prima lo stato — individuato subito e risolto **rieseguendo il classificatore reale** invece di
lasciare il dato mancante, vedi D11.4 in `DECISIONS.md` per il dettaglio completo (incluso un
secondo incidente operativo nello stesso giro: un processo `--watch` che aveva smesso di
riavviarsi da solo).

### `modules/apply-analysis/trigger.mjs` — collegamento al flusso swipe

`triggerApplyAnalysis(jobId)`, chiamato da `swipes/repo.mjs`'s `createSwipe` su ogni swipe destra
(stesso punto in cui viene già creata l'application) — **fire-and-forget, mai atteso**:
un'ispezione Playwright reale ha impiegato 3-7s in questa sessione, troppo lento per bloccare la
risposta di uno swipe. Salta il lavoro se un'analisi esiste già per quel job (`apply_analyses` è
per-JOB — se un utente l'ha già innescata, un secondo utente che fa like sullo stesso job non deve
ripetere il passaggio Playwright).

**Verificato end-to-end dal vivo, incluso un bug reale trovato mentre lo si verificava:** un primo
giro di test ha mostrato `apply_analyses` invariato dopo uno swipe destra reale — investigando, un
**processo server rimasto attivo da una sessione precedente** (avviato prima di questo wiring)
stava ancora rispondendo su `:3000`, mascherando il nuovo codice. Dopo aver terminato tutti i
processi stray e riavviato pulito: uno swipe destra reale su un job mai analizzato ha risposto in
34ms (fire-and-forget confermato, non bloccante) e **l'analisi è comparsa in `apply_analyses` circa
5s dopo**, verificata con `GET /apply-analysis/:jobId` — corretta (`assisted`, coerente col Livello
2 su quello stesso job Greenhouse). Promemoria operativo per sessioni future: un `node --watch`
lasciato attivo da prima non garantisce di essere il processo che risponde su una porta — verificare
sempre `ps aux`/`lsof -i :PORT` prima di fidarsi che un riavvio abbia avuto effetto.

**Limiti onesti, non silenziosi:**
- **Rilevamento multi-step non implementato.** Distinguere un form a step singolo da uno
  multi-pagina richiederebbe interazione reale (cliccare "Next" e osservare cosa succede), fuori
  scope per un'ispezione statica — vedi il commento in `form-inspector.mjs`. Non è finto con un
  segnale indovinato.
- **`submitButtonLabels` include rumore da banner cookie** ("Accept"/"Deny" del consenso cookie
  sulla pagina Lever, non pulsanti del form) — utile solo come inventario grezzo per debug, non un
  segnale affidabile da solo.
- **Mappatura campo→profilo non costruita.** Questo modulo produce un inventario (conteggi per
  tipo, presenza di domande aperte, login wall, captcha), non un vero autofill — quello resta Fase
  6/7, e il piano stesso avverte che è "il cuore di prodotti interi... non sottovalutarla."
- **Copertura provider limitata.** Solo `workday`/`linkedin` hanno un'euristica di Livello 1
  esplicita; gli altri 55 provider di `providers/` passano tutti al Livello 2 (corretto per
  sicurezza, ma significa un'ispezione Playwright anche per provider che potrebbero avere
  un'euristica altrettanto affidabile — non ancora scoperta/documentata).

### `modules/tailor` — Fase 6, rifatta: upload + tailoring in place (mai da zero)

**Il sistema non genera mai un CV o una cover letter da zero** (D8 in `DECISIONS.md` — una prima
versione che generava tutto via LLM da un CV canonico in markdown è stata costruita e poi rimossa
nella stessa sessione, prima di essere mai committata, su richiesta esplicita e non negoziabile
dell'utente). L'utente carica **il proprio file `.tex` già scritto** una volta come documento
canonico; ogni application lo tailorizza **in place**, patchando solo le sezioni di prosa estratte
— mai preambolo, macro, o struttura. Riusa **esattamente** la meccanica che la CLI usa già per
`modes/latex-tex.md`/`modes/cover-letter-tex.md` (`lib/latex-content.mjs`,
`lib/letter-content.mjs`), non una reinvenzione — vedi D8 per il perché (anche del perché solo
LaTeX, non HTML, e perché la cover letter è un bundle a 3 file, non un file singolo).

**`auto-trigger.mjs` (D17, 2026-08-07):** un swipe destra ("mi interessa") ora avvia
automaticamente sia `tailorCvForApplication` sia `tailorCoverLetterForApplication` — le stesse
funzioni di sotto, nessuna logica duplicata — fire-and-forget (mai atteso dal chiamante,
`swipes/repo.mjs`'s `createSwipe`), in parallelo e indipendentemente l'uno dall'altro (un
documento canonico mancante non blocca l'altro). Ogni successo aggiunge un messaggio di conferma
nella chat dell'application (`modules/chat`); ogni fallimento (incluso il caso comune "nessun
documento canonico ancora caricato" al primo swipe di un utente nuovo) viene solo loggato, mai
un errore che rompe lo swipe. Sovrascrive esplicitamente D9 ("sempre un'azione deliberata") su
richiesta diretta dell'utente — vedi D17 in `DECISIONS.md` per il ragionamento completo e la nota
di costo (nessun tetto di spesa dedicato a questo trigger). I bottoni manuali "Tailor CV"/"Tailor
Cover letter" del Tracker restano invariati, come fallback o per un secondo giro dopo un
aggiornamento del profilo.

Verificato dal vivo contro Postgres reale in due scenari: un job con JD insufficiente ha prodotto
un `InsufficientJdError` catturato e loggato per entrambi i documenti, senza rompere lo swipe
(`POST /swipes` risponde comunque `201` in ~100ms); un job con JD abbastanza lunga ha fatto
raggiungere a entrambe le chiamate il vero confine Anthropic (`401 invalid x-api-key`), lo stesso
standard di ogni altro modulo LLM di questo progetto.

#### CV (`run-cv-tailor.mjs`)

**Upload** (`uploadCanonicalCv`): valida il layout con `detectFamily` (invariata, da
`lib/latex-content.mjs`) — solo le stesse tre famiglie che la CLI supporta (`resumeSubheading`,
`tabularx-itemize`, `luxsleekCV`); qualsiasi altro layout è rifiutato con lo stesso
`UNSUPPORTED_HINT` della CLI, non accettato e gestito male più avanti. Salvato in `documents`
(kind='cv', format='latex', `applicationId` nullo, `content` = il `.tex` grezzo).

**Tailoring** (`tailorCvForApplication`): `getApplication`/`getJobById` (stesso guard "JD troppo
corta (< 200 caratteri) → 422" di sempre) → carica il canonico → `extractSlots` (invariata) estrae
i soli span di prosa modificabili (bullet `\resumeItem`, valori skill) → un prompt
(`latex-cv-prompt.mjs`) chiede al modello premium un array JSON di patch **per slot**, mostrandogli
la lunghezza originale di ciascuno → **budget di sicurezza grafica ±5 caratteri per slot**, stesso
vincolo (e stessa tolleranza) di `patch-latex-content.mjs`.

**Tre bug reali trovati testando output reali dell'utente (D19 in `DECISIONS.md`):** (1) uno slot
può già contenere un comando LaTeX come `\textit{Master Thesis:}` come propria etichetta — il
prompt ora istruisce esplicitamente il modello a riprodurlo carattere per carattere e a raddoppiare
ogni backslash nella risposta JSON (senza, `\t` in JSON valido decodifica a un carattere TAB, non
ai due caratteri "\t", corrompendo silenziosamente l'etichetta — osservato in 3 varianti diverse su
5 tentativi reali). (2) `generate-latex.mjs` ora ritenta con l'altro motore LaTeX se quello scelto
crasha a runtime (Tectonic 0.16.9 crasha in modo riproducibile — `SIGABRT`, non solo un errore di
compilazione — su documenti che usano `fontawesome5`, mentre `pdflatex` compila lo stesso contenuto
senza problemi; prima solo un binario **mancante** attivava il fallback). (3) nuovo
`getCanonicalPageCount()`: il budget ±5 caratteri limita ogni singola patch ma non la lunghezza
totale del documento, quindi il CV può comunque traboccare su una pagina extra quasi vuota anche
con ogni patch nel budget — il risultato del compile ora include un `pageCountWarning` onesto
quando il CV tailorizzato ha più pagine del canonico stesso (confrontato dal vivo, mai un numero
fisso assunto).

**Retry automatico sul budget, non più un `422` secco (chiude il gap segnalato nella sessione
precedente):** se una o più patch escono dal budget, `tailorCvForApplication` non fallisce più
subito — chiede al modello premium di **riprovare solo gli slot in violazione** (fino a
`MAX_BUDGET_RETRIES=2` round, `latex-cv-prompt.mjs`'s `buildCvPatchRetryPrompt`, un prompt
focalizzato che mostra solo gli slot da correggere più la lunghezza del tentativo rifiutato), con
un'uscita sempre disponibile: il prompt dice esplicitamente che restituire il testo **invariato**
è una risposta valida, quindi uno slot che il modello non riesce a migliorare entro budget si
risolve già al primo retry. Se anche dopo `MAX_BUDGET_RETRIES` tentativi una patch resta fuori
budget, quello specifico slot viene **scartato** (si tiene il testo originale, non patchato) invece
di far fallire l'intera tailoring — riportato onestamente in `droppedSlots` nella risposta (id +
motivo), mai un fallimento silenzioso. Il costo di ogni round di retry si somma a `costUsd`. Segue →
**guardrail anti-fabbricazione** (`guardrail.mjs`, invariato) su tutti i testi patchati (dopo il
retry loop, al netto degli slot scartati) insieme, contro `skillGaps.gap` (`jd-skill-gap.mjs`,
invariato) → `applyPatches` (invariata, span-replace + escape LaTeX automatico) → salvataggio
(`documents`, kind='cv', format='latex', `applicationId` non nullo) → **compilazione**
(`generate-latex.mjs`'s `compileLatexFile(..., compileOnly=true)` — è il template arbitrario
dell'utente, non quello career-ops incorporato, quindi salta la validazione strutturale specifica
di quel template, stessa distinzione del flag `--compile-only` della CLI) → se compilata, il PDF va
su `lib/file-storage.mjs` e in `documents` (format='pdf'). La classe `LengthBudgetError` (e il
corrispondente ramo `422` nel gestore errori di `routes.mjs`) è stata rimossa insieme al vecchio
comportamento "fallisce sempre" — non più raggiungibile da questo percorso.

**PDF:** prodotto direttamente dalla compilazione LaTeX sopra (`compileLatexFile`), non da un
render separato — il PDF compilato è già salvato in `documents` (format='pdf') e scaricabile via
`GET /:applicationId/documents/:documentId/file`, lo stesso pattern di ogni altro file di questo
modulo (D7 in `DECISIONS.md`). Nessun render markdown→PDF a parte esiste su questa linea.

**D19 continuazione — due bug in più, trovati al primo vero retest dell'utente (`DECISIONS.md`
per il dettaglio completo):** (1) l'istruzione a prompt "riproduci l'etichetta carattere per
carattere" del bug precedente funzionava solo probabilisticamente — anche un modello che ubbidisce
perfettamente finisce comunque corrotto, perché `escapeLatex()` in `applyPatches`
(`lib/latex-content.mjs`, condiviso col CLI) non ha modo di sapere che parte della risposta del
modello era LaTeX letterale voluto e non prosa. Fix strutturale, non a prompt: `extractSlots` ora
esclude qualsiasi `\textit{...}`/`\textbf{...}` che apre uno slot dallo span effettivamente
editabile (`excludeLeadingLabel`) — l'etichetta diventa parte permanente del template, mai vista né
toccata dal modello, impossibile da corrompere per costruzione. Le eccezioni a prompt del giro
precedente sono state rimosse (ridondanti). (2) `getCanonicalPageCount()`/`pageCountWarning` non
poteva mai scattare per questo utente: il **canonico stesso** compila già a 2 pagine con la seconda
vuota. Nuovo `lib/pdf-blank-page.mjs` (`stripTrailingBlankPages`): dopo ogni compilazione riuscita,
controlla se l'ultima pagina del PDF **compilato** è realmente vuota (< 10 caratteri non-whitespace
via `pdftotext`) e in tal caso la rimuove con `mutool clean` (fino a 3 pagine in coda) — tocca solo
il PDF renderizzato, mai il `.tex` sorgente. Il risultato del compile ora include
`blankPagesRemoved` quando scatta; `pageCountWarning` resta come seconda rete per un overflow
non-vuoto che questo controllo non cattura per costruzione. Verificato dal vivo contro il
`cv.pdf` reale e più recente dell'utente già su disco (la stessa identica pagina 2 vuota
segnalata): `{stripped: true, removedPages: 1, pageCount: 1}`, pagina 1 confermata intatta byte per
byte prima/dopo.

```bash
curl -b session.txt -X POST http://localhost:3000/tailor/cv/upload -F "file=@resume.tex"
curl -b session.txt -X POST http://localhost:3000/tailor/<applicationId>/cv
# {"document": {...}, "patchedSlotCount": N, "model": "...", "costUsd": ..., "budgetRetries": N,
#  "droppedSlots": [{"id": "...", "reason": "..."}],
#  "compile": {"compiled": bool, "pageCount": N, "blankPagesRemoved": N, ...}}
```

#### CV — percorso (a): PDF già pronto, nessun tailoring (`uploadCanonicalCvPdf`)

Chiude uno dei gap espliciti lasciati aperti dalla ricostruzione D8 (roadmap Fase 6.3): un utente
il cui CV è già un PDF finito, senza sorgente `.tex`, non ha nulla da "estrarre" — questo percorso
lo salva come documento canonico nella sua stessa forma (`cvFormatEnum` include `pdf_uploaded` fin
dalla migration originale, mai collegato a una route finché non è stato costruito questo percorso).
Solo un controllo economico sui magic byte (`%PDF-`), stesso spirito "mai un successo finto" di
ogni altro upload qui — non una validazione strutturale completa del PDF.

**`getCanonicalDocument(userId, 'cv')` ora accetta sia `format='latex'` sia `format='pdf_uploaded'`**
(`documents-repo.mjs`), tornando la riga più recente delle due — i due percorsi sono **mutuamente
esclusivi**: un secondo upload (di qualsiasi tipo) diventa il nuovo canonico, non si affianca al
precedente. Percorso (b) del piano originale ("importa il mio PDF" → parsing verso un canonico
markdown/`.tex` → review obbligatoria) resta **non costruito** — è una feature diversa e più
rischiosa (accuratezza del parsing), questo percorso implementa solo (a).

**`tailorCvForApplication` rileva il canonico PDF e si ferma prima della pipeline LLM**: nessuna
chiamata al modello, nessun costo, nessuna compilazione — copia semplicemente i byte del PDF
canonico in un nuovo documento per-application (stesso principio "ogni application conserva
esattamente cosa è stato usato" del percorso `.tex`, così un futuro re-upload del canonico non
altera silenziosamente cosa mostra un'application già "tailorizzata"). La risposta include
`tailored: false` e un `reason` leggibile, cosa che il frontend usa per nascondere "Vedi differenze"
(non c'è testo da confrontare) e mostrare invece "📎 PDF usato così com'è".

`run-cover-letter-tailor.mjs`'s cross-check anti-fabbricazione contro il CV canonico ora controlla
`canonicalCv.content` prima di chiamare `classifySkillGaps` — un canonico `pdf_uploaded` ha
`content: null`, e prima di questa correzione avrebbe fatto crashare quella chiamata invece di
degradare come già faceva per "nessun CV caricato affatto".

```bash
curl -b session.txt -X POST http://localhost:3000/tailor/cv/upload-pdf -F "file=@resume.pdf"
curl -b session.txt -X POST http://localhost:3000/tailor/<applicationId>/cv
# {"document": {...}, "tailored": false, "reason": "canonical CV is a ready-made PDF...",
#  "patchedSlotCount": 0, "model": null, "costUsd": 0, "compile": {"compiled": true, "pdfDocument": {...}}}
```

**Verificato end-to-end contro Postgres reale, in tre metà:**
- **Meccanica pura, monkey-patch-free** (uno script temporaneo, non committato, stessa convenzione
  usata per il retry-loop del budget sopra): rifiuto di un upload non-PDF (`InvalidPdfError`),
  upload accettato e `getCanonicalDocument` che lo trova, `tailorCvForApplication` che ritorna
  `tailored: false`/`costUsd: 0`/`model: null` **senza mai toccare l'SDK Anthropic** (nessun
  monkey-patch necessario in questo scenario — la prova stessa che il percorso LLM non viene
  attraversato), il documento per-application distinto dal canonico, e "l'upload più recente vince"
  verificato caricando un secondo PDF. Tutti **PASS**.
- **Guardrail cover letter con un canonico PDF**: un secondo script temporaneo (SDK Anthropic
  monkey-patchato solo per questo, dato che il tailoring della cover letter *fa* una chiamata LLM)
  ha confermato che `tailorCoverLetterForApplication` non crasha più e completa normalmente con un
  canonico CV `pdf_uploaded` — prima della correzione a `content` questo avrebbe lanciato
  un'eccezione non gestita dentro `classifySkillGaps`.
- **Dal vivo contro il server reale** (non uno script): `curl` reali contro il dev server —
  rifiuto `422` di un file non-PDF, upload accettato, `GET /tailor/cv/canonical` che riflette
  `format: "pdf_uploaded"`, `POST /tailor/<applicationId>/cv` su un'application reale (Anthropic,
  dal seed di sviluppo) con la risposta `tailored: false` esatta, e il documento per-application
  risultante scaricabile via la route file esistente (byte reali `%PDF-...` confermati). **Nota
  operativa, non un bug del codice:** durante questa verifica il processo server su `:3000` si è
  scoperto essere partito senza `--watch` (avviato con `npm run start`/`node src/app.mjs` diretto
  in una sessione precedente) — nessuna delle modifiche di questa sessione era effettivamente
  live finché non è stato killato e riavviato con `npm run dev`. Stesso promemoria già scritto in
  una sessione precedente ("verificare sempre `ps`/`lsof`, non solo il log di avvio") — qui
  riconfermato con un caso concreto: il primo tentativo di `curl` ha dato un genuino `404 Route not
  found`, non un errore applicativo, perché la route letteralmente non esisteva nel processo in
  esecuzione.
- **Frontend** (`swipe-web/`), verificato con un browser reale: la nuova sezione "Oppure: CV già
  pronto (PDF)" in Impostazioni renderizza correttamente; nel Tracker, "Tailor CV" su
  un'application il cui canonico è un PDF mostra il pulsante di download reale più la nota
  "📎 PDF usato così com'è" (con tooltip) al posto di "📝 Vedi differenze" — zero errori console.
  I documenti di test creati durante questa verifica (canonico + due per-application) sono stati
  ripuliti dal database al termine, ripristinando il CV `.tex` esistente dell'utente di sviluppo
  come canonico più recente.

#### CV — zip upload (progetto LaTeX completo con asset)

Chiude un gap esplicito lasciato aperto da D8: il singolo file `.tex` semplice non porta con sé
`\includegraphics`/una classe `.cls` custom/font — un CV reale spesso li ha. `POST
/cv/upload-zip` accetta uno zip dell'intero progetto LaTeX dell'utente: **esattamente un** file
`.tex` (diventa la sorgente tailorizzabile, stessa validazione `detectFamily` di sempre) più
qualsiasi altro file, salvato come asset fratello nella stessa directory canonica
(`server/storage/<userId>/canonical/cv/<docId>/`). L'estrazione è centralizzata in un helper
condiviso, `lib/zip-extract.mjs`'s `extractZipEntries` (usato anche dai due upload zip della
cover letter sotto): appiattisce ogni path annidato al solo basename (stesso comportamento di
`saveDirectoryFiles`), scarta le voci-spazzatura reali (`__MACOSX/`, `.DS_Store`) e rifiuta con un
errore chiaro (`DuplicateFilenameInZipError`) se l'appiattimento fa collidere due voci diverse
sullo stesso nome — mai una sovrascrittura silenziosa di un file che l'utente ha caricato.

**Tailoring da un canonico-zip** (`tailorCvForApplication`): se `canonical.fileUrl` è valorizzato
(canonico da zip, non dal plain-`.tex`), gli asset fratelli vengono copiati (`copyDirectoryFiles`,
tutto tranne `cv.tex`) in una nuova directory per-application insieme al `cv.tex` patchato, poi
compilati sul posto (`compileCvBundleAndStore`) — nessun round-trip per una directory temporanea
come fa invece `compileTexAndStore` per il percorso plain-`.tex`, perché gli asset già vivono
accanto al file e `generate-latex.mjs` esegue il motore LaTeX con `cwd` = la directory del `.tex`,
quindi i riferimenti relativi si risolvono da soli, senza riscrittura di path. Il percorso
plain-`.tex` pre-esistente (`canonical.fileUrl` nullo) resta byte-per-byte invariato — stessa
funzione `compileTexAndStore`, stesso meccanismo `mkdtemp`.

```bash
curl -b session.txt -X POST http://localhost:3000/tailor/cv/upload-zip -F "file=@cv-project.zip"
# {"document": {...}, "family": "resumeSubheading", "slotCount": N, "assetCount": N}
```

**Verificato dal vivo in questa sessione, con una compilazione riuscita reale (non solo fino al
tentativo)** — chiudendo l'ultimo gap esplicito lasciato aperto dal piano d'implementazione
originale (`docs/superpowers/plans/2026-08-04-document-upload-zip-pdf.md`, la cui verifica si era
fermata due volte su un fallimento onesto di `tectonic` per via di un fixture di test troppo
minimale, mai su un vero CV compilabile): uno zip reale costruito dal fixture
`examples/latex-tex/resume-subheading.tex` (lo stesso usato dai test `latex-tex` della CLI) più un
asset fratello fittizio, caricato via `POST /cv/upload-zip` reale (`assetCount: 1` confermato),
tailorizzato con l'SDK Anthropic monkey-patchato (stessa tecnica già usata per il retry-loop del
budget sopra — necessaria perché l'oggetto sotto test, la compilazione con asset, sta a valle della
chiamata LLM) contro un'application tracciata reale con una JD reale (Qonto, 7954 caratteri) →
`compile.compiled: true`, un vero PDF a 1 pagina prodotto da `tectonic` (confermato sia dal PDF
stesso via `pdfinfo` sia byte-per-byte, `%PDF-1.5`), e la directory per-application risultante
contiene sia il `cv.tex` patchato sia l'asset fratello copiato — prova diretta che
`copyDirectoryFiles` ha funzionato, non solo che la compilazione non ha fallito per un motivo non
correlato. Documenti di test ripuliti da Postgres e dal filesystem al termine, canonico ripristinato
al `.tex` originale dell'utente di sviluppo.

**Un bug reale scoperto proprio in questa verifica, non nel codice di questo plan ma in
`modules/llm`'s dispatcher (D13):** il primo giro di verifica ha prodotto `model:
"gemini-flash-latest"` nella risposta nonostante l'utente di sviluppo sia `anthropic_hosted` e la
chiamata sia realmente arrivata a `api.anthropic.com` — un nome di modello Gemini passato all'API
Anthropic, che in produzione avrebbe dato un `400` reale invece di un tailoring riuscito.
Causa: `modules/llm/resolve.mjs`'s `DEFAULT_MODELS.anthropic_hosted` leggeva
`config.llm.economyModel`/`premiumModel`, due campi pre-D13 che **cambiano ancora in base al
vecchio env var `LLM_PROVIDER`** (`'anthropic'|'gemini'`, un residuo dell'epoca D10 in cui il
provider era una scelta a livello di deployment, non per-utente) — con `LLM_PROVIDER=gemini`
impostato in `.env` (l'opzione D10 per test locali gratuiti, ancora presente in questo ambiente),
ogni utente `anthropic_hosted` riceveva silenziosamente un nome-modello Gemini per una chiamata
Anthropic vera. Nessun altro punto del dispatcher usava quei due campi come default per
`anthropic_hosted`/`anthropic` — confermato via grep su tutto `src/`. Corretto rimuovendo
`LLM_PROVIDER`/`config.llm.provider`/il toggle da `config.mjs`, e aggiungendo campi fissi e mai
scambiati (`config.llm.anthropicEconomyModel`/`anthropicPremiumModel`, letti direttamente da
`ANTHROPIC_MODEL_ECONOMY`/`PREMIUM`) che `resolve.mjs` ora usa al loro posto. Riverificato dopo il
fix: stesso scenario, `model: "claude-sonnet-5"` corretto, `costUsd: 0.0022` (prima era `0`, perché
la tabella prezzi non riconosceva il nome-modello sbagliato). `GEMINI_API_KEY`/
`GEMINI_MODEL_ECONOMY`/`PREMIUM` a livello di `.env` erano già morti allo stesso modo (mai letti da
nessuna parte — Gemini è solo BYOK per-utente da D13, non un env var server-wide) e sono stati
rimossi dallo schema insieme al resto; `.env.example` e il commento in `.env` di questo ambiente
sono stati corretti per non descrivere più un comportamento che non esiste più.

**Un secondo problema, minore, notato ma non corretto (fuori scope per questa sessione):**
`generate-latex.mjs`'s conteggio pagine (`report.pdf.pageCount`) risulta sempre `0` quando il
motore è `tectonic` (il preferito di default) — confermato sul PDF reale sopra via `pdfinfo`
(1 pagina vera) contro il campo dell'app (`0`). Causa: il parsing primario cerca la riga di log
`"Output written on ... (N page..."` che solo `pdflatex`/`pdftex` emettono, mai `tectonic`; il
fallback via scansione byte del PDF cerca marcatori `/Type /Page` in chiaro, ma l'output di
`tectonic` (via `xdvipdfmx`) usa cross-reference/object stream compressi (`ObjStm`, confermato con
`strings` sul PDF reale) dove quei marcatori non sono visibili come testo semplice — quindi il
fallback trova sempre zero corrispondenze. **Non è lo stesso codice del length-gate della cover
letter** (`check-letter-length.mjs`, sotto — un meccanismo indipendente, non affetto), e
`pageCount` non è mai mostrato nel frontend (`swipe-web/`) né usato per una decisione logica —
solo un campo informativo nella risposta API, oggi silenziosamente sbagliato invece che mancante.
Da correggere in una sessione futura (es. leggendo il conteggio pagine dal PDF stesso via una
libreria che capisce gli object stream compressi, invece di un regex sui byte grezzi).

#### Cover letter (`run-cover-letter-tailor.mjs`)

**Upload** (`uploadCanonicalCoverLetter`): richiede i tre file a nome fisso `main.tex`/`info.tex`/
`body.tex` (più eventuali asset fratelli, es. un'immagine di firma) — rifiuta con `422` se manca
uno qualsiasi. Salvato **su disco** (non in `documents.content`, che non si presta bene a un bundle
multi-file + asset binari eventuali): `lib/file-storage.mjs`'s nuovo `saveDirectoryFiles` scrive
sotto `server/storage/<userId>/canonical/cover-letter/<docId>/`, e `documents.fileUrl` punta a
quella directory (kind='cover_letter', format='latex', `content` nullo).

**Tailoring** (`tailorCoverLetterForApplication`): legge `info.tex`/`body.tex` dal bundle canonico →
`buildLetterManifest` (invariata, da `lib/letter-content.mjs`) classifica ogni campo di `info.tex`
in `per-application` (recipient/company/city/state/zip/greeting — patchabili liberamente, **nessun
budget di lunghezza**: un nome azienda è una lunghezza diversa ogni volta, per design) o
`candidate-constant` (nome/email/telefono/tagline — **mai patchati**, un tentativo del modello di
toccarli fa fallire la richiesta con `422`) → un prompt (`latex-cover-letter-prompt.mjs`) chiede il
nuovo valore di ogni campo per-application più una **riscrittura completa del `body`** (struttura a
5-7 paragrafi, mai un trattino come punteggiatura, testo LaTeX pronto — il modello stesso deve
fare l'escape di `& % # _` se ne introduce, `body.tex` è `\input` diretto non un argomento di
macro) → **guardrail anti-fabbricazione** sul `body` + campi patchati, verificato contro il CV
canonico dell'utente **quando esiste** (degradamento onesto, non un blocco, se l'utente ha caricato
solo la cover letter) → `applyLetterPatches` (invariata) → il bundle patchato va in una nuova
directory per-application (`copyDirectoryFiles` copia `main.tex` e ogni asset fratello invariati,
solo `info.tex`/`body.tex` sono sostituiti) → compilazione (`generate-latex.mjs` sul `main.tex` di
quella directory) → se compilata, **length gate** (`check-letter-length.mjs`, invocato come
subprocess — non ha la guardia `import.meta.url` che permetterebbe un import diretto): la regola
della CLI, non negoziabile lì ("deve leggere come una pagina e mezza, non una, non tre").

**D19 continuazione — da "solo informativo" a un vero retry (`DECISIONS.md` per il dettaglio
completo):** il length gate rilevava correttamente il problema ma nulla lo correggeva — l'utente
vedeva solo un avviso UI facile da ignorare, mai un PDF davvero corretto. Aggiunto un retry loop
sullo stesso pattern del budget-retry del CV: quando `lengthGate.valid === false`,
`buildCoverLetterLengthRetryPrompt` (`latex-cover-letter-prompt.mjs`) chiede al modello di
riscrivere **solo `body`**, con una direzione esplicita derivata dalla diagnosi del gate (troppo
corta / troppo lunga / pagina 2 troppo scarna rispetto a pagina 1), fino a `MAX_LENGTH_RETRIES=2`
tentativi, ricompilando ad ogni giro (`compileBundleOnly`, che compila e controlla senza scrivere
su `documents` — solo l'ultimo tentativo produce una riga PDF reale via `storeCompiledPdf`, per non
lasciare righe orfane per i tentativi intermedi). Il costo di ogni retry si somma a `costUsd`,
riportato in `lengthRetries`. Verificato solo a livello di meccanismo (nessuna chiamata LLM reale
in questa continuazione, stesso limite economico del giro precedente).

```bash
curl -b session.txt -X POST http://localhost:3000/tailor/cover-letter/upload \
  -F "main=@main.tex" -F "info=@info.tex" -F "body=@body.tex"
curl -b session.txt -X POST http://localhost:3000/tailor/<applicationId>/cover-letter
# {"document": {...}, "infoFieldsPatched": N, "bodyPatched": true, "lengthRetries": N,
#  "compile": {"compiled": bool, "lengthGate": {...}}}
```

#### Cover letter — zip upload + PDF-as-is

Stesse due estensioni della CV sopra, applicate al bundle a 3 file. `POST /cover-letter/upload-zip`
(`uploadCanonicalCoverLetterZip`) è un **wrapper sottile**: estrae lo zip con lo stesso
`extractZipEntries` condiviso, poi passa i file risultanti alla validazione/storage già esistente
di `uploadCanonicalCoverLetter` invariata — nessuna logica duplicata, `422` con lo stesso messaggio
("cover-letter bundle must include main.tex, info.tex, body.tex — missing: ...") se manca uno dei
tre file richiesti, zip o non zip.

`POST /cover-letter/upload-pdf` (`uploadCanonicalCoverLetterPdf`) mirror esatto della CV's
`uploadCanonicalCvPdf` — stesso controllo economico sul magic byte `%PDF-`, stesso principio
"mai un successo finto". `CANONICAL_FORMATS_BY_KIND.cover_letter` ora include `pdf_uploaded`
accanto a `latex` (nessuna migration necessaria: `documents.format` usa già lo stesso
`cvFormatEnum` condiviso da entrambi i `kind`). `tailorCoverLetterForApplication` fu **riordinata**
per controllare il canonico prima del guard sulla lunghezza JD (non dopo, come nel percorso
plain-`.tex`): un canonico `pdf_uploaded` deve poter essere allegato così com'è anche a
un'application con una JD troppo corta o assente, dato che non c'è nessun testo da tailorizzare —
verificato dal vivo proprio su un'application con `descriptionRaw: null` (JD a 0 caratteri), che
avrebbe altrimenti bloccato la richiesta con un `422` prima ancora di controllare il canonico. Il
resto del corpo della funzione (lettura `info.tex`/`body.tex`, manifest, guardrail, chiamata LLM,
`applyLetterPatches`, `compileBundleAndStore`) resta byte-per-byte invariato — confermato via diff.
`attachUploadedCoverLetterPdf` (mirror di `attachUploadedCvPdf`) ritorna `tailored: false` +
`reason`, zero chiamate LLM, stesso principio "ogni application conserva esattamente cosa è stato
usato" per non far cambiare silenziosamente un'application già "tailorizzata" a un futuro
re-upload del canonico. `GET /cover-letter/canonical` ha guadagnato lo stesso branch
`format === 'pdf_uploaded'` già presente per il CV.

Un bug latente scoperto e corretto nello stesso giro (Task 5): il cross-check anti-fabbricazione
della cover letter contro il CV canonico chiamava `classifySkillGaps` senza controllare se
`canonicalCv.content` fosse `null` — vero per un CV canonico `pdf_uploaded` (nessun testo
estraibile) — che avrebbe fatto crashare quella chiamata invece di degradare come già faceva per
"nessun CV caricato affatto".

```bash
curl -b session.txt -X POST http://localhost:3000/tailor/cover-letter/upload-zip -F "file=@letter.zip"
curl -b session.txt -X POST http://localhost:3000/tailor/cover-letter/upload-pdf -F "file=@letter.pdf"
curl -b session.txt -X POST http://localhost:3000/tailor/<applicationId>/cover-letter
# canonico pdf_uploaded → {"tailored": false, "reason": "...", "compile": {"compiled": true, ...}}
```

**Verificato dal vivo contro Postgres reale e il server di sviluppo reale**, per entrambe le
estensioni: zip valido → `201` con `files: ["main.tex","info.tex","body.tex"]`; zip incompleto
(manca `body.tex`) → `422` con il messaggio d'errore corretto; upload PDF → `201`
`format: "pdf_uploaded"`; `GET /cover-letter/canonical` che lo riflette; tailoring contro
un'application con JD a 0 caratteri → `200` `tailored: false` (prova diretta che il riordino
funziona); un successivo re-upload del bundle `.tex` (zip) → torna canonico, l'upload-più-recente-
vince confermato; un secondo tentativo di tailoring sulla stessa application a 0 caratteri con il
canonico tornato `.tex` → `422` "no usable job description" (stesso guard, stesso messaggio — il
riordino non ha indebolito il controllo, solo spostato relativamente al fetch del canonico).

**Lato frontend (`swipe-web/`):** vedi `swipe-web/README.md` per il dettaglio completo — Settings
guadagna due nuovi controlli upload ("Oppure: progetto cover letter completo (zip)" e "Oppure:
cover letter già pronta (PDF)"), e il Tracker propaga correttamente `tailored`/`reason` anche per
la cover letter (prima arrivavano sempre `undefined` per un bug di mapping risolto nella stessa
sessione, non specifico allo zip/PDF).

#### Guardia decompression-bomb + 413 reali (non più inghiottiti in un 500)

Una revisione finale dell'intero lavoro zip/PDF (prima di considerarlo chiuso) ha trovato due
problemi non coperti dai singoli task sopra:

1. **Nessun limite su dimensione totale non compressa/numero di voci in `extractZipEntries`.** Uno
   zip creato ad arte, ben sotto il limite multipart di 5MB, può dichiarare una dimensione
   non-compressa enormemente sproporzionata (verificato con uno zip da 60KB che dichiara 60MB) —
   `entry.getData()` l'avrebbe allocata per intero, un modo per un singolo utente autenticato di
   mandare in OOM il processo Fastify condiviso. Corretto controllando `entry.header.size` di ogni
   voce contro un totale corrente di 50MB e un tetto di 200 voci **prima** di chiamare mai
   `getData()`, lanciando `ZipTooLargeError` (`422`) invece di allocare.
2. **Il 413 reale di `@fastify/multipart`** (un file oltre il limite di 5MB configurato in
   `app.mjs`) veniva inghiottito dal fallback generico `500` "tailoring failed" del modulo tailor —
   ora passato attraverso con il suo status/messaggio reali.

Verificato dal vivo: uno zip da 60KB che dichiara 60MB non compressi → `422` con un messaggio
chiaro, server rimasto sano subito dopo; un upload zip legittimo continua a riuscire (`201`),
inalterato dalla nuova guardia; un PDF da 6MB → `413` invece di `500`.

#### Download

`GET /:applicationId/documents/:documentId/file` serve un documento a file singolo (sempre
`format='pdf'`, per CV o cover letter indifferentemente). Il bundle `.tex` di una cover letter
tailorizzata (che vive in una directory, non un file) ha una route dedicata:
`GET /:applicationId/documents/:documentId/bundle/:filename`.

#### Vista diff prima/dopo

`GET /cv/canonical` e `GET /cover-letter/canonical` restituiscono il contenuto testuale del
documento canonico dell'utente (per la cover letter, sia `info.tex` sia `body.tex`, letti da
`lib/file-storage.mjs`'s `readDirectoryFile`) — pensate esplicitamente per il frontend: nessuna
logica di diff qui, solo i due testi grezzi. Il confronto vero e proprio (line-diff, libreria
`diff`/jsdiff) vive interamente in `swipe-web/` (vedi `swipe-web/README.md`), che già ha il testo
tailorizzato a disposizione dal risultato di `POST /:applicationId/cv` (il CV) o lo recupera dalla
route bundle sopra (la cover letter, dato che il suo endpoint di tailoring non restituisce il
contenuto inline). Zero LLM coinvolto in questo passo — è un fetch + confronto testuale, non
un'altra generazione.

**Verificato end-to-end in questo ambiente, nelle due metà consuete (nessuna `ANTHROPIC_API_KEY`
reale):**
- **La metà senza LLM, al 100% con dati reali/sintetici:** upload multipart reale di un `.tex`
  compilabile (family `resumeSubheading` rilevata correttamente, 4 slot estratti da bullet/skill
  reali) e di un bundle a 3 file (manifest corretto: 3 campi `candidate-constant`, 4
  `per-application`, più il body) via `curl`; il budget di ±5 caratteri verificato sia nel caso
  "dentro budget" sia leggendo la logica di rifiuto; il guardrail verificato sia nel caso pulito sia
  nel catturare una fabbricazione iniettata di proposito; `applyPatches`/`applyLetterPatches`
  verificate sui dati reali sopra (i campi `per-application` cambiano, i `candidate-constant`
  restano intatti, il `body` è sostituito integralmente); un tentativo di compilazione reale che
  **fallisce onestamente** (`"No LaTeX engine found"`, nessun tectonic/pdflatex in questo ambiente)
  per entrambi i percorsi; il length-gate invocato su un PDF inesistente (perché la compilazione è
  fallita) gestito correttamente come `{checked: false, reason: ...}`, non un crash.
- **La metà con l'LLM, via HTTP reale fino allo stesso confine di sempre:** un'application reale
  (job Qonto, JD reale da 7954 caratteri) con il CV canonico e il bundle cover-letter caricati sopra
  → `POST /tailor/<id>/cv` e `POST /tailor/<id>/cover-letter` hanno entrambi attraversato
  application → job → canonico → estrazione slot/manifest → prompt → **raggiunto l'endpoint reale
  di Anthropic**, ricevendo lo stesso `401 invalid x-api-key` di ogni altro modulo, confermato nei
  log del server con lo stack trace fino a `run-cv-tailor.mjs`/`run-cover-letter-tailor.mjs`, non un
  errore nella route. Isolamento cross-utente verificato con un secondo utente reale: `404` su
  `POST .../cv` (nessun canonico proprio, non vede quello del primo utente), lista documenti vuota
  per un'application altrui, `401` senza sessione.
- **Lato frontend** (`swipe-web/`), verificato con un vero browser Playwright: la sezione
  "Documenti" in Impostazioni mostra i campi di upload correttamente; nel Tracker, i due pulsanti
  "Tailor CV"/"Tailor Cover letter" per ogni card funzionano in modo indipendente (un errore su uno
  non disabilita l'altro), entrambi hanno raggiunto lo stesso confine `401` mostrato correttamente
  come "tailoring failed" sotto il pulsante giusto.

**Il retry-loop sul budget CV, verificato end-to-end contro Postgres reale con l'SDK Anthropic
monkey-patchato** (`Messages.prototype.create` — stesso confine di rete intercettato, nessuna
chiamata reale, ma a differenza del confine `401` questo permette di controllare esattamente cosa
"risponde" il modello, necessario per esercitare un percorso che dipende dal *contenuto* della
risposta, non solo dalla sua riuscita): tre scenari reali, un utente/CV/applicazioni reali creati e
puliti nello script di verifica, tre chiamate reali a `tailorCvForApplication`. (1) primo tentativo
fuori budget su uno slot, dentro budget su un altro → un solo retry, nessuno slot scartato,
`patchedSlotCount: 2` (entrambi gli slot, incluso quello corretto al retry) — **PASS**. (2) primo
tentativo e due retry consecutivi tutti fuori budget → `budgetRetries: 2` (il tetto), lo slot finisce
in `droppedSlots` con il motivo corretto, `patchedSlotCount: 0` (l'unica patch proposta era proprio
quella scartata) — **PASS**. (3) il retry non menziona affatto lo slot violante (il modello lo
"dimentica" invece di dichiararlo esplicitamente invariato) → trattato correttamente come "lascialo
invariato", nessuno scarto necessario, nessun errore — **PASS**. Lo script di verifica non è stato
committato (temporaneo, cancellato dopo l'uso, come da convenzione di questo progetto per gli script
usa-e-getta).

**Verificato end-to-end il render PDF** (contro Postgres reale + un browser reale, in una
continuazione successiva): con un documento tailorizzato reale seminato in `documents`, `POST
/tailor/:applicationId/pdf` chiamato da un vero browser Playwright (sessione reale, CORS reale
cross-origin verso `:3000`) ha restituito `200` con `content-type: application/pdf` e un blob non
vuoto; il flusso UI completo (bottone "Genera CV su misura" → modale → "Scarica PDF" → download
reale su file locale) è stato verificato con la sola chiamata LLM di generazione mockata (nessuna
`ANTHROPIC_API_KEY` in questo ambiente — ma il render PDF a valle non ne ha bisogno). Nessun errore
console/pagina.

**Vista diff (`diff.mjs` + `GET /:applicationId/diff`, D6 in `DECISIONS.md`):** diff a livello di
riga tra CV canonico e ultimo CV tailorizzato, calcolato lato server (`diffLines` da `diff`/jsdiff)
— il piano lo chiede esplicitamente prima di fidarsi di un documento tailorizzato. Stesso pattern
"solo lettura, nessuna chiamata LLM" della route PDF: legge documenti già esistenti, non rigenera
nulla. Il frontend (`TailoredCvModal`) fetcha il diff **pigramente**, solo al primo switch sulla tab
"Differenze".

```bash
curl -b session.txt http://localhost:3000/tailor/<application-uuid>/diff
# {"diff":[{"value":"# CV\n","removed":true},{"value":"# Jane Doe\n","added":true},...]}
```

**Verificato end-to-end** (Postgres reale + browser Playwright reale): l'endpoint confrontato
contro un CV placeholder reale e un documento tailorizzato reale già seminato ha prodotto hunk
corretti; tutti i percorsi di errore verificati con curl reali (`400` UUID malformato, `404`
application inventata, `404` nessun CV tailorizzato ancora, `404` nessun CV canonico, `401` senza
sessione). Lato UI: la tab "Differenze" del Tracker mostra gli span aggiunti/rimossi con lo stile
atteso (verde/rosso barrato, stessa convenzione cromatica di Analytics), la tab "Risultato" continua
a funzionare senza regressioni — confermato con screenshot.

**Cover letter (`cover-letter-prompt.mjs` + `run-cover-letter.mjs` + `POST /:applicationId/cover-letter`
e `POST /:applicationId/cover-letter/pdf`):** un porto **deliberatamente semplificato** di
`modes/cover.md`, non l'intero flusso conversazionale a 10 step della CLI — quello richiede
ricerca aziendale via WebSearch dal vivo e un gate bloccante a 4 domande obbligatorie prima di
scrivere qualsiasi cosa, nessuno dei due replicabile 1:1 in una singola chiamata API. Coerente con
la stessa cornice del piano originale (*"i quattro angle prompt... diventano un mini-form
OPZIONALE... con default sensati"*): il body accetta `why`/`problem`/`approach`/`tone`,
tutti opzionali — quando un campo manca, il modello deduce un angolo ragionevole dalla sola JD
(nessuna ricerca aziendale lato server, a differenza della CLI). Stesso pattern di
`tailorCvForApplication`: stesso guard "JD troppo corta", stesso `getCanonicalCv` come fonte di
verità per achievement, stesso `extractJdSkills`/`classifySkillGaps`, sempre modello premium, e lo
**stesso guardrail anti-fabbricazione** (`guardrail.mjs`'s `checkNoFabrication`, riusato invariato —
nessuna skill classificata come `gap` può comparire nella lettera). Salvato in `documents` con
`kind='cover_letter'` (il valore era già previsto dallo schema, mai usato finora). Il render PDF
riusa `render-pdf.mjs` **senza modifiche** — è già agnostico rispetto al contenuto (markdown +
company/role), non sa né gli importa se sta renderizzando un CV o una cover letter.

```bash
curl -b session.txt -X POST http://localhost:3000/tailor/<application-uuid>/cover-letter \
  -H 'content-type: application/json' -d '{"tone":"direct","why":"..."}'   # ogni campo opzionale
curl -b session.txt -X POST http://localhost:3000/tailor/<application-uuid>/cover-letter/pdf -o cover.pdf
```

**Verificato end-to-end in questo ambiente:** tutti i percorsi di errore con curl reali (`400` UUID
malformato, `404` application inventata, `401` senza sessione, `404` "nessuna cover letter ancora"
sulla route PDF); la pipeline reale (application → job → CV canonico → skill-gap → prompt →
chiamata al modello premium) verificata fino allo stesso confine Anthropic reale già raggiunto da
`modules/evaluate` e dal CV tailoring (`401 invalid x-api-key`, confermato nel log del server, non
solo dedotto dallo status HTTP); con un documento `cover_letter` seminato direttamente in Postgres
(nessuna chiave reale disponibile per generarne uno vero), `GET /:applicationId` lo elenca insieme
al CV tailorizzato esistente senza conflitti, e il render PDF ha prodotto un vero PDF a 1 pagina.
Lato UI: un vero browser Playwright ha aperto il form degli angoli (tutti i campi opzionali
confermati compilabili/lasciabili vuoti), inviato la generazione (con la sola chiamata LLM
mockata), visto il modale risultato con il contenuto atteso, e scaricato un vero PDF cliccando
"Scarica PDF" — confermato con screenshot.

**Bozza email di candidatura (`apply-email-prompt.mjs` + `run-apply-email.mjs` +
`POST /:applicationId/apply-email`, D11.4 in `DECISIONS.md`):** un porto **deliberatamente
semplificato** di `modes/email.md`'s variante `hr_application` **soltanto** — le altre quattro
varianti (`referral_request`, `cold_application`, `process_stuck`, `confirmed_time_noshow`)
richiedono contesto conversazionale dal vivo (un nome di chi ha confermato una call, un errore
esatto riscontrato) che questa pipeline non ha, stessa motivazione già data per la cover letter e
`modes/cover.md`. Valida **solo** per un'application il cui verdetto Fase 5 è `email`
(`apply_analyses.mode`, vedi sopra) — altrimenti `409`, nessun indirizzo destinatario noto. Stessa
pipeline di `tailorCvForApplication`/`generateCoverLetterForApplication`: stesso `getCanonicalCv`
come fonte di verità, stesso `extractJdSkills`/`classifySkillGaps`, sempre modello premium, stesso
guardrail anti-fabbricazione riusato invariato. Output nel formato letterale già usato da
`modes/email.md` (`"Subject: ...\n\n{corpo}"`), parsato da `parseEmailDraft` (mai un errore se il
modello non segue il formato — una bozza leggermente malformata resta utile a un revisore umano,
a differenza di una fabbricazione). **Nessuna route PDF:** un'email va copiata in un client di
posta, non scaricata — coerente con l'inquadramento della CLI stessa ("paste into an email
client").

```bash
curl -b session.txt -X POST http://localhost:3000/tailor/<application-uuid>/apply-email
# {"subject":"...", "body":"...", "recipientEmail":"...", ...} — 409 se il verdetto non è 'email'
```

**Verificato end-to-end:** tutti i percorsi di errore con curl reali (`400`/`404`/`401`, e il `409`
specifico di questa route confermato su un'application reale classificata `assisted`, non `email`);
la pipeline reale fino allo stesso confine Anthropic già raggiunto da CV e cover letter (`401`,
confermato nel log del server con un job reale classificato `email` per il test). Lato UI: un vero
browser Playwright ha mostrato il badge 📧 "Via email" sulla card, cliccato "Genera bozza email"
(con la sola chiamata LLM mockata), visto oggetto/corpo corretti in `ApplyEmailModal`, e confermato
che "Copia" scrive davvero negli appunti del browser (permessi clipboard concessi esplicitamente al
contesto Playwright, altrimenti bloccato dal browser stesso) — non solo che il bottone esiste.

**Limiti onesti, non silenziosi:**
- ~~Nessun motore LaTeX in questo ambiente~~ — **stale**: `tectonic`/`pdflatex` sono entrambi
  disponibili qui da una sessione successiva (2026-08-03, compilazione riuscita per CV e cover
  letter con una vera chiave Gemini — vedi `DECISIONS.md`), e la verifica del CV da zip sopra
  (stessa sessione dei findings del riquadro precedente) ha prodotto un altro PDF reale a 1 pagina.
  Questa nota è rimasta non corretta da allora — vedi il riquadro "Un secondo problema, minore..."
  sopra per un bug reale (non un limite d'ambiente) trovato proprio grazie a questa compilazione
  riuscita: il conteggio pagine risulta sempre `0` con `tectonic`.
- **`ANTHROPIC_API_KEY` reale** mai verificata, stesso limite di ogni altro modulo che chiama
  Anthropic in questo ambiente.
- **Solo LaTeX, non HTML** (scelta esplicita, D8) — nessun meccanismo di slot-extraction per
  template HTML arbitrari.
- **Interazione upload via file-picker non verificata con un browser automatizzato** (solo via
  `curl` multipart reale) — lo strumento di automazione browser disponibile in questo ambiente non
  supporta la selezione di file nativa; la UI è stata verificata visivamente (rendering corretto dei
  campi) ma non l'interazione di selezione file stessa.

### `modules/applicant-profile` — Fase 7 (dati per il form-filling)

`GET`/`PATCH /me/applicant-profile` — i dati che `modules/apply` usa per compilare un modulo di
candidatura reale (telefono, LinkedIn, GitHub, portfolio, località, permesso di lavoro/sponsorship,
preavviso in giorni, più un elenco di "risposte standard" a domande ricorrenti). **Mai scritti da un
LLM** (`applicant_profiles.customAnswers`, stesso principio di D8 applicato qui alle risposte di
un modulo invece che al contenuto di un documento): l'utente compila questi campi lui stesso in
Impostazioni, il form-filler li copia verbatim o li lascia vuoti, mai li genera.

```bash
curl -b session.txt http://localhost:3000/me/applicant-profile
curl -b session.txt -X PATCH http://localhost:3000/me/applicant-profile \
  -H 'content-type: application/json' \
  -d '{"phone": "+39 331 195 78 15", "customAnswers": [{"questionPattern": "why anthropic", "answer": "..."}]}'
```

**Verificato end-to-end in questo ambiente** contro Postgres reale: `PATCH` con dati reali, `GET`
successivo che li restituisce correttamente, upsert idempotente (una seconda `PATCH` aggiorna la
stessa riga, non ne crea una seconda).

### `modules/apply` — Fase 7 (one-click apply, D9: solo compilazione + anteprima)

Per un'application il cui job è classificato `auto` da `modules/apply-analysis` (Fase 5), compila
**il modulo di candidatura reale** con i soli valori noti, screenshot a pagina intera per revisione,
**mai un invio automatico** — vedi `DECISIONS.md` D9 per il perché e i trade-off.

**Pipeline** (`run-prepare.mjs`, `prepareApplication(userId, applicationId)`): `getApplication`/
`getJobById` (stessi guard di sempre) → `getApplyAnalysis(job.id)`, **rifiuta con `422`** se il
modo non è esattamente `'auto'` (o se il job non è mai stato analizzato) → carica in parallelo
`user` (nome/email), `applicantProfile`, e i path assoluti degli eventuali PDF di CV/cover letter
già compilati per QUESTA application (`attachments-repo.mjs`, `resolveStoragePath` su
`documents` con `format='pdf'`) → **apre la pagina reale** (`field-inspector.mjs`, stessa logica di
single-hop "segui il link Apply se la pagina non ha campi" già validata dal vivo da
`form-inspector.mjs` in Fase 5, ma qui estrae descrittori per-campo — label/name/type/id — non solo
conteggi) → `field-mapper.mjs` (puro, zero-LLM) decide per ogni campo: `fill` (un valore noto:
nome/cognome dal nome utente, email, o un campo del profilo/una risposta standard abbinata per
sottostringa), `file` (allega il PDF compilato, se il campo è riconosciuto come resume/cover
letter E un PDF esiste), o `skip` con una ragione specifica — **mai** per `select`/`radio`/
`checkbox`, sempre segnalati per completamento manuale (vedi D9) → i campi `fill`/`file` vengono
davvero scritti nella pagina reale (`locator.fill()`/`setInputFiles()` — mai `.click()` su nulla
che somigli a un invio) → screenshot a pagina intera (`page.screenshot({fullPage:true})`) → salvato
(`documents`, `kind='apply_preview'`, `format='png'`, `content` = il report JSON, `fileUrl` = lo
screenshot su `lib/file-storage.mjs`).

```bash
curl -b session.txt -X POST http://localhost:3000/apply/<applicationId>/prepare
# {"documentId": "...", "report": {"formUrl": "...", "fields": [...], "filledCount": N, "skippedCount": M}}

curl -b session.txt http://localhost:3000/apply/<applicationId>                # l'ultimo report
curl -b session.txt http://localhost:3000/apply/<applicationId>/screenshot -o preview.png
```

**Verificato dal vivo contro una pagina di produzione reale, non un fixture:** un'offerta Anthropic
reale su Greenhouse (`job-boards.greenhouse.io/anthropic/jobs/5101378008`) — la classificazione è
stata forzata manualmente a `'auto'` per il test, perché nessuno dei 3 casi reali già classificati
dalla Fase 5 lo è (`assisted`/`manual`/`manual`). Risultato reale: **28 campi rilevati**, **6
compilati correttamente** (First Name/Last Name dal nome utente "Dev User", Email dall'utente,
Phone e LinkedIn Profile dal profilo candidatura, e — significativo — "Why Anthropic?*" (una vera
`<textarea>` di domanda aperta) abbinata correttamente alla risposta standard salvata con pattern
`"why anthropic"`), **22 lasciati vuoti** ciascuno con una ragione precisa: ogni menu a tendina
custom-renderizzato (mai toccato), un campo file "Attach" (nessun PDF ancora compilato per questa
application), un campo `g-recaptcha-response` (mai avvicinato — è il token nascosto di reCAPTCHA),
e campi correttamente riconosciuti come "portfolioUrl"/"workAuthorization" ma lasciati vuoti perché
non ancora impostati nel profilo (mai un valore indovinato). Screenshot reale prodotto e verificato
sui byte (`%PNG`, 1280×5449px). Verificati anche tutti i percorsi di errore: `422` su un job non
analizzato o classificato diversamente da `auto`, isolamento cross-utente con un secondo utente
reale (`404` sia su prepare sia sul recupero screenshot), `401` senza sessione.

**Limiti onesti, non silenziosi:**
- **Nessun invio, per scelta esplicita** (D9) — questa iterazione si ferma all'anteprima.
- **Testato dal vivo su un solo vendor ATS** (Greenhouse) — Lever/Workday/altri non ancora
  verificati con un `mode='auto'` reale (nessuno dei casi reali disponibili in questo ambiente lo è).
- **Nessun retry o correzione assistita** per un campo `skip` — l'utente completa a mano sul sito
  reale, il sistema non riprova né suggerisce un valore.
- **Mapping per keyword, non per NLP** — un'etichetta di campo che non contiene una delle keyword
  riconosciute (email/phone/linkedin/github/portfolio/location/notice period/work authorization)
  finisce sempre in `skip`, anche se un umano capirebbe facilmente cosa chiede.

**Non recuperati via merge (D14 in `DECISIONS.md`):** un modulo `modules/documents` (ingestione
PDF path (b), import → CV canonico markdown) esisteva sul branch isolato — incompatibile con la
pipeline di tailoring D8 sopra (che legge solo `.tex`), non integrato. Vedi D14 per il dettaglio.
raggiunto lo stesso confine Anthropic reale di ogni altro modulo LLM di questo server (`401 invalid
x-api-key`, confermato nel log). **Un bug reale trovato e corretto:** il rifiuto per dimensione del
plugin multipart (già `413` di suo) veniva inghiottito dall'error handler generico e restituito come
`500` — corretto riconoscendo esplicitamente quel codice errore. Lato UI: un browser Playwright
reale ha verificato entrambi i flussi (import con la sola chiamata LLM mockata: textarea di
revisione precompilata → conferma → nuova riga in lista; attach-as-is contro il **backend reale**,
nessun mock: nuova riga con link di download funzionante) — confermato con screenshot.

**Limiti onesti, non silenziosi:**
- **Nessun render LaTeX/HTML** di un CV importato — resta solo markdown, stesso limite del resto di
  Fase 6.
- **`documents.fileUrl` resta inutilizzato per questo percorso** (D8): i bytes vivono in
  `fileData`/Postgres, non dietro uno storage esterno — una scelta esplicita finché Fase 9/Hosting
  non è stata affrontata, non un buco.

### `modules/chat` — chat per-application (D11.3 confermata, D12/D14 in `DECISIONS.md`, recuperata via merge)

Un livello **aggiuntivo** sopra la generazione one-shot di Fase 6 (`modules/tailor`) — il modale
Risultato/Differenze/PDF resta esattamente com'era, la chat si aggiunge sopra, non lo sostituisce.
Una conversazione per application (`applicationId` è la chiave, nessuna tabella "conversations" a
parte).

**Seed automatico a costo zero** (`seed.mjs`): ogni swipe destra innesca `triggerChatSeed`
(fire-and-forget, stesso pattern di `apply-analysis/trigger.mjs`), che scrive il messaggio di
apertura riusando il **report di valutazione già calcolato** dalla pipeline giornaliera — nessuna
chiamata LLM aggiuntiva. Se non esiste ancora una valutazione, un messaggio di fallback onesto lo
dice, senza inventare un riassunto. Idempotente: non fa nulla se la chat ha già messaggi.

**CV/cover letter restano azionabili anche da dentro la chat** (`POST /chat/:id/regenerate-cv`,
`.../regenerate-cover-letter`) come rigenerazione manuale — ma **dal 2026-08-07 (D17 in
`DECISIONS.md`, che sovrascrive esplicitamente questa stessa sezione com'era prima) lo stesso
swipe destra che innesca il seed della chat innesca ANCHE il tailoring automatico** di entrambi i
documenti (`modules/tailor/auto-trigger.mjs`, fire-and-forget, in parallelo e indipendente — vedi
sotto), su richiesta esplicita dell'utente che rovescia la scelta fatta in D9/D11.3 ("sempre
un'azione deliberata, mai due chiamate premium non gated su ogni like"). Le due route di
rigenerazione manuale chiamano `tailorCvForApplication`/`tailorCoverLetterForApplication` — le
stesse funzioni D8 di tailoring in-place (`run-cv-tailor.mjs`/`run-cover-letter-tailor.mjs`) che
l'auto-trigger chiama anche lui, nessuna logica duplicata — hanno perso il parametro
`extraInstructions` della formulazione originale (D8 non ha un punto di innesto equivalente) e il
risultato si vede dalla stessa `TailorActions` del Tracker, non da un modale aperto dalla chat.

**Q&A libera** (`POST /chat/:id`, `chat-prompt.mjs` + `run-chat.mjs`): tier **economy**, non premium
— a differenza delle azioni di generazione documento (singole, ad alto valore), una chat può avere
molti turni, stesso principio dell'imbuto economy→premium di D4 applicato a un nuovo tipo di
chiamata. `callModel` (`modules/llm/call-model.mjs`, D13) accetta un parametro `history`
opzionale — `chat_messages.role` combacia 1:1 con i ruoli dei messaggi dell'API Anthropic, quindi è
un passthrough diretto. Il messaggio utente viene salvato **prima** di chiamare il modello: se la
risposta fallisce, il messaggio resta comunque registrato (l'utente lo ha davvero inviato).

```bash
curl -b session.txt http://localhost:3000/chat/<application-uuid>                              # storico
curl -b session.txt -X POST http://localhost:3000/chat/<application-uuid> \
  -H 'content-type: application/json' -d '{"message": "..."}'                                  # Q&A
curl -b session.txt -X POST http://localhost:3000/chat/<application-uuid>/regenerate-cv         # rigenera CV (D8, in place)
curl -b session.txt -X POST http://localhost:3000/chat/<application-uuid>/regenerate-cover-letter  # rigenera cover letter (D8, in place)
```

**Verificato end-to-end prima del recupero via merge, non riverificato in questa forma fusa
(solo `tsc -b`/`oxlint`/`node --check` puliti — D14):** un vero swipe destra su un job senza
valutazione ha prodotto il messaggio di fallback corretto; un vero swipe su un job con una
valutazione reale seminata ha prodotto il messaggio con score/report corretti e trailer rimosso;
tutti i percorsi di errore con curl reali; la Q&A libera e le due azioni di rigenerazione hanno
raggiunto lo stesso confine Anthropic reale di ogni altro modulo LLM (`401 invalid x-api-key`), con
il messaggio utente salvato comunque nel caso della Q&A.

**Limiti onesti, non silenziosi:**
- **Nessun tool-use/agentic loop reale.** Il modello non decide autonomamente di generare un
  documento — sono due bottoni espliciti che l'utente preme. Non un tentativo mancato di function
  calling, una scelta di scope deliberata (D9).
- **Nessun guardrail automatico sulla Q&A libera** — a differenza dei documenti generati, una
  risposta conversazionale non ha la stessa forma da controllare contro le skill JD-gap; la regola
  "mai fabbricare" resta solo a livello di istruzione nel prompt, non di codice, per questo percorso.

### `modules/llm` — multi-LLM bring-your-own-key (D11.2 confermata, D13/D14 in `DECISIONS.md`, recuperato via merge)

Ogni chiamata LLM del server (evaluate, D8's tailor CV/cover letter, apply-email, chat) passa
ora da **un unico punto**, `call-model.mjs`'s `callModel({userId, ...})`, che risolve quale
provider/modello questo utente ha configurato (`resolve.mjs`) e dispatcha all'implementazione
giusta. **Da D18 (continuazione), ogni chiamata passa anche per `withTimeout()`** — nessuno dei
tre provider aveva mai un timeout proprio, e sotto pressione reale di rate-limit una chiamata
normalmente da ~20-30s può bloccarsi molto più a lungo; `LLM_CALL_TIMEOUT_MS` (default 30s)
garantisce sempre una risposta definita al chiamante. I vecchi client Anthropic-only (`evaluate/anthropic-client.mjs`, `gemini-client.mjs`,
`llm-client.mjs`) **non esistono più** — la logica Anthropic vive ora in
`llm/providers/anthropic.mjs`, parametrizzata per chiave invece di leggere
`config.llm.anthropicApiKey` direttamente. **Nota aggiunta in fase di merge (D14):** D8's
`run-cv-tailor.mjs`/`run-cover-letter-tailor.mjs` sono stati migrati a questo dispatcher durante il
recupero — non lo usavano ancora quando questo modulo fu scritto originariamente, perché D8 non
esisteva sul branch isolato. Un modulo `modules/documents` (ingestione PDF) esisteva anch'esso su
quel branch e sarebbe stato un sesto punto di chiamata — non recuperato (vedi D14), quindi oggi
sono cinque; `documentBase64` resta comunque nel dispatcher, dormiente.

**Tre provider effettivi** (`users.llmProvider`, enum, default `anthropic_hosted`):
- **`anthropic_hosted`** — nessuna riga di credenziali, usa la chiave di questo server (D4
  invariato).
- **`anthropic`** — chiave Anthropic propria dell'utente, stesso client/funnel del percorso hosted.
- **`gemini`** — chiave Google Gemini propria (`@google/genai`, nuova dipendenza).
- **`openai_compatible`** — copre **sia OpenAI reale sia un Ollama locale sia qualsiasi altro
  endpoint compatibile** (`openai` npm package, nuova dipendenza, `baseURL` configurabile).
  **Ollama non è un quarto provider**: la sua API HTTP è già compatibile OpenAI
  (`/v1/chat/completions`), quindi è lo stesso client puntato su un `baseUrl` diverso — verificato
  dal vivo (vedi sotto). **Lo stesso vale per OpenRouter** (`https://openrouter.ai/api/v1`,
  D18 continuazione) — verificato dal vivo con una chiave reale, zero modifiche al codice, solo
  `baseUrl`/`apiKey`/nomi modello nella credenziale. Ollama e OpenRouter condividono lo stesso slot
  di credenziale `openai_compatible` (una riga per utente) — passare dall'uno all'altro significa
  risalvarla, non tenerle entrambe attive.

**Storage e cifratura:** nuova tabella `llm_credentials` (una riga per `(userId, provider)`, mai per
`anthropic_hosted`) — un utente può tenere più provider salvati anche se solo uno è "attivo".
`crypto.mjs` cifra la chiave at-rest con **AES-256-GCM** (`node:crypto`, nessuna dipendenza nuova),
chiave master da `CREDENTIALS_ENCRYPTION_KEY` (nuova env var). La chiave in chiaro **non è mai
restituita al client**: `GET /me/llm-credentials` espone solo `hasApiKey: boolean` + metadati.

```bash
curl -b session.txt http://localhost:3000/me/llm-credentials                          # metadati, mai la chiave
curl -b session.txt -X PUT http://localhost:3000/me/llm-credentials/gemini \
  -H 'content-type: application/json' -d '{"apiKey": "..."}'                          # salva (non attiva)
curl -b session.txt -X PATCH http://localhost:3000/me \
  -H 'content-type: application/json' -d '{"llmProvider": "gemini"}'                  # attiva (richiede credenziali già salvate)
curl -b session.txt -X DELETE http://localhost:3000/me/llm-credentials/gemini         # elimina (torna a hosted se era attivo)
```

**Limiti onesti di v1 (non finti come equivalenti):**
- **Ingestione CV PDF resta Anthropic-only** — solo Claude supporta un blocco `document` nativo
  nell'API Messages; `DocumentNotSupportedError` (422) se l'utente ha un provider non-Anthropic
  attivo e prova a importare un PDF.
- **Nessuna configurazione di "reasoning effort" equivalente per Gemini/OpenAI-compatible** — il
  tier seleziona solo quale modello usare, non un tuning di ragionamento aggiuntivo (ogni provider
  ha un meccanismo diverso; implementarli tutti è fuori scope per v1).
- **`estimateCostUsd` resta popolato solo per i modelli Anthropic** (già progettato per restituire
  `null` su un modello non mappato — Gemini/OpenAI-compatible ottengono `costUsd: null` onesto).
- **Nessun modello di default per un endpoint personalizzato** — `openai_compatible` con un
  `baseUrl` custom (es. Ollama) senza `economyModel`/`premiumModel` espliciti lancia
  `LlmModelNotConfiguredError` (422) invece di indovinare un nome modello inesistente.

**Un terzo bug reale, trovato con una vera chiave Gemini fornita dall'utente il 2026-08-03 in
preparazione al test reale di stasera:** i default `gemini-2.5-flash`/`gemini-2.5-pro` restituivano
entrambi `404` ("no longer available to new users") da Google, pur comparendo ancora in
`ListModels` — mai verificato prima contro una chiave reale. Corretto puntando i default a
`gemini-flash-latest` per ENTRAMBI i tier: il modello pro/latest esiste ma il piano gratuito ha
quota `0` esplicita su di esso (`RESOURCE_EXHAUSTED`, non un rate-limit transitorio) — un default a
due livelli avrebbe reso ogni score ≥ soglia premium un `500` garantito per l'esatto caso d'uso
(free tier) che questo utente ha detto di voler usare stasera. Un utente su un piano Gemini a
pagamento può impostare `economyModel`/`premiumModel` propri sulla credenziale salvata (già
supportato). Verificato con una valutazione reale completa (Palantir, score 4.1, `200`) — vedi D13
in `DECISIONS.md` per il dettaglio completo.

**Due bug reali trovati e corretti durante la verifica precedente (con chiavi fittizie):**
1. Il controllo "documento PDF non supportato" usava una verifica di truthiness
   (`if (documentBase64 && ...)`), che un file di test vuoto ha bypassato silenziosamente
   (stringa vuota = falsy) raggiungendo Gemini invece di essere bloccato. Corretto con
   `documentBase64 !== undefined`.
2. Il bottone "Elimina" delle credenziali ha prodotto un `500` reale — la stessa classe di bug già
   corretta due volte in `apiFetch` lato frontend (POST/PUT/PATCH senza body + `content-type:
   application/json` → Fastify rifiuta), questa volta su `DELETE`. Un test diretto con curl ha
   confermato che **non è specifico del client**: `DELETE /search-profiles/:id` falliva
   identicamente contro il server reale — un bug latente preesistente in ogni route DELETE
   dell'app. Corretto **alla radice lato server**, non un terzo patch client: un
   `addContentTypeParser` globale in `app.mjs` tratta un body JSON vuoto come `{}` invece di
   lasciare che Fastify lanci l'errore, eliminando l'intera classe di bug per ogni client/metodo
   presente e futuro. Verificato che un body JSON reale continui a fare il parsing normale.

**Verificato end-to-end in questo ambiente, tutti e tre i provider fino al confine reale di
rete/API:** Anthropic hosted invariato (`401`); Gemini con chiave fittizia → raggiunto il vero
`generativelanguage.googleapis.com`, `API_KEY_INVALID`; OpenAI-compatible con chiave fittizia →
raggiunto il vero `api.openai.com`, `401 Incorrect API key provided`; lo stesso provider ripuntato
su un endpoint locale stile Ollama con modelli configurati → tentata una vera connessione a
`localhost:11434`, `ECONNREFUSED` (nessun Ollama in esecuzione qui) — stesso pattern "confine reale
raggiunto" di ogni altra verifica in questa sessione. Tutti i percorsi di errore verificati con curl
reali. Lato UI, un browser Playwright reale ha percorso l'intero ciclo: salvataggio credenziali
(mai esposte in chiaro), attivazione, ritorno a hosted, eliminazione — confermato con screenshot.

**Non recuperato via merge (D14 in `DECISIONS.md`):** il branch isolato aveva anche un
`modules/apply-execute` con un `submit.mjs` che clicca davvero "Submit application" su una pagina
Greenhouse reale (dietro un secondo endpoint `POST .../submit`, come "gate umano" via conferma
in-app). Contraddice direttamente D9 sopra — che resta l'unico modulo Fase 7 in vigore su questa
linea: **nessuna route che clicchi un bottone di invio su un sito reale esiste in questo backend.**

### `modules/contacts` — ricerca contatti via Apollo.io (`contacto`, D16)

Risponde al bottone "Trova contatto" nel Tracker: trova un recruiter/hiring-manager reale per
un'application, via Apollo.io (BYOK, non un servizio hosted condiviso) — deliberatamente distinto
dall'automazione LinkedIn/Indeed esclusa esplicitamente in D11.1 (vedi D16 in `DECISIONS.md` per la
distinzione).

- **`apollo-client.mjs`** — People Search poi Email Enrichment (al massimo 2 chiamate Apollo per
  lookup, solo per il candidato scelto), mai un'eccezione per "nessun risultato" (sempre
  `{contact: null, reason}` — `network_error`/`quota_exceeded`/`search_error_<status>`/
  `enrich_error_<status>`/`no_match`/`invalid_response`). Solo lo stato Apollo `'verified'` conta
  come email realmente utilizzabile (`parseEnrichedContact`), stessa regola già in vigore lato CLI
  (`apollo-lookup.mjs`).
- **`repo.mjs`** — CRUD BYOK su `apollo_credentials` (chiave cifrata AES-256-GCM, PK su `userId`,
  stesso pattern di storage di `modules/llm`) + upsert su `contact_lookups` (unico per
  `applicationId` — rieseguire il lookup sovrascrive il precedente).
- **`contact-draft-prompt.mjs` + `find-contact.mjs`** — orchestrazione: nessuna chiave salvata →
  `{found: false, reason: 'no_apollo_key'}` senza chiamare Apollo; un lookup riuscito con email
  verificata genera anche una bozza di messaggio LinkedIn + email, ancorata al report di valutazione
  dell'application per il contenuto ma con il guardrail anti-fabbricazione ancorato al **CV
  canonico** (bug plan-mandated trovato in review e corretto prima del primo commit — vedi D16 per
  il dettaglio: usare il report stesso per il guardrail lo neutralizzava, perché la sua sezione
  "Gaps:" nomina lo skill mancante).
- **`routes.mjs`** — `GET`/`POST /contacts/:applicationId` (`404` se l'application non esiste o non
  è dell'utente, stesso pattern di ownership di `modules/applications`). Le route
  `GET`/`PUT`/`DELETE /me/apollo-credential` vivono invece in `modules/settings/routes.mjs`
  (rispecchia `/me/llm-credentials`, stesso modulo) — non in questo file, nonostante la vicinanza
  concettuale.
- **`GET /applications`** estesa con un LEFT JOIN su `contact_lookups` (`contactProjection` in
  `modules/applications/repo.mjs`) — **contiene un bug reale trovato e corretto in Task 7, la stessa
  classe di sentinella Drizzle già nota altrove in questo progetto ma qui su una projection
  annidata**: Drizzle usa la PRIMA chiave dell'oggetto di projection come sentinella interna per "il
  LEFT JOIN ha trovato una riga" — con `name` (nullable) in prima posizione, un contatto Apollo
  reale senza nome faceva sparire l'intero oggetto `contact`, incluse email/linkedinUrl popolate.
  Fix: `emailVerified` (l'unico campo NOT NULL della projection) spostato come prima chiave — vedi
  D16 in `DECISIONS.md` per la diagnosi completa, inclusa una spiegazione errata ("limite di
  Drizzle") data da un primo tentativo di fix e scartata dopo verifica diretta contro Postgres.

```bash
curl -b session.txt -X PUT http://localhost:3000/me/apollo-credential -d '{"apiKey":"..."}'
curl -b session.txt -X POST http://localhost:3000/contacts/<applicationId>
# {"found":false,"reason":"search_error_401"}   — chiave invalida, confine reale Apollo raggiunto
```

**Verificato dal vivo in questa sessione (Task 11), stesso standard di verifica di ogni altro
modulo di questo progetto — fino al confine reale, non un mock:** login reale come
`dev@career-ops.local`, una chiave Apollo deliberatamente invalida salvata via la vera UI di
Impostazioni (`PUT /me/apollo-credential` → `200`, riga confermata con una query Postgres diretta),
click reale su "Trova contatto" (browser Chromium reale via Playwright) sull'application Hume AI
(con un'evaluation reale collegata) → `POST /contacts/:applicationId` → `200`,
`{"found": false, "reason": "search_error_401"}` — un `401` reale restituito da Apollo stesso (non
un errore di rete), la prova che la richiesta ha raggiunto davvero l'API reale e che l'ambiente ha
accesso outbound a internet. La UI ha mostrato esattamente questo ("Nessun contatto trovato
(search_error_401)"); `GET /applications` ha confermato `contact: null` per quell'application
(coerente — un lookup fallito non viene mai persistito), riconfermato con una query diretta su
`contact_lookups` (0 righe). **Non verificato:** un percorso `found: true` genuino (nessuna chiave
Apollo reale disponibile in questo ambiente, stesso limite di ogni altro confine esterno di questo
progetto) — solo il rifiuto e la meccanica di codice a valle sono stati esercitati dal vivo.

**Revisione finale sull'intero branch (dopo Task 11, prima del push): 2 bug Important trovati e
corretti, non plan-mandated — visibili solo guardando l'intera feature insieme, non nella review
scoped di un singolo task.** (1) `find-contact.mjs`'s `callModel(...)` non era protetta da
try/catch: un fallimento del provider LLM (chiave BYOK invalida, quota, rete) usciva fino alla
route come `500`, perdendo un contatto Apollo già trovato e già pagato in crediti invece di
persisterlo con `drafts: null`. Corretto avvolgendo solo quella chiamata, stesso stile della guardia
JSON.parse preesistente accanto — verificato con un test reale (`node --test`,
`--experimental-test-module-mocks`, Postgres reale). (2) `ContactModal.tsx` non mostrava mai
`contact.email`/`contact.linkedinUrl` a meno che non esistesse anche una bozza — sui due percorsi
dove le bozze sono intenzionalmente `null` (`emailVerified: false`; email verificata ma nessuna
evaluation ancora collegata) l'utente vedeva un contatto trovato senza nulla di azionabile. Corretto
rendendo entrambi sempre visibili, verificato dal vivo via Playwright con una risposta
`POST /contacts/:id` simulata. Vedi D16 in `DECISIONS.md` per il dettaglio completo, inclusi 15 gap
Minor deferred trovati tra Task 11 e questa revisione finale (nessuno bloccante — asimmetria nei
messaggi di errore di cifratura, nessun parametro `domain` inviato ad Apollo, interpolazione di
campi nullable senza fallback nel prompt delle bozze, e altri elencati in D16).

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
| `applications` | sì | `data/applications.md` — CRUD in `modules/applications` (Fase 8); vedi `modules/gmail` |
| `apply_analyses` | no (per job) | nuovo — output del classificatore auto/assistito/manuale (Fase 5) |
| `apply_executions` | sì | nuovo — tentativi di one-click apply (Fase 7 v1 — `modules/apply-execute`) |
| `llm_credentials` | sì | nuovo — credenziali BYOK cifrate at-rest (multi-LLM — `modules/llm`) |
| `email_events` | sì | digest inviati + risposte classificate — `modules/mail` + `modules/gmail` (Fase 3/3b) |
| `apollo_credentials` | sì | nuovo — chiave Apollo.io BYOK cifrata at-rest (ricerca contatti — `modules/contacts`, D16) |
| `contact_lookups` | sì (per application) | nuovo — un contatto Apollo salvato per `applicationId`, con bozze LinkedIn/email (`modules/contacts`, D16) |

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
      all'endpoint Anthropic vero (vedi `modules/pipeline` sopra).
- [x] Throttling per dominio (`modules/scan`'s `run-scan.mjs`, raggruppamento per provider id) —
      chiude il gap sopra. Verificato con uno scan reale sulle 100 aziende del template: stesso
      profilo di errori di prima, 5292 offerte scritte, tempo totale più basso (parallelismo tra
      provider diversi).
- [x] Route "impostazioni" reattiva (`modules/settings`, `GET`/`PATCH /me`) — chiude il gap sopra:
      una `PATCH` che tocca `digestHour`/`timezone`/`digestEnabled` richiama subito
      `upsertUserScheduler`/`removeUserScheduler`, verificato end-to-end ispezionando
      `queue.getJobSchedulers()` prima/dopo la chiamata, senza riavviare il worker.
- [x] Digest giornaliero via Resend + MJML, con link one-click firmati (Fase 3 — `modules/mail`,
      `modules/swipes`). Verificato end-to-end contro Postgres reale e l'endpoint reale di Resend
      (`validation_error — API key is invalid`, nessuna chiave reale nell'ambiente di build);
      durante la verifica corretto un bug reale (l'export di `mjml` è async dalla v5, non più
      sincrono). Ora include anche contenuti "follow-up in scadenza"/"risposte ricevute" (Fase 8,
      vedi sotto). Manca ancora: dominio con SPF/DKIM/DMARC verificato (setup account, non codice).
- [x] Ingestione risposte via Gmail OAuth (Fase 3b, opzionale — `modules/gmail`,
      `socialProviders.google` in `auth.mjs`). Classifica **e ora abbina** le risposte a
      un'application tracciata (`modules/applications`, Fase 8 — vedi sotto), verificato dal vivo
      contro Postgres reale (`confidence: "high"`, uuid corretto). Verificato fino al confine di un
      vero URL OAuth `accounts.google.com`; il fetch/classify reale di messaggi Gmail richiede un
      client OAuth Google Cloud vero (setup dell'utente, non creabile in questo ambiente) — questo
      limite resta, non aggravato dal matching (la logica di matching stessa è verificata).
- [x] Fallback Playwright per la liveness quando l'API ATS è inconclusiva (`modules/liveness`'s
      `browser-fallback.mjs`, riusa `liveness-browser.mjs` invariato). Verificato dal vivo: un job
      reale con URL temporaneamente sostituito da un non-ATS ha attivato il fallback, risultato
      corretto (`expired`/`insufficient_content`), `is_live` scritto su Postgres, confermato con
      query diretta; nessuna regressione sul percorso ATS veloce esistente.
- [x] Modulo `evaluate` verificato **end-to-end con una vera chiamata LLM completa** (D10,
      2026-07-25) — non con Anthropic (chiave reale autenticata ma account senza credito), ma con
      Gemini (`LLM_PROVIDER=gemini`, tier gratuito) tramite il nuovo dispatcher
      `modules/evaluate/llm-client.mjs`, condiviso anche da `modules/tailor`. Report A-G reale,
      score coerente, `costUsd` zero esplicito tracciato correttamente. **Resta aperto:** la stessa
      verifica non è mai stata fatta con Anthropic reale (serve credito sull'account), e
      `modules/tailor` non è stato riverificato dal vivo con Gemini in questa sessione (solo
      `modules/evaluate` lo è stato) — vedi `modules/evaluate` sopra e `DECISIONS.md` D10.
- [x] API per `applications` (Fase 8 — `modules/applications`, CRUD completo + auto-stamp di
      `appliedAt`/`followupSeedCandidate` sulla transizione a `applied`). Verificato end-to-end
      contro Postgres reale (create idempotente, isolamento cross-utente, validazione, delete).
      **I due consumer che questa API sblocca sono ora collegati:** contenuti "follow-up in
      scadenza"/"risposte ricevute" nel digest (`modules/mail`) e l'abbinamento delle risposte
      Gmail (`modules/gmail`) a una riga qui. Semplificazioni dichiarate: nessuno storico dei
      follow-up già inviati (vedi sezione `modules/applications` sopra), e un vero feed di
      "variazioni di stato" resta fuori (nessuna tabella di audit sulle transizioni ancora).
- [x] Fase 4 completa lato applicativo: kanban tracker, feedback loop (Fase 4.3 —
      `modules/swipes/insights.mjs`), Analytics (`modules/analytics`) e Settings
      (`modules/settings`) — vedi le sezioni sopra e `swipe-web/README.md` per il dettaglio
      frontend. Verificato end-to-end con Playwright reale contro Postgres reale, inclusi due bug
      reali trovati e corretti durante la verifica (vedi `swipe-web/README.md`'s changelog e la
      sezione `modules/swipes/insights.mjs` sopra). Restano aperti: touch reale su device fisico,
      "save for later" che risorge dopo N giorni.
- [x] Fase 5 completa lato backend + collegata al flusso swipe: classificatore auto/assistito/
      manuale (`modules/apply-analysis` + `lib/headless-browser.mjs`) — euristica per-vendor +
      ispezione Playwright del form reale, verificato dal vivo su 3 casi reali distinti
      (Greenhouse → `assisted`, Lever → `manual` con hCaptcha reale, Workday → `manual` istantaneo
      via euristica). Ora innescato automaticamente da uno swipe destra (binario dal 2026-08-07,
      D17 — non più anche "su", quella direzione non esiste più)
      (`modules/apply-analysis/trigger.mjs`, fire-and-forget) ed esposto nel tracker via LEFT JOIN
      (`modules/applications`). 3 bug reali trovati e corretti in totale (vedi sezioni
      `lib/headless-browser.mjs`, `modules/apply-analysis`, `modules/apply-analysis/trigger.mjs`
      sopra — incluso un processo server stantio che ha inizialmente mascherato il primo test del
      wiring).
- [x] Fase 5, continuazione: **rilevamento multi-step** (form-inspector.mjs's `inspectCurrentPage`
      cerca segnali di step senza mai cliccare "Next" — testo "step N of M", indicatore di
      progresso ARIA, bottone Next/Continue senza Submit sulla pagina — degrada un `auto` altrimenti
      earned ad `assisted`), verificato dal vivo (segnale corretto `true` su un vero form Workday a
      7 step, `false` su un vero posting Greenhouse single-page — nessun falso positivo). **Euristica
      di Livello 1 estesa**: `successfactors` aggiunto a `MANUAL_FORCED_PROVIDERS`, verificato dal
      vivo (login wall reale prima del form). Un blind spot reale è stato scoperto (non risolto) nel
      farlo: SmartRecruiters nasconde i suoi campi dentro shadow DOM, invisibili all'ispezione
      attuale — degrada comunque correttamente a `manual`, ma per il motivo sbagliato. Vedi la
      sezione `modules/apply-analysis` sopra per il dettaglio completo, incluso perché `csod`/
      `oraclecloud`/`avature`/`radancy`/`jibeapply` restano `unknown` (nessuna evidenza dal vivo
      raccolta in questa sessione, non un'omissione silenziosa) e perché `workable` non è stato
      aggiunto a nessun insieme (nessun `providers/workable.mjs` in questo fork). **Ancora aperto:**
      mappatura campo→profilo (già in parte Fase 7, vedi sotto), copertura euristica per gli altri
      provider noti ma non verificati dal vivo.
- [x] Fase 6, rifatta (D8 in `DECISIONS.md`): upload CV `.tex` singolo file +
      tailoring in place (`run-cv-tailor.mjs`) — riusa `lib/latex-content.mjs`'s `detectFamily`/
      `extractSlots`/`applyPatches` invariati (stessa meccanica di `modes/latex-tex.md`), patch
      generate dal modello premium entro un budget di ±5 caratteri per slot (stesso vincolo di
      `patch-latex-content.mjs`), guardrail anti-fabbricazione, compilazione via
      `generate-latex.mjs` (`compileOnly=true`). Verificato: upload multipart reale (family
      `resumeSubheading` rilevata, slot estratti da bullet reali), budget/guardrail/applyPatches
      verificati con dati reali, compilazione fallisce onestamente (nessun motore LaTeX in questo
      ambiente), HTTP reale fino allo stesso confine Anthropic di sempre (`401`), isolamento
      cross-utente.
- [x] Fase 6, rifatta: upload cover letter bundle a 3 file (`main.tex`+`info.tex`+`body.tex`) +
      tailoring in place (`run-cover-letter-tailor.mjs`) — riusa `lib/letter-content.mjs`'s
      `buildLetterManifest`/`applyLetterPatches` invariati (stessa meccanica di
      `modes/cover-letter-tex.md`): campi `per-application` patchati liberamente, campi
      `candidate-constant` mai toccati (un tentativo del modello fa fallire con `422`), `body`
      riscritto per intero (7 paragrafi, no trattini come punteggiatura), length-gate
      (`check-letter-length.mjs`, subprocess) riportato in risposta, non bloccante. Verificato:
      upload multipart reale (manifest corretto: 3 candidate-constant, 4 per-application), patch
      mechanics verificate con dati reali (campi cambiati vs preservati correttamente), guardrail
      cross-check contro il CV canonico quando esiste, HTTP reale fino allo stesso confine
      Anthropic, isolamento cross-utente.
      **Non ancora fatto (al momento):** template HTML (solo LaTeX per ora, scelta esplicita),
      retry automatico sul budget di ±5 caratteri, verifica con un motore LaTeX reale o una
      `ANTHROPIC_API_KEY` reale, interazione di upload file verificata con un browser automatizzato
      (solo `curl`).
- [x] Fase 6, vista diff prima/dopo: `GET /cv/canonical` + `GET /cover-letter/canonical` espongono
      il contenuto canonico; `swipe-web/`'s nuovo `DiffModal.tsx` (libreria `diff`/jsdiff,
      `diffLines`) confronta canonico vs tailorizzato — per il CV usa il contenuto già incluso
      nella risposta di `POST /:applicationId/cv`, per la cover letter recupera `info.tex`/
      `body.tex` tailorizzati via la route bundle. Zero LLM in questo passo. Verificato con un
      browser reale (canonico vero via `GET`, contenuto tailorizzato sintetico dato il confine
      Anthropic): il conteggio di righe aggiunte/rimosse/invariate nel DOM corrisponde esattamente
      alle differenze reali iniettate, per entrambi i tipi di documento.
- [x] Fase 7, one-click apply — scope ridotto a "solo compilazione + anteprima, mai invio" (D9 in
      `DECISIONS.md`, deciso esplicitamente con l'utente prima di scrivere codice, vista la
      superficie di rischio qualitativamente diversa — siti di terze parti reali). Nuovo modulo
      `modules/applicant-profile` (dati di form-filling, mai scritti da un LLM) + `modules/apply`
      (`field-inspector.mjs` per-campo, `field-mapper.mjs` puro zero-LLM, `run-prepare.mjs`
      orchestrazione). Gate rigido su `apply_analyses.mode === 'auto'`; mai un valore indovinato
      per select/radio/checkbox; nessuna route di invio esiste nel codice. Verificato dal vivo
      contro una vera offerta Anthropic su Greenhouse (classificazione forzata ad `auto` per il
      test, dato che nessuno dei 3 casi reali già classificati dalla Fase 5 lo è): 28 campi reali,
      6 compilati correttamente (incl. una risposta standard abbinata a una vera domanda aperta
      "Why Anthropic?"), 22 lasciati vuoti con ragione specifica, screenshot reale prodotto
      (1280×5449px, PNG valido), tutti i percorsi di errore verificati (`422` non-`auto`, `404`
      isolamento cross-utente, `401` senza sessione). **Non ancora fatto:** invio (per scelta
      esplicita), testato solo su Greenhouse (non Lever/Workday/altri con un `mode='auto'` reale),
      nessun retry/correzione assistita per un campo saltato.
- [x] Fase 6, retry automatico sul budget CV (chiude il gap lasciato aperto dalle due voci sopra):
      `tailorCvForApplication` non fallisce più con `422` alla prima patch fuori dal budget di ±5
      caratteri — riprova solo gli slot in violazione fino a due volte
      (`buildCvPatchRetryPrompt`), e se anche dopo i retry una patch resta fuori budget scarta solo
      quello slot (`droppedSlots` nella risposta, con motivo) invece di bloccare l'intera
      tailoring. `LengthBudgetError` e il suo ramo `422` in `routes.mjs` sono stati rimossi, non
      più raggiungibili. Verificato end-to-end contro Postgres reale con l'SDK Anthropic
      monkey-patchato (`Messages.prototype.create`, non solo il confine di rete ma il *contenuto*
      della risposta, necessario per un percorso che dipende da cosa "risponde" il modello): tre
      scenari reali, tutti **PASS** — retry che rientra nel budget, retry esaurito con scarto
      corretto, retry che omette lo slot trattato come "invariato" — vedi `modules/tailor` sopra
      per il dettaglio. Frontend (`swipe-web/`'s `TrackerPage.tsx`): un badge ⚠️ con tooltip mostra
      gli slot scartati quando presenti, verificato con un browser reale (`window.fetch`
      monkey-patchato per la sola chiamata di tailoring, stesso trucco già usato per la vista diff).
- [x] Fase 6, ingestione CV in PDF — solo percorso (a) ("usa il mio PDF così com'è"):
      `uploadCanonicalCvPdf` salva un PDF già pronto come documento canonico (solo un controllo sui
      magic byte `%PDF-`, nessuna validazione strutturale completa); `getCanonicalDocument`
      esteso ad accettare sia `latex` sia `pdf_uploaded` per kind='cv' (l'upload più recente vince,
      i due percorsi sono mutuamente esclusivi, invariato per la cover letter); `tailorCvForApplication`
      rileva un canonico `pdf_uploaded` e si ferma **prima** della pipeline LLM — nessuna chiamata
      al modello, costo zero, copia semplicemente i byte in un nuovo documento per-application
      (`tailored: false` + `reason` nella risposta). Corretto anche un crash latente nel guardrail
      della cover letter (`classifySkillGaps(jdSkills, null)` se il canonico CV era un
      `pdf_uploaded` con `content: null`) con un controllo esplicito, stesso degradamento onesto già
      esistente per "nessun CV caricato affatto". Percorso (b) (parsing di un PDF verso un canonico
      modificabile) resta deliberatamente non costruito — più rischioso, feature diversa. Verificato
      in tre metà: meccanica pura contro Postgres reale (upload/rifiuto, "il più recente vince",
      short-circuit senza toccare l'SDK Anthropic), il fix del guardrail cover letter (con l'SDK
      Anthropic monkey-patchato, dato che quel percorso *fa* una chiamata LLM), e dal vivo via
      `curl` contro il server di sviluppo reale + un browser reale per la UI (nuova sezione upload
      in Impostazioni, nota "📎 PDF usato così com'è" al posto della vista diff nel Tracker) — vedi
      `modules/tailor` sopra per il dettaglio completo, incluso un promemoria operativo reale
      (processo server partito senza `--watch` da una sessione precedente, inizialmente mascherando
      la verifica).
- [x] **Apply-via-email aggiunta** (D11.4 in `DECISIONS.md`, recuperata via merge — D14): quarto
      verdetto 🟣📧 `email` nel classificatore Fase 5 (rilevamento mailto: DOM + fallback JD-text) +
      `apply-email-prompt.mjs`/`run-apply-email.mjs` (porto semplificato della variante
      `hr_application` di `modes/email.md`), integrata senza conflitto concettuale con D8 (percorso
      indipendente, mai un CV/cover letter). Verificata end-to-end **prima** del recupero, fino
      allo stesso confine Anthropic reale e con un browser Playwright reale per
      badge→bottone→modale→copia-appunti — **non riverificata dopo il merge** (solo `tsc -b`/
      `oxlint`/`node --check` puliti).
- [x] **Chat per-application aggiunta** (`modules/chat`, D11.3 confermata, D12/D14 in
      `DECISIONS.md`, recuperata via merge): seed a costo zero riusando il report di valutazione,
      Q&A libera (tier economy), rigenerazione CV/cover letter deliberata (mai automatica allo
      swipe) — le azioni "rigenera" chiamano ora le funzioni D8 di tailoring in-place, non le
      funzioni da-zero della formulazione originale (perso `extraInstructions`, D8 non ha un punto
      di innesto equivalente). Verificata end-to-end **prima** del recupero fino al confine
      Anthropic reale — **non riverificata dopo il merge**.
- [x] **Multi-LLM bring-your-own-key aggiunto** (D11.2 confermata, D13/D14 in `DECISIONS.md`,
      recuperato via merge): `modules/llm` — dispatcher unico (`call-model.mjs`) per 3 provider
      effettivi (Anthropic BYOK, Gemini, OpenAI-compatible che copre anche Ollama locale),
      credenziali cifrate at-rest (AES-256-GCM). D8's `run-cv-tailor.mjs`/`run-cover-letter-tailor.mjs`
      migrati a questo dispatcher durante il recupero (non lo usavano quando fu scritto
      originariamente). Verificato end-to-end **prima** del recupero fino al confine reale di
      ciascun provider — **non riverificato dopo la migrazione di D8 al dispatcher**. **Non
      recuperati** (D14): un `modules/documents` (ingestione PDF path (b), incompatibile con D8) e
      `modules/apply-execute`'s submit reale (contraddice D9).
- [x] Fase 9 (parziale, essenziale per un test reale via Codespace, recuperata via merge — D14):
      niente deploy esterno — porte del
      Codespace esposte (`private`, richiede l'autenticazione GitHub del proprietario) per
      raggiungere l'app da un laptop reale. Corretto un bug reale critico trovato PRIMA che potesse
      rompere silenziosamente l'autenticazione stasera: il cookie di sessione di better-auth di
      default è `SameSite=Lax`, che i browser non inviano su `fetch()`/XHR cross-origin (solo su
      navigazione top-level) — esattamente la forma di ogni chiamata autenticata di `swipe-web`
      quando frontend e backend sono su due sottodomini Codespace forwardati diversi. Corretto con
      un flag esplicito e opt-in (`AUTH_CROSS_ORIGIN_COOKIES`, mai dedotto da NODE_ENV/URL, così lo
      sviluppo locale su `localhost` non cambia comportamento silenziosamente) che imposta
      `SameSite=None; Secure`. Aggiunto anche `AUTH_TRUSTED_ORIGINS`/`AUTH_BASE_URL` per l'URL
      forwardato e `allowedHosts` in `vite.config.ts` (Vite 5+ rifiuta altrimenti l'header Host del
      proxy di forwarding). Verificato con curl reali (CORS riflesso correttamente, cookie
      `Secure; SameSite=None` nel `Set-Cookie`, origin non fidato → 403 distinto dal 401 di
      password sbagliata). **Non ancora fatto:** tutto il resto della Fase 9 (deploy reale,
      dominio/HTTPS proprio, hardening di produzione, osservabilità) — questo resta scope futuro,
      non necessario per un test personale da Codespace.
- [x] **Ricerca contatti Apollo.io per il mode `contacto` aggiunta** (D16 in `DECISIONS.md`,
      `modules/contacts`): BYOK Apollo (People Search + Email Enrichment), bottone "Trova contatto"
      nel Tracker + form chiave in Impostazioni, `GET /applications` esteso col contatto via LEFT
      JOIN. Nel farlo: un bug plan-mandated corretto prima del primo commit (il guardrail
      anti-fabbricazione della bozza doveva ancorarsi al CV canonico, non al report di valutazione),
      e un bug reale in Task 7 (stessa classe di sentinella Drizzle su una projection annidata già
      nota altrove in questo file, qui su `contactProjection` — un contatto reale senza nome faceva
      sparire l'intero oggetto). Verificato end-to-end fino allo stesso confine reale di ogni altro
      modulo (login reale, chiave Apollo deliberatamente invalida salvata via la vera UI, click
      reale su "Trova contatto" → `401` reale restituito da Apollo, `GET /applications` coerente,
      nessuna riga persistita per un lookup fallito — confermato con query Postgres dirette). **Nella
      revisione finale sull'intero branch (dopo Task 11), 2 bug Important in più trovati e corretti**
      prima del push: una `callModel` non protetta poteva far perdere un contatto Apollo già trovato
      (già pagato in crediti) su un fallimento LLM; il modale del contatto non mostrava mai
      email/LinkedIn a meno che non esistessero anche le bozze — entrambi corretti, verificati dal
      vivo, 0 breakage nella re-review. **Non verificato:** un percorso `found: true` genuino
      (nessuna chiave Apollo reale disponibile in questo ambiente) — vedi `modules/contacts` sopra e
      D16 in `DECISIONS.md` per il dettaglio completo, inclusi 15 gap Minor deferred non bloccanti.
- [ ] Tutto il resto: upload HTML oltre a LaTeX (Fase 6, scelta esplicita non ancora ripresa),
      altri vendor ATS oltre Greenhouse e la classe 🟡 ASSISTITO (Fase 7), invio con conferma
      esplicita (Fase 7, mai costruito su questa linea per scelta — D9), deploy di produzione
      completo (Fase 9) — vedi [ROADMAP-APP.md](../ROADMAP-APP.md)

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
