# career-ops server

Backend multi-utente del servizio "job swipe" costruito sopra il motore di
[career-ops](../AGENTS.md). Vedi [ROADMAP-APP.md](../ROADMAP-APP.md) per il piano completo
e [DECISIONS.md](DECISIONS.md) per le scelte architetturali già prese (§1 della roadmap).

Questo è lo scaffold della **Fase 1**: backend + database + i primi due moduli collegati
(scan e liveness, riusando `providers/`, `fingerprint-core.mjs` e `liveness-api.mjs` dalla root
del progetto). Evaluator LLM, mailer, scheduler e swipe UI arrivano nelle fasi successive.

**Testato end-to-end su infrastruttura Docker reale** (Postgres 17 + Redis 7, non mock): `/health`
verde, migration applicate, uno scan reale su 100 aziende ha scritto **5288 offerte** in Postgres,
e una liveness check reale su un job scansionato ha aggiornato correttamente `is_live` e
`liveness_checked_at`. Dettagli nelle sezioni sotto.

## Stack

- **Fastify** — server HTTP (D2)
- **PostgreSQL + Drizzle ORM** — fonte di verità multi-utente (D1)
- **Redis + BullMQ** — coda/scheduler (predisposto, non ancora usato in questo scaffold)
- **Anthropic API** — provider LLM di partenza per la pipeline di valutazione (D4, non ancora cablata)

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
└── src/
    ├── app.mjs           bootstrap Fastify + healthcheck
    ├── config.mjs        lettura e validazione (zod) delle env vars
    ├── redis.mjs         connessione Redis condivisa (per BullMQ, Fase 2)
    ├── db/
    │   ├── schema.mjs    tabelle Drizzle (vedi sotto)
    │   └── client.mjs    connessione Postgres + istanza drizzle
    └── modules/
        ├── scan/         wrapping di ../../providers/ — vedi sotto
        └── liveness/     wrapping di ../../liveness-api.mjs — vedi sotto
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

## Schema del database

Tabelle principali (dettagli e motivazioni nei commenti di `src/db/schema.mjs`):

| Tabella | Per-utente? | Corrisponde a (nel progetto CLI originale) |
|---|---|---|
| `users` | — | account + preferenze (spend_tier, orario digest) |
| `search_profiles` | sì | `portals.yml` + `config/profile.yml` + `modes/_profile.md` |
| `jobs` | no (globale) | `data/pipeline.md` + `data/scan-history.tsv` |
| `evaluations` | sì | `reports/{NNN}-*.md` (+ il blocco `## Machine Summary`) |
| `swipes` | sì | nuovo — alimenta il feedback loop di ranking (Fase 4) |
| `documents` | sì | `cv.md` / CV in LaTeX o HTML tailorizzati / PDF caricati |
| `applications` | sì | `data/applications.md` (stati vincolati a `templates/states.yml`) |
| `apply_analyses` | no (per job) | nuovo — output del classificatore auto/assistito/manuale (Fase 5) |
| `email_events` | sì | digest inviati + risposte classificate (`reply-watch.mjs`) |

**Regola non negoziabile (D1):** ogni query su una tabella per-utente filtra sempre per `user_id`.
Non esistono ancora test automatici che lo verifichino — vanno aggiunti prima di esporre qualunque
route reale sopra queste tabelle.

## Cosa manca ancora (prossimi passi della roadmap)

- [x] Infrastruttura Docker (Postgres + Redis) verificata end-to-end
- [x] Scan e liveness verificati con dati reali, non mock
- [ ] Libreria di autenticazione (orientamento: better-auth, self-hosted — vedi DECISIONS.md)
- [ ] Fallback Playwright per la liveness quando l'API ATS è inconclusiva (`uncertain`)
- [ ] Modulo `evaluate` che chiama l'API Anthropic con l'imbuto economy→premium
- [ ] Coda BullMQ per lo scan giornaliero per-utente + rate limiting condiviso (Fase 2)
- [ ] search_profiles reali da API (oggi il filtro esiste ma nessuna route CRUD lo popola)
- [ ] Tutto il resto: vedi [ROADMAP-APP.md](../ROADMAP-APP.md)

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
