# Report di sessione — 24 luglio 2026

> Report riassuntivo di una sessione di sviluppo autonomo sul branch `app-ready`, continuazione
> della roadmap "job swipe" multi-utente descritta in [ROADMAP-APP.md](ROADMAP-APP.md) e
> [ROADMAP-APP-V2.md](ROADMAP-APP-V2.md). Questo file è un riassunto ad alto livello per rileggere
> rapidamente cosa è successo e perché; il dettaglio di verifica end-to-end vive, come sempre, in
> `server/README.md`, `swipe-web/README.md` e `server/DECISIONS.md` — questo report non li
> duplica, punta a loro.

## 1. Sincronizzazione del repository

All'inizio sessione, il repository locale era disallineato da GitHub su due fronti:
- `origin/main` era stato riscritto a monte (force-update, storia diversa dalla `main` locale).
- Esisteva già un branch `app-ready` su GitHub (con Fase 1-5 del multi-user server + tutta la
  UI `swipe-web/`) mai scaricato in locale.

Risolto: `main` locale riallineata a `origin/main` (i due commit che aveva in più restano comunque
raggiungibili da `app-ready`, nessun lavoro perso), branch `app-ready` locale creato a tracciare
`origin/app-ready`. Lavoro di questa sessione svolto interamente su `app-ready`.

## 2. Fase 6 — tailoring documenti: una falsa partenza, poi la versione giusta

### 2.1 Prima versione (costruita, poi rimossa prima di essere committata)

Ho iniziato costruendo il completamento previsto dalla roadmap originale per la Fase 6: dato un
CV canonico in markdown, `modules/tailor` lo faceva riscrivere da un LLM per ogni candidatura, poi
un secondo passaggio LLM lo strutturava in JSON per i renderer HTML/LaTeX esistenti
(`build-cv-html.mjs`/`build-cv-latex.mjs`), producendo un PDF finale. Ho anche iniziato una wizard
a 4 domande per generare cover letter da zero, sullo stesso modello. Questa parte è stata
interamente verificata end-to-end (incluso un vero PDF renderizzato da Chromium) prima che
l'utente intervenisse.

### 2.2 Il capovolgimento

L'utente ha chiarito, in modo esplicito e non negoziabile:

> "Non voglio assolutamente che il programma faccia da zero cv e cover letter [...] deve essere
> l'utente a caricare una versione latex o html fatta da lui che poi il sistema vada ad
> aggiustare [...] ma non dovrà mai essere il sistema a crearli da zero!"

Tutto il codice della sezione 2.1 (`run-tailor.mjs`, `run-render.mjs`, `canonical-schema.mjs`,
la wizard cover-letter mai committata) è stato **rimosso nella stessa sessione**, prima di
comparire in un commit. Questa decisione è documentata come **D6, marcata superata** in
[server/DECISIONS.md](server/DECISIONS.md), non cancellata dalla cronologia.

### 2.3 La versione giusta — D8: upload + tailoring in place

Ricostruita da zero seguendo lo stesso principio che la CLI già applica in
`modes/latex-tex.md`/`modes/cover-letter-tex.md`: l'utente carica **il proprio file `.tex` già
scritto**, il sistema lo modifica **in place** (solo le sezioni di prosa estratte — bullet,
skill, campi per-candidatura — mai preambolo/macro/layout).

**CV** (`modules/tailor/run-cv-tailor.mjs`): upload di un singolo `.tex` (layout supportati:
`resumeSubheading`, `tabularx-itemize`, `LuxSleek-CV` — gli stessi tre della CLI). Per ogni
candidatura, i bullet/skill vengono patchati entro un budget di **±5 caratteri** (stesso vincolo
grafico di `patch-latex-content.mjs`), con guardrail anti-fabbricazione, poi compilato
(`generate-latex.mjs`).

**Cover letter** (`modules/tailor/run-cover-letter-tailor.mjs`): upload di un bundle a 3 file
(`main.tex`+`info.tex`+`body.tex`). I campi *per-application* di `info.tex` (destinatario,
azienda, città, saluto) sono patchati liberamente; i campi *candidate-constant* (nome, email,
telefono) non sono mai toccati; il `body` è riscritto per intero (7 paragrafi, mai un trattino
come punteggiatura); un length-gate post-compilazione (`check-letter-length.mjs`) verifica che la
lettera sia lunga "una pagina e mezza", non bloccante ma riportato in risposta.

Entrambi riusano **letteralmente invariata** la meccanica già validata della CLI
(`lib/latex-content.mjs`, `lib/letter-content.mjs`) — zero reinvenzione.

**Vista diff** (aggiunta subito dopo): due nuove route (`GET /tailor/cv/canonical`,
`GET /tailor/cover-letter/canonical`) + un componente frontend `DiffModal.tsx` (libreria
`diff`/jsdiff, confronto per righe) che mostra canonico vs tailorizzato prima di fidarsi di un
documento.

### 2.4 Verifica

Come da cultura del progetto: ogni pezzo verificato contro Postgres/Redis reali (Docker), mai
mock. Punti salienti:
- Upload multipart reale via `curl`: family/slot/manifest rilevati correttamente su fixture `.tex`
  realistiche.
- Guardrail anti-fabbricazione: verificato sia che lascia passare contenuto pulito, sia che
  **cattura correttamente una skill fabbricata iniettata di proposito**.
- HTTP reale fino allo stesso confine Anthropic di sempre (`401 invalid x-api-key`, nessuna chiave
  reale in questo ambiente) per entrambi i moduli.
- Isolamento cross-utente verificato con un secondo utente reale.
- Compilazione LaTeX: fallisce onestamente (nessun tectonic/pdflatex installato in questo
  ambiente) — mai un successo finto.
- UI (upload in Impostazioni, pulsanti Tailor CV/Cover letter nel Tracker, vista diff) verificata
  con un browser reale (Playwright via MCP), incluso un conteggio DOM di righe
  aggiunte/rimosse/invariate che corrisponde esattamente alle differenze iniettate.

## 3. Onboarding personale dell'utente (fuori roadmap, side task)

Durante la sessione l'utente ha fornito il proprio CV reale (PDF) e una cover letter reale (PDF,
per TAUW Italia — Ingegnere Ambientale). Emerso un fatto rilevante: il profilo reale dell'utente
(Daniele Sala, Environmental Engineer / Natural Risk Assessment) **non corrisponde** all'archetipo
di default del sistema (tarato per ruoli AI/automation, l'origine "santifer" descritta in
`AGENTS.md`).

Con conferma esplicita dell'utente, eseguito l'onboarding completo career-ops (file utente,
**mai committati**, gitignored per design):
- `cv.md`, `config/profile.yml`, `modes/_profile.md` — riscritti per il profilo reale
  (Natural Risk/Climate Risk Analyst, transizione verso progettazione bonifiche).
- `writing-samples/cover-letter-tauw.md` — la cover letter reale salvata come writing sample.
- `portals.yml` — filtri titolo per ruoli ambientali; 3 aziende verificate via web search (TAUW,
  Arcadis Italia, RINA Consulting) invece di lasciare la lista aziende AI/tech di default.
- `data/applications.md` — tracker vuoto inizializzato.
- Il CV canonico dell'utente di sviluppo nel Postgres locale aggiornato con i dati reali, utile
  anche per rendere più significativi i test delle feature app.

## 4. Fase 7 — one-click apply, iniziata con scope volutamente ridotto

### 4.1 La decisione presa prima di scrivere codice

Fase 7 è, per ammissione dello stesso piano originale, la fase a rischio più alto dell'intera
roadmap: qui il codice interagisce con siti di terze parti reali (moduli di candidatura ATS) e,
se estesa fino all'invio, spedirebbe candidature reali a datori di lavoro reali. Prima di scrivere
una riga di codice, ho segnalato esplicitamente questo rischio e proposto tre opzioni. L'utente ha
scelto la più conservativa:

**Solo compilazione + anteprima, mai invio automatico.** Documentato come **D9** in
`server/DECISIONS.md`. Non è un interruttore disattivabile: il codice per inviare una candidatura
semplicemente non esiste in questa iterazione.

### 4.2 Cosa è stato costruito

- **`modules/applicant-profile`** (nuova tabella `applicant_profiles`) — i dati che il
  form-filler usa: telefono, LinkedIn, GitHub, portfolio, località, permesso di
  lavoro/sponsorship, preavviso, più un elenco di "risposte standard" (pattern→risposta) per
  domande aperte ricorrenti. **Mai scritti da un LLM** — stesso principio del "mai fabbricare"
  applicato qui alle risposte di un modulo invece che al contenuto di un documento.
- **`modules/apply`**:
  - `field-inspector.mjs` — un cugino *per-campo* di `modules/apply-analysis/form-inspector.mjs`
    (Fase 5, che produce solo conteggi): apre la pagina reale, estrae per ogni campo
    label/name/type/id.
  - `field-mapper.mjs` (puro, zero-LLM) — decide per ogni campo: `fill` (valore noto dal profilo o
    dalle risposte standard, abbinato per sottostringa contro l'etichetta reale), `file` (allega
    un PDF di CV/cover letter già compilato per quella candidatura, se esiste), o `skip` con una
    ragione specifica. **Non tenta mai** di indovinare un valore per `select`/`radio`/`checkbox` —
    un valore sbagliato lì scrive un dato reale sbagliato in una candidatura reale, un fallimento
    peggiore di un campo vuoto notato subito nello screenshot.
  - `run-prepare.mjs` — orchestrazione: gate rigido su `apply_analyses.mode === 'auto'` (Fase 5),
    apre la pagina, mappa, **compila davvero** i campi mappati (`locator.fill()`/
    `setInputFiles()` — mai un `.click()` su nulla che somigli a un invio), screenshot a pagina
    intera, salvataggio.
  - Route: `POST /apply/:applicationId/prepare`, `GET /apply/:applicationId`,
    `GET /apply/:applicationId/screenshot`. Nessuna route di invio.
- **Frontend**: sezione "Profilo candidatura" in Impostazioni (dati + editor risposte standard);
  pulsante "📋 Prepara candidatura (anteprima)" nel Tracker, visibile solo sulle candidature
  classificate `auto`; `ApplyPreviewModal.tsx` — screenshot + tabella campo-per-campo, con un
  banner che dichiara esplicitamente che nessuna candidatura è stata inviata e un link al modulo
  reale per completarla di persona.

### 4.3 Verifica — contro una pagina di produzione reale, non un fixture

Nessuno dei 3 casi reali già classificati dalla Fase 5 in sessioni precedenti è `'auto'`
(Greenhouse→`assisted`, Lever→`manual`, Workday→`manual`) — per verificare il meccanismo di
compilazione ho **forzato manualmente** la classificazione di un'offerta Anthropic reale su
Greenhouse a `'auto'` (dichiarato esplicitamente come override di test, non un vero verdetto della
Fase 5). Risultato reale contro `job-boards.greenhouse.io/anthropic/jobs/5101378008`:

- **28 campi reali rilevati.**
- **6 compilati correttamente:** nome/cognome dal nome utente, email dall'account, telefono e
  LinkedIn dal profilo candidatura, e — il caso più significativo — la vera domanda aperta
  **"Why Anthropic?"** (una `<textarea>` reale sulla pagina) abbinata correttamente alla risposta
  standard salvata con pattern `"why anthropic"`.
- **22 lasciati vuoti**, ciascuno con una ragione specifica: ogni menu a tendina
  custom-renderizzato (mai toccato), un campo `g-recaptcha-response` (il token nascosto di
  reCAPTCHA — mai avvicinato), un campo di allegato (nessun PDF ancora compilato per quella
  candidatura), e campi correttamente riconosciuti come "website"/"visa sponsorship" ma lasciati
  vuoti perché quei valori non erano ancora impostati nel profilo (mai un valore indovinato).
- Screenshot reale prodotto e verificato sui byte (`%PNG`, 1280×5449px).
- Tutti i percorsi di errore verificati: `422` su un job non classificato `auto`, isolamento
  cross-utente con un secondo utente reale (`404` su prepare e su screenshot), `401` senza
  sessione.
- UI verificata con un browser reale: il pulsante compare solo sulle candidature `auto`, il modal
  di revisione mostra correttamente lo screenshot e la tabella dei campi, nessun errore console.

## 5. Decisioni architetturali (riferimento)

Tutte documentate con motivazione completa in [server/DECISIONS.md](server/DECISIONS.md):

| # | Decisione | Stato |
|---|---|---|
| D6 | Generazione da zero via LLM + seconda chiamata di strutturazione (CV/cover letter) | **Superseduta** — rimossa su richiesta esplicita dell'utente |
| D7 | Storage documenti renderizzati su disco locale (`lib/file-storage.mjs`) | Confermata, estesa con helper per directory (bundle cover letter) e riusata per gli screenshot Fase 7 |
| D8 | Mai generare da zero — upload + tailoring in place, riuso della meccanica CLI esistente | Attiva — sostituisce D6 |
| D9 | Fase 7: solo compilazione + anteprima, mai invio automatico | Attiva |

## 6. Cosa NON è stato fatto (limiti onesti, non silenziosi)

- Nessun invio di candidature (per scelta esplicita, D9).
- Fase 7 verificata dal vivo solo su Greenhouse (nessun caso reale `auto` disponibile per
  Lever/Workday/altri vendor).
- Solo LaTeX per l'upload CV/cover letter, non HTML (la CLI stessa non ha mai avuto un equivalente
  "bring your own template" per HTML).
- Nessun retry automatico quando i patch del CV superano il budget di ±5 caratteri.
- Nessuna verifica con un motore LaTeX reale (tectonic/pdflatex non installati in questo ambiente)
  né con una vera `ANTHROPIC_API_KEY` (nessuna chiave reale disponibile).
- Interazione di upload file non verificata con il browser automatizzato (limite dello strumento,
  non del codice) — verificata invece via `curl` multipart reale.
- `config/profile.yml`'s blocco `compensation` e `location.visa_status`/`location_flexibility`
  restano placeholder `TODO` — mai inventati numeri o dati non forniti dall'utente.
- Lista aziende in `portals.yml` limitata a 3 nomi verificati — va ampliata con altre ricerche
  mirate quando l'utente vorrà.

## 7. File modificati/aggiunti in questa sessione

Vedi il commit associato a questo report per l'elenco completo e il diff. In sintesi:
`server/src/modules/tailor/*` (riscritto), nuovi `server/src/modules/applicant-profile/*` e
`server/src/modules/apply/*`, `server/src/lib/file-storage.mjs` (esteso), `server/src/db/schema.mjs`
(+ 2 migration: `pdf`/`png` su `cv_format`, tabella `applicant_profiles`), `swipe-web/src/pages/*`,
nuovi `swipe-web/src/components/DiffModal.tsx` e `ApplyPreviewModal.tsx`, documentazione
(`server/README.md`, `server/DECISIONS.md`, `swipe-web/README.md`, `ROADMAP-APP-V2.md`,
`CLAUDE.md`). File utente personali (`cv.md`, `config/profile.yml`, `modes/_profile.md`,
`portals.yml`, `writing-samples/`, `data/applications.md`) **non committati** — gitignored per
design, come da `AGENTS.md`'s Data Contract.

## 8. Prossimi passi consigliati

1. Fase 7: invio con conferma esplicita (se/quando l'utente vorrà estendere oltre l'anteprima),
   test su altri vendor ATS reali, retry/correzione assistita per un campo saltato.
2. Fase 6: supporto HTML per l'upload, retry automatico sul budget CV, ingestione CV caricato in
   PDF (percorso diverso dall'upload `.tex`).
3. Fase 9: hardening/deploy, inclusa la decisione di hosting ancora aperta.

Vedi [ROADMAP-APP-V2.md](ROADMAP-APP-V2.md) per il piano aggiornato e completo.
