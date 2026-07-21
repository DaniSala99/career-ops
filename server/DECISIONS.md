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
