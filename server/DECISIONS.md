# Decision Record — Sezione 1 della roadmap

> Decisioni architetturali prese il 2026-07-20, prima di scrivere codice.
> Riferimento: [ROADMAP-APP.md](../ROADMAP-APP.md) §1.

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

## Decisioni rimandate (esplicitamente)

| Tema | Quando si decide | Orientamento attuale |
|---|---|---|
| Libreria auth (better-auth vs Auth.js vs Clerk) | Fase 1, quando si implementa | better-auth (self-hosted, niente vendor lock) |
| Provider email transazionale | Fase 3 | Resend o Postmark |
| PWA vs Expo per lo swipe | Fase 4 | PWA React + framer-motion |
| Hosting | Fase 9 | VPS singolo (Hetzner/Fly.io) |
