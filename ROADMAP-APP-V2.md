# Roadmap v2 — stato attuale, decisioni, dubbi aperti, prossimi passi

> Questo documento **non sostituisce** [ROADMAP-APP.md](ROADMAP-APP.md) — quello resta il piano
> originale con il ragionamento fase-per-fase, i rischi (§3) e la definizione di MVP (§4).
> Questo documento è l'**audit aggiornato**: cosa è stato verificato davvero (non presunto),
> ogni scelta presa nel farlo, ogni dubbio/rischio/cosa-da-testare-in-locale ancora aperta, e
> un piano dei prossimi passi che tiene conto di tutto questo. Scritto dopo aver completato
> Fase 1, Fase 2, Fase 3+3b, Fase 8 e una prima fetta di Fase 4 — vedi commit/sessioni precedenti.
>
> **Aggiornalo, non duplicarlo:** i dettagli di verifica end-to-end vivono nei rispettivi
> `server/README.md` / `swipe-web/README.md` / `server/DECISIONS.md` — qui c'è solo la sintesi
> con i pointer. Se scopri un dettaglio nuovo, aggiorna il README del modulo e poi rifletti qui
> solo la riga di sintesi, non il dettaglio completo.

## 1. Stato attuale per fase (verificato, non presunto)

| Fase | Stato | Verificato come | Cosa manca |
|---|---|---|---|
| **Fase 1** — backend, DB, auth, scan/liveness/evaluate/search-profiles | ✅ completa | End-to-end contro Postgres reale; scan reale (5288 offerte); liveness reale; evaluate fino al confine Anthropic (`401 invalid x-api-key`, nessuna chiave reale nell'ambiente) | Verifica con una vera `ANTHROPIC_API_KEY` (mai fatta finora — nessuna chiave in questo ambiente) |
| **Fase 2** — scheduler giornaliero (BullMQ) | ✅ completa | Scheduler registrati, run reale del worker fino ad Anthropic | Throttling per dominio (solo concorrenza globale oggi), route "impostazioni" reattiva per `bootstrapSchedulers()` |
| **Fase 3 + 3b** — digest mail, swipes, Gmail | ✅ completa | Digest fino al confine Resend reale (`validation_error`); Gmail OAuth fino a un vero URL `accounts.google.com` | Dominio con SPF/DKIM/DMARC (setup account, non codice); consenso OAuth Google reale mai completato (serve un browser umano + Console Google Cloud reale) |
| **Fase 8** — tracker (`applications`) | ✅ completa, anticipata rispetto al piano originale | CRUD completo verificato end-to-end; entrambi i consumer (digest, Gmail matching) collegati e verificati | Nessuno storico follow-up (`followup-cadence.mjs` non portato); nessun vero feed "variazioni di stato" |
| **Fase 4** — swipe UI (`swipe-web/`) | 🟡 prima fetta fatta | Auth, swipe deck (drag reale via mouse verificato, non solo bottoni), tap-to-flip detail view, tracker flat — tutto verificato con Playwright reale contro Postgres reale | Feedback loop (4.3), kanban (4.4), Analytics/Settings, PWA reale, **touch reale su device mai testato** |
| **Fase 5** — classificatore auto/assistito/manuale | ⬜ non iniziata | — | Tutto |
| **Fase 6** — tailoring documenti (LaTeX/HTML/PDF) | ⬜ non iniziata | — | Tutto (i renderer CLI esistono già, manca l'orchestrazione backend) |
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

- [ ] **`ANTHROPIC_API_KEY` reale** — l'intera pipeline di valutazione è verificata solo fino al
      confine della chiamata. Vedi `server/README.md`'s `modules/evaluate` per i passi esatti.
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

### Rischi/gap noti, a bassa urgenza ma da non dimenticare

- **Nessun test automatico** sul vincolo D1 ("ogni query per-utente filtra per `user_id`") —
  verificato a mano ripetutamente in questa sessione (isolamento cross-utente con due utenti
  reali, più volte), ma non c'è una suite che lo garantisca contro regressioni future.
- **`npm audit`**: 4 vulnerabilità moderate in una dipendenza transitiva di `drizzle-kit`
  (solo tooling locale, non codice di produzione) — non fixabile senza un downgrade rotto,
  da rivalutare quando `drizzle-kit` aggiorna la dipendenza a monte.
- **Nessun lavoro di questa roadmap è ancora committato in git.** `git status` mostra 12 file
  modificati + 2 cartelle nuove (`server/src/modules/applications/`, `swipe-web/` intera) tutti
  ancora nel working tree. Non è stato commesso perché non richiesto esplicitamente — ma è la
  prima cosa da valutare con l'utente prima di continuare ad accumulare altro lavoro non salvato.

## 4. Prossimi passi — ordine consigliato

Aggiorna l'ordine "MVP" del documento originale (§4) alla luce di cosa è stato fatto:

1. **Decidere sul lavoro non committato** (vedi sopra) — prima di aggiungere altro.
2. **Completare Fase 4** (chiude l'MVP originale, Fasi 1→2→3→4):
   - Kanban tracker (4.4) al posto della tabella piatta
   - Feedback loop (4.3) — gli swipe scartati aggiustano i criteri di ranking
   - Analytics/Settings screens
   - Test touch reale su device fisico
3. **Rifiniture backend aperte** (basso rischio, indipendenti, nessun impatto sul frontend):
   - Fallback Playwright per liveness `uncertain`
   - Throttling per dominio verso gli ATS
   - Route "impostazioni" che richiami `bootstrapSchedulers()` reattivamente
4. **Fase 5 — classificatore auto/assistito/manuale**: euristica per-vendor ATS + ispezione
   Playwright del form. Prossima fase "grande" del piano originale, propedeutica a Fase 6/7.
5. **Fase 6 — tailoring documenti** (CV/cover letter LaTeX/HTML, ingestione PDF).
6. **Fase 7 — one-click apply** (solo con gate umano esplicito, mai automatico — vedi i rischi
   §3 del documento originale: ToS ATS, CAPTCHA, doppia application).
7. **Fase 9 — hardening/deploy**, incluso **Hosting** (l'unica "decisione rimandata" ancora aperta).

**Promemoria dai rischi del documento originale (§3), ancora tutti validi e sempre più rilevanti
man mano che si entra in Fase 5/6/7:** ToS degli ATS e anti-bot (gate umano sempre), costi LLM
fuori controllo (imbuto già in D4, budget cap già in Fase 2 — tenerlo d'occhio quando arrivano
più utenti reali), qualità→spam (mai abbassare la soglia 4.0/5 per mostrare più card), nessuna
skill fabbricata nel tailoring (vincolo di prodotto da testare automaticamente in Fase 6, non solo
promesso), fragilità dei form ATS (degradazione AUTO→ASSISTITO, mai un errore silenzioso).
