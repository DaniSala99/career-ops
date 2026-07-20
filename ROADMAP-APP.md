# Roadmap — Da career-ops a "Job Swipe": app + servizio mail

> Obiettivo: trasformare career-ops (CLI local-first, human-in-the-loop) in un servizio che ogni giorno
> cerca le migliori offerte secondo i criteri dell'utente, analizza il processo di application
> (auto-applicabile vs. controllo umano), adatta CV e cover letter alla job description,
> traccia tutte le application — con una UX di scoperta simile allo swipe di Tinder.
>
> Questo documento è la roadmap originale. Ogni fase spiega cosa fare, perché, cosa si riusa dal
> progetto esistente e quali sono i punti critici.
>
> **Stato attuale:** la Fase 1 (sezione 1 + primi due moduli) è avviata in [server/](server/) —
> vedi [server/DECISIONS.md](server/DECISIONS.md) per le decisioni prese e
> [server/README.md](server/README.md) per cosa è già testato end-to-end (backend Fastify,
> schema Postgres multi-utente, scan e liveness reali contro dati veri) e cosa manca ancora.

---

## 0. Il punto di partenza: cosa hai già in mano

Career-ops non è un prototipo: gran parte del "motore" del futuro servizio esiste già come script Node.js.
La conversione è soprattutto un lavoro di **ri-orchestrazione**, non di riscrittura.

| Capacità richiesta dall'app | Asset esistente | Stato |
|---|---|---|
| Ricerca offerte sui portali | `scan.mjs` + `providers/` (Greenhouse, Ashby, Lever, BambooHR, Teamtailor, Workday, Breezy, RSS) — zero token LLM | ✅ Pronto, va solo schedulato |
| Ricerca keyword-first su tutto l'ATS | `scan-ats-full.mjs` | ✅ Pronto |
| Verifica che l'offerta sia ancora attiva | `check-liveness.mjs`, `liveness-core.mjs`, `liveness-api.mjs` | ✅ Pronto |
| Deduplica e storico scansioni | `data/scan-history.tsv`, `fingerprint-core.mjs`, `detect-reposts.mjs` | ✅ Pronto |
| Valutazione/scoring dell'offerta | `modes/oferta.md` + `modes/_shared.md` (blocchi A–G, score 1.0–5.0) + evaluator standalone (`gemini-eval.mjs`, `openai-eval.mjs`, `ollama-eval.mjs`) | ✅ Pronto — gli evaluator standalone sono la base perfetta per un backend, perché non richiedono una CLI interattiva |
| Skill-gap JD vs CV senza LLM | `jd-skill-gap.mjs` | ✅ Pronto |
| CV tailorizzato in LaTeX | `generate-latex.mjs`, `build-cv-latex.mjs`, `extract-latex-content.mjs`, modalità `latex-tex` | ✅ Pronto (il tuo percorso attuale) |
| CV in HTML → PDF | `templates/cv-template.html`, `generate-pdf.mjs` (Playwright), `build-cv-html.mjs` | ✅ Pronto |
| Cover letter | `generate-cover-letter.mjs` | ✅ Pronto |
| Tracking application | `data/applications.md` + `set-status.mjs`, `merge-tracker.mjs`, `dedup-tracker.mjs`, `verify-pipeline.mjs` | ✅ Pronto (ma su file, vedi Fase 1) |
| Follow-up e cadenze | `followup-cadence.mjs`, `followup-seed.mjs`, `data/follow-ups.md` | ✅ Pronto |
| Classificazione risposte via email | `reply-watch.mjs`, `paste-reply.mjs`, `invite-match.mjs` | ✅ Base solida per la parte "mail in ingresso" |
| Statistiche e pattern | `stats.mjs`, `analyze-patterns.mjs`, `funnel-velocity.mjs`, `salary-gap.mjs`, `upskill.mjs` | ✅ Diventeranno la sezione "analytics" dell'app |
| Compilazione form di application | modalità `apply` (guidata dall'AI con Playwright) | ⚠️ Esiste come modalità interattiva, va trasformata in servizio (Fasi 5–7) |

**Cosa invece NON esiste e va costruito da zero:**

1. Un **backend con API** (oggi tutto gira come script invocati a mano o da una CLI AI)
2. Un **database multi-utente** (oggi la fonte di verità sono file markdown/TSV)
3. Uno **scheduler** che gira ogni giorno senza intervento umano
4. Il **servizio mail** (digest giornaliero in uscita)
5. Il **frontend con swipe** (web/mobile)
6. Il **classificatore del processo di application** (auto vs. umano) come componente autonomo
7. L'**ingestione di CV PDF caricati dall'utente**
8. **Autenticazione, account, gestione criteri per-utente**

---

## 1. Decisione architetturale di fondo (da prendere PRIMA di scrivere codice)

### 1.1 File → Database

Career-ops ha una dottrina esplicita (ARCHITECTURE.md, issue #918): *i file sono canonici, i database sono derivati*.
Per un servizio multi-utente con scheduler questa dottrina **va invertita**: la fonte di verità diventa un database,
e i file (report markdown, CV LaTeX) diventano artefatti generati.

**Scelta consigliata:** PostgreSQL (o SQLite in fase MVP single-user) con queste entità principali:

```
users            → account, preferenze, criteri di ricerca, tier di spesa LLM
search_profiles  → criteri: titoli, keyword, località, remote policy, range salariale,
                   blacklist aziende, archetipi (l'equivalente di portals.yml + config/profile.yml per-utente)
jobs             → offerte trovate dallo scanner (dedup con fingerprint, come scan-history.tsv)
evaluations      → score + report strutturato per (user, job) — l'equivalente di reports/*.md
swipes           → decisioni dell'utente: like / skip / super-like + timestamp (alimenta il feedback loop)
applications     → il tracker: stato canonico (Evaluated/Applied/Responded/Interview/Offer/Rejected/...),
                   riusa la macchina a stati di templates/states.yml
documents        → CV base dell'utente (markdown canonico + eventuale .tex + PDF caricato),
                   versioni tailorizzate per application
apply_analyses   → risultato della classificazione del processo di application (Fase 5)
email_events     → digest inviati, risposte classificate (reply-watch)
```

**Punto critico:** il formato canonico interno del CV deve restare **markdown strutturato** (l'attuale `cv.md`).
Tutto il tailoring del progetto ragiona su markdown; LaTeX, HTML e PDF sono *render*. Il PDF caricato
dall'utente andrà *convertito verso* questo formato (vedi Fase 6), non usato direttamente.

### 1.2 Dove gira l'AI

Oggi il "cervello" è la CLI AI che legge `modes/*.md`. Nel servizio non c'è una CLI: serve chiamare
direttamente le **API LLM** dal backend. Fortuna: gli evaluator standalone (`openai-eval.mjs`,
`gemini-eval.mjs`, `ollama-eval.mjs`) dimostrano già come eseguire lo scoring di `modes/_shared.md`
senza CLI interattiva. La strada è:

- I prompt restano nei file `modes/*.md` (già scritti, già raffinati) → diventano *prompt template* del backend
- Il backend li compone con i dati utente e chiama l'API del modello scelto (tier economy/standard/premium,
  concetto già presente in `config/profile.yml → spend_tier`)
- **Attenzione ai costi:** con N utenti × M offerte/giorno la valutazione LLM è la voce di costo dominante.
  Mitigazioni: pre-filtro zero-token (`jd-skill-gap.mjs` + filtri titolo/località dello scanner scartano
  l'80% delle offerte prima di toccare l'LLM), caching della JD, modelli economici per il primo passaggio
  e modello premium solo per le offerte che superano una soglia.

### 1.3 Monolite modulare, non microservizi

Per un progetto di questa taglia: **un solo backend Node.js** (il progetto è già tutto ESM `.mjs`)
con moduli interni (scanner, evaluator, tailor, apply-analyzer, mailer, tracker) + una coda di lavori.
Microservizi solo se/quando servirà scalare davvero.

**Stack consigliato:**

- **Backend:** Node.js + Fastify (o NestJS se preferisci struttura imposta) — riuso diretto degli `.mjs` esistenti
- **Coda/scheduler:** BullMQ + Redis (job giornalieri, retry, rate-limiting verso ATS e LLM)
- **DB:** PostgreSQL + Drizzle/Prisma
- **Browser automation:** Playwright (già dipendenza del progetto)
- **Mail out:** Resend / Postmark / SES + template MJML o react-email
- **Mail in (risposte recruiter):** Gmail API / IMAP + la logica di `reply-watch.mjs`
- **Frontend:** PWA React (Vite) o app Expo/React Native se vuoi le app store — per lo swipe una PWA mobile-first è più che sufficiente all'inizio
- **LaTeX nel cloud:** container Docker con `pdflatex`/`tectonic` (tectonic è più leggero e riproducibile) — `generate-latex.mjs` già valida e compila

---

## 2. Le fasi

### Fase 1 — Estrarre il motore: backend + database (fondamenta)

**Obiettivo:** il core di career-ops gira come servizio, senza CLI, su un DB.

1. **Creare il backend** (repo nuovo o cartella `server/` nel fork) con Fastify e struttura a moduli:
   `modules/scan`, `modules/evaluate`, `modules/tailor`, `modules/track`, `modules/mail`, `modules/apply`.
   — ✅ fatto: [server/](server/), vedi [server/DECISIONS.md](server/DECISIONS.md).
2. **Schema DB** come da §1.1, con migration. — ✅ fatto: `server/src/db/schema.mjs`, 9 tabelle,
   migration generate e applicate con successo su Postgres reale.
3. **Wrappare gli script esistenti come moduli importabili.** Molti script hanno già output JSON
   (`stats.mjs`, `followup-cadence.mjs`, `jd-skill-gap.mjs`, `doctor.mjs`...): il pattern è separare
   la logica dalla lettura/scrittura file, così la stessa funzione può leggere dal DB.
   Ordine consigliato: prima `providers/` + `scan.mjs` (già quasi puri), poi liveness, poi il tracker.
   — ✅ `providers/` e liveness fatti e testati end-to-end (5288 offerte reali scritte su Postgres
   in un run di scan; liveness check reale verificata contro un job scansionato — dettagli in
   [server/README.md](server/README.md)). Tracker ancora da fare.
4. **Porting del tracker:** la macchina a stati di `templates/states.yml` e le regole di `set-status.mjs`
   (stati canonici, guardie sui passaggi) diventano vincoli applicativi + constraint DB.
   I report di valutazione si salvano come JSON strutturato (il `## Machine Summary` YAML dei report
   attuali è già lo schema giusto) + un render markdown per la visualizzazione. — ⏳ non ancora fatto.
5. **API REST/tRPC minime:** CRUD criteri di ricerca, lista jobs, dettagli evaluation, stato application.
   — ⏳ solo `POST /scan` e `POST /liveness/:jobId` esistono finora.
6. **Autenticazione:** anche se parti single-user, metti subito un layer auth (es. Lucia/Auth.js o Clerk):
   retrofittarlo dopo è molto più costoso. — ⏳ non ancora fatto, schema già predisposto con `user_id`
   ovunque (vedi DECISIONS.md D1).

**Output della fase:** `POST /scan` trova offerte e le salva nel DB; `POST /evaluate/:jobId` produce
uno score; il tracker vive nel DB. Nessuna UI ancora, si testa via API.

**Effort indicativo:** 2–4 settimane. È la fase meno appariscente ma decide la qualità di tutto il resto.

---

### Fase 2 — Scheduler: la ricerca giornaliera automatica

**Obiettivo:** ogni giorno, per ogni utente, il sistema cerca-filtra-valuta senza intervento umano.

1. **Job giornaliero per utente** (BullMQ, cron per-utente con orario configurabile, fuso dell'utente):

   ```
   scan (zero-token, tutti i provider del search_profile)
     → dedup contro fingerprint storici (fingerprint-core)
     → filtro titolo/località/blacklist (logica portals.yml, zero-token)
     → liveness check (zero-token)
     → pre-score senza LLM (jd-skill-gap: quante skill richieste matchano il CV?)
     → valutazione LLM SOLO delle sopravvissute (tier economico)
     → seconda passata col modello premium solo per score ≥ soglia (es. 3.8)
     → salvataggio in jobs + evaluations, stato "da presentare all'utente"
   ```

2. **Rate limiting e cortesia:** gli endpoint ATS sono pubblici ma non vanno martellati — coda globale
   condivisa tra utenti con throttling per dominio, cache condivisa delle JD (la stessa offerta valutata
   per 50 utenti si scarica una volta sola; la *valutazione* invece è per-utente perché dipende dal CV).
3. **Budget guard:** tetto di spesa LLM per utente/giorno (dal `spend_tier`); superato il tetto, le offerte
   restanti finiscono in coda per il giorno dopo con nota nel digest.
4. **Ranking del giorno:** ordina per score e seleziona le top N (5–10) da mostrare nello swipe e nel digest.
   Meglio poche e buone: è la filosofia del progetto (soglia 4.0/5) e va preservata anche nell'app.

**Punto critico:** il "criterio specifico inserito dall'utente" è l'equivalente per-utente di
`portals.yml` + `config/profile.yml` + `modes/_profile.md`. Nel form di onboarding dell'app dovrai
raccogliere: titoli target e affini (il progetto ha la modalità `titles` per suggerirli dal CV!),
località/remote policy, range salariale, dimensione azienda, blacklist, deal-breaker.

**Effort:** 1–2 settimane sopra la Fase 1.

---

### Fase 3 — Il servizio mail (digest giornaliero)

**Obiettivo:** ogni mattina l'utente riceve una mail con le migliori offerte del giorno.

1. **Template digest** (MJML/react-email): per ogni offerta → azienda, ruolo, località, score con
   motivazione in una riga, badge "legittimità" (il Blocco G anti-scam esiste già nei report!),
   badge "auto-applicabile / serve revisione" (dalla Fase 5), e **deep-link diretti**:
   - "👀 Apri nell'app" → scheda swipe
   - "❤️ Mi interessa" / "✖️ Scarta" → azioni one-click via link firmato (token monouso), così l'utente
     può fare triage anche solo dalla mail senza aprire l'app
2. **Contenuti secondari del digest:** follow-up in scadenza oggi (`followup-cadence`), risposte
   ricevute e classificate (reply-watch), variazioni di stato.
3. **Infrastruttura:** dominio dedicato con SPF/DKIM/DMARC configurati da subito (la deliverability
   si costruisce, non si ripara), gestione bounce/unsubscribe (obbligatoria per legge), preferenze
   frequenza (giornaliera/settimanale/solo-se-score≥X).
4. **Mail in ingresso (fase 3b, opzionale ma preziosa):** collegando Gmail via OAuth, la logica di
   `reply-watch.mjs` + `invite-match.mjs` classifica automaticamente le risposte dei recruiter e
   propone l'aggiornamento di stato nel tracker. In assenza di Gmail resta il percorso manuale
   (`paste-reply`): incolli la mail nell'app.

**Effort:** 1 settimana per il digest in uscita; 1–2 settimane per l'ingestione risposte.

---

### Fase 4 — Frontend: lo swipe alla Tinder

**Obiettivo:** la scoperta delle offerte è uno stack di card da swipare.

1. **La card** (fronte): logo/azienda, ruolo, località/remote, range salariale se noto, **score grande
   e leggibile** con i 2–3 motivi principali ("match forte su X", "gap su Y", "salario sotto target").
   Tap per girarla → JD riassunta, blocchi della valutazione, verdetto legittimità, skill match/gap.
2. **I gesti:**
   - **Swipe sinistra = Scarta** → stato `Discarded`, e il motivo (chiesto ogni tanto, non sempre:
     "troppo junior? azienda? località?") alimenta il feedback loop
   - **Swipe destra = Mi interessa** → entra nella coda di preparazione: parte il tailoring
     CV/cover (Fase 6) e l'analisi del processo di application (Fase 5)
   - **Swipe su = Super-interesse** → priorità massima, tailoring col modello premium, notifica
     quando il pacchetto è pronto
   - **Tap su "salva"** → limbo "ci penso", riproposta dopo N giorni con liveness ri-verificata
3. **Il feedback loop (l'arma segreta):** ogni swipe è un segnale. Dopo K scarti con motivo simile,
   il sistema propone di aggiornare i criteri ("Hai scartato 5 offerte on-site: escludo on-site?").
   È la versione app della regola già scritta in AGENTS.md: *"After every evaluation, learn."*
   Tecnicamente: gli swipe aggiustano pesi di ranking per-utente (semplice: boost/penalty per
   feature; evoluto: un piccolo modello di preferenza) — **senza** toccare lo scoring assoluto,
   che deve restare onesto.
4. **Le altre schermate:** Pipeline/Tracker (kanban per stato: Applied → Responded → Interview → Offer),
   dettaglio application (report completo, documenti generati, storia follow-up), Analytics
   (`stats.mjs`, `analyze-patterns.mjs`, `funnel-velocity.mjs` hanno già tutto il calcolo),
   Impostazioni (criteri, CV, tier di spesa, orario digest).
5. **Tecnologia swipe:** PWA React + framer-motion (o react-tinder-card) è sufficiente e installabile
   su home screen; passa a Expo/React Native solo se vuoi push notification native e app store.

**Effort:** 2–3 settimane per swipe + tracker; +1–2 per analytics e rifiniture.

---

### Fase 5 — Analisi del processo di application (auto vs. umano)

**Obiettivo:** per ogni offerta che riceve un like, il sistema risponde a: *"posso applicare io con
un click, o serve l'umano?"* Questa è la parte più originale e va costruita bene.

1. **Classificatore a due livelli:**
   - **Livello 1 — euristica per vendor ATS (zero-costo, immediata):** l'URL rivela già molto.
     `boards.greenhouse.io` e `jobs.ashbyhq.com` → form standard prevedibili, quasi sempre
     auto-compilabili. `jobs.lever.co` → semplice. `myworkdayjobs.com` → multi-step con account
     obbligatorio, quasi mai full-auto. LinkedIn Easy Apply → richiede login (vedi rischi §3).
     Portali proprietari → ispezione necessaria.
   - **Livello 2 — ispezione Playwright del form (per i casi non ovvi):** un worker headless apre
     la pagina di application e produce un **inventario del form**: campi richiesti, tipo di ognuno
     (testo, upload, select, textarea libera), presenza di login wall, CAPTCHA, step multipli,
     domande custom ("Why do you want to work here?" richiede generazione + revisione umana;
     "Years of experience with Python" è auto-compilabile).
2. **Output della classificazione** (salvato in `apply_analyses`), tre classi:
   - 🟢 **AUTO** — form standard, tutti i campi mappabili da profilo+CV, niente CAPTCHA/login:
     il sistema può preparare TUTTO e la submission è un click di conferma dell'utente
   - 🟡 **ASSISTITO** — form compilabile ma con domande aperte o step ambigui: il sistema
     precompila e genera bozze delle risposte, l'utente rivede campo per campo e poi conferma
   - 🔴 **MANUALE** — login wall, CAPTCHA, ATS ostile, assessment integrato: il sistema consegna
     il "kit" (CV PDF, cover, risposte suggerite in un pannello copia-incolla) e l'utente applica a mano
3. **Riuso:** la modalità `apply` e `application-answers.mjs` contengono già la logica di generazione
   risposte; `browser-extract.mjs` e la regola "Offer Verification via Playwright" mostrano il pattern
   di navigazione affidabile.
4. **Manutenzione:** i form ATS cambiano; serve una suite di test contro form reali noti e un
   meccanismo di fallback (se la mappatura fallisce → degrada da AUTO ad ASSISTITO, mai errore silenzioso).

**Effort:** 2–3 settimane per euristica + inventario form; la mappatura auto-fill robusta è lavoro
continuo (è il cuore di prodotti interi tipo Simplify — non sottovalutarla).

---

### Fase 6 — Tailoring documenti: LaTeX, HTML, PDF caricato

**Obiettivo:** per ogni offerta "liked", CV e cover letter adattati alla JD, nel formato scelto dall'utente.

**Architettura chiave — un canonico, tre render:**

```
                          ┌─► render LaTeX (.tex → pdflatex/tectonic → PDF)   [il tuo percorso attuale]
cv canonico (markdown) ───┼─► render HTML (template → Playwright → PDF)       [già nel progetto]
        ▲                 └─► (nessun render: si allega il PDF caricato — vedi sotto)
        │
   ingestione PDF utente (parsing una tantum)
```

1. **Percorso LaTeX (esistente, il tuo focus attuale):** la modalità `latex-tex` tailorizza in place
   un `.tex` mantenuto a mano; `generate-latex.mjs` valida e compila. Nel servizio: l'utente carica
   il suo `.tex` (o usa `templates/cv-template.tex`), il tailoring LLM modifica solo contenuto
   (mai preambolo/struttura — regola già presente), compilazione in container, PDF in output.
   Serve un **diff visivo** prima/dopo nell'app: l'utente deve vedere cosa è stato cambiato.
2. **Percorso HTML (esistente):** `build-cv-html.mjs` + `generate-pdf.mjs`. È il default per chi
   non ha un `.tex` suo. Vale la stessa regola del diff.
3. **Percorso PDF caricato (nuovo):** qui serve chiarezza concettuale — **un PDF non si tailorizza**.
   Due opzioni oneste da offrire all'utente:
   - **(a) "Usa il mio PDF così com'è":** niente tailoring del CV, si allega tale e quale;
     il tailoring si concentra sulla cover letter e sulle risposte del form. Semplice, zero rischi.
   - **(b) "Importa il mio PDF":** parsing una tantum (estrazione testo+struttura, con LLM per
     ricostruire le sezioni) → diventa il CV canonico markdown → da lì in poi si usano i render
     HTML o LaTeX. L'utente **rivede e conferma** l'import (il parsing PDF sbaglia; mai far
     circolare un CV con dati corrotti dal parsing).
4. **Regola non negoziabile da preservare (dal progetto):** *"Keywords get reformulated, never
   fabricated."* Il tailoring riordina, riformula, enfatizza — **non inventa mai** esperienze o skill.
   `jd-skill-gap.mjs` esiste esattamente per questo: classifica le skill richieste in
   esistenti / supportate dal CV / gap, e i gap NON vengono aggiunti al CV. Nel servizio questa regola
   diventa un vincolo di prodotto (e un test automatico sul diff: nessuna skill nel CV tailorizzato
   che non sia nel canonico).
5. **Cover letter:** `generate-cover-letter.mjs` con i quattro angle prompt (why/problems/approach/tone)
   già definiti; nell'app diventano un mini-form opzionale prima della generazione, con default sensati.
6. **Storage versioni:** ogni application conserva i documenti esattamente come inviati
   (ne avrai bisogno al colloquio: "quale versione del CV ha in mano il recruiter?").

**Effort:** 1 settimana per orchestrare i percorsi esistenti nel backend; 1–2 settimane per
l'ingestione PDF fatta bene (parsing + review UI).

---

### Fase 7 — One-click apply (con gate umano)

**Obiettivo:** per le offerte classificate 🟢 AUTO, l'application parte con un solo click di conferma.

1. **Il flusso:**

   ```
   like → tailoring documenti (F6) → analisi form (F5) → precompilazione Playwright
     → SCREENSHOT/anteprima di ogni campo compilato mostrata all'utente nell'app
     → l'utente preme "Conferma e invia"  ← IL click
     → il worker esegue la submission → conferma salvata (screenshot della thank-you page)
     → tracker: Applied + followup-seed pianifica il primo follow-up
   ```

2. **Il gate umano è un requisito, non un limite.** Anche in modalità "one-click", il click è
   dell'utente e l'anteprima è completa. Motivi: (a) è la filosofia del progetto e la ragione per cui
   funziona — qualità, non spam; (b) molti ATS vietano esplicitamente la submission automatizzata
   nei ToS, e un flusso "l'utente rivede e conferma" è difendibile, un bot che spara application no;
   (c) un errore in un'application è irreversibile e pubblico verso il datore di lavoro.
3. **Livello "batch confirm" (compromesso spinto):** l'utente può confermare in blocco 5 application
   🟢 già riviste dalla stessa schermata — l'esperienza è "quasi automatica" ma ogni submission
   ha avuto occhi umani sopra.
4. **Cosa NON automatizzare mai:** creazione account sugli ATS, CAPTCHA (oltre che vietato, è il
   segnale esplicito che il sito non vuole bot), assessment/test integrati, LinkedIn Easy Apply
   con credenziali dell'utente gestite dal server (rischio ban dell'account dell'utente).
5. **Affidabilità:** ogni submission è un job in coda con retry SOLO prima del submit (mai retry
   dopo un submit ambiguo → rischio doppia application; in caso di esito incerto → stato "verifica
   manuale" con screenshot).

**Effort:** 2–4 settimane per i vendor principali (Greenhouse/Lever/Ashby), poi manutenzione continua.

---

### Fase 8 — Tracking, follow-up, ciclo di vita completo

**Obiettivo:** l'app chiude il cerchio: da "applicato" a "offerta" con il sistema che ti tiene in riga.

1. **Kanban del tracker** con gli stati canonici esistenti; transizioni validate (regole di `set-status.mjs`).
2. **Follow-up automatici suggeriti:** `followup-cadence.mjs` calcola quando; l'app notifica
   (push/mail) e propone una bozza di follow-up email — **bozza**, l'invio è dell'utente
   (o one-click con gate, coerente con la Fase 7).
3. **Risposte in ingresso** (da Fase 3b): classificate e agganciate all'application giusta
   (`invite-match.mjs` gestisce già i casi ambigui con ranking dei candidati).
4. **Chiusura del loop di apprendimento:** rejection e interview alimentano `analyze-patterns.mjs` →
   la sezione analytics mostra "dove funzioni e dove no" e suggerisce aggiustamenti ai criteri.
5. **Interview prep nell'app** (bonus): le modalità `interview/plan`, `interview/practice`,
   `interview/debrief` e la story bank sono già scritte — esporle nell'app quando un'application
   passa a `Interview` è valore quasi gratis.

**Effort:** 1–2 settimane (il calcolo esiste già tutto, è quasi solo UI).

---

### Fase 9 — Produzione: hardening, costi, deploy

1. **Deploy:** un VPS (Hetzner/Fly.io/Railway) basta a lungo: backend + Postgres + Redis + worker
   Playwright (container separato, è il componente più pesante) + container LaTeX.
2. **Sicurezza e privacy:** i dati trattati sono sensibilissimi (CV, storia lavorativa, aspettative
   salariali, email). Cifratura at rest, niente credenziali di terze parti salvate in chiaro,
   OAuth solo con scope minimi, cancellazione account completa. Se apri ad altri utenti in EU:
   GDPR (export dati, consenso, DPA con i provider LLM — verifica le data-retention policy delle API).
3. **Osservabilità:** ogni job schedulato logga esito e costo LLM; dashboard interna
   costi/utente/giorno; alert se un provider ATS inizia a fallire (cambiano spesso).
4. **Test:** il progetto ha `test-all.mjs` con 500+ check — la stessa cultura va portata nel backend,
   in particolare: golden test dello scoring (`eval-golden.mjs` esiste già!), test dei parser dei form
  ATS contro fixture salvate, test del vincolo "nessuna skill fabbricata" sul tailoring.

---

## 3. Rischi e punti d'attenzione (leggili prima di iniziare)

| Rischio | Impatto | Mitigazione |
|---|---|---|
| **ToS degli ATS / anti-bot** | Ban IP, application scartate, rischio legale | Gate umano sempre (F7), rate limiting, niente CAPTCHA-solving, niente login automation su account terzi |
| **Costi LLM fuori controllo** | Il servizio diventa insostenibile | Pipeline a imbuto zero-token→economy→premium (F2), budget cap per utente, cache JD condivisa |
| **Qualità → spam** | Se abbassi la soglia per "far vedere più card", diventi l'ennesimo spara-CV e i risultati crollano | Mantieni la soglia 4.0, poche card al giorno, il super-like come leva di focus |
| **Fabbricazione nel tailoring** | CV con skill inventate = danno reale all'utente | Vincolo di prodotto + test automatico sul diff (F6.4) |
| **Fragilità dei form ATS** | L'auto-apply si rompe in silenzio | Degradazione AUTO→ASSISTITO, screenshot di verifica, fixture test |
| **Deliverability email** | Il digest finisce in spam | Dominio dedicato, SPF/DKIM/DMARC dal giorno 1, double opt-in |
| **Parsing PDF impreciso** | CV canonico corrotto | Review obbligatoria dell'import (F6.3b) |
| **Scope creep** | Non arrivi mai all'MVP | Vedi §4: l'auto-apply è la fase 7, non la 1 |

---

## 4. Ordine consigliato e MVP

**MVP (6–8 settimane realistiche di lavoro focalizzato):** Fasi 1 → 2 → 3 (solo digest out) → 4 (solo swipe + tracker).

> Con l'MVP hai già il prodotto riconoscibile: ogni mattina una mail con le 5 migliori offerte,
> apri l'app, swipi, e per ogni like ottieni CV+cover tailorizzati (riusando i renderer esistenti
> con orchestrazione minima) e il link per applicare a mano. Il tracker si aggiorna.

**V2:** Fase 5 (classificazione auto/assistito/manuale) + Fase 6 completa (ingestione PDF) + Fase 3b (mail in ingresso).

**V3:** Fase 7 (one-click apply sui vendor principali) + Fase 8 completa + analytics.

**Regola d'oro per non perdersi:** ogni fase deve produrre qualcosa che usi TU sulla tua ricerca di
lavoro reale, subito. Career-ops è nato così (740 offerte reali) ed è il motivo per cui funziona;
la versione app deve crescere allo stesso modo.

---

*Documento generato come pianificazione — nessuna modifica operativa è stata fatta al progetto.*
