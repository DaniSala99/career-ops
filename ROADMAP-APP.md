# Roadmap — career-ops "job swipe": stato attuale, decisioni, dubbi aperti, prossimi passi

> Questo è l'unico file di roadmap di questo fork (sostituisce il precedente piano originale
> fase-per-fase, tenuto fino ad ora come documento separato — vedi la git history di
> `ROADMAP-APP.md` prima di questo merge per il ragionamento fase-per-fase completo, i rischi e la
> definizione di MVP originali, se serve consultarli parola per parola). Questo documento è
> l'**audit aggiornato**: cosa è stato verificato davvero (non presunto), ogni scelta presa nel
> farlo, ogni dubbio/rischio/cosa-da-testare-in-locale ancora aperta, e un piano dei prossimi passi
> che tiene conto di tutto questo. Scritto dopo aver completato Fase 1, Fase 2, Fase 3+3b, Fase 8 e
> una prima fetta di Fase 4 — vedi commit/sessioni precedenti.
> **Aggiornato dopo una sessione successiva** che ha completato Fase 4 (kanban, feedback loop,
> Analytics, Settings), chiuso tutte e tre le rifiniture backend aperte (fallback Playwright
> liveness, throttling per dominio, route impostazioni reattiva) e avviato il backend di Fase 5
> (classificatore auto/assistito/manuale) — vedi §1/§3/§4 sotto per il dettaglio.
> **Aggiornato di nuovo nella stessa giornata:** una continuazione ha collegato Fase 5 al flusso
> swipe (innesco automatico + badge nel tracker) e avviato Fase 6 (tailoring CV in markdown, con
> guardrail anti-fabbricazione automatico) — vedi §1/§3/§4 sotto.
> **Aggiornato in una sessione successiva:** completato il render LaTeX/HTML/PDF di Fase 6
> (`run-render.mjs`, decisione D6/D7 presa esplicitamente con l'utente prima di scrivere codice —
> vedi `server/DECISIONS.md`), con verifica end-to-end in due metà (meccanica pura con dati
> sintetici, incluso un vero PDF renderizzato da Chromium; HTTP reale fino allo stesso confine
> Anthropic di sempre) e i due pulsanti di render nel Tracker verificati con Playwright reale.
> **Capovolto nella stessa sessione, subito dopo:** l'utente ha chiarito esplicitamente e in modo
> non negoziabile che il sistema non deve MAI generare un CV o una cover letter da zero — tutto il
> lavoro appena descritto (D6, `run-tailor.mjs`/`run-render.mjs`, più un wizard cover-letter mai
> committato) è stato rimosso nella stessa sessione. Fase 6 è stata ricostruita da capo come
> "upload + tailoring in place" (D8): l'utente carica il proprio CV/cover-letter `.tex` già scritto,
> il sistema patcha solo la prosa estratta per ogni application, riusando la stessa meccanica già
> validata dalla CLI (`modes/latex-tex.md`/`modes/cover-letter-tex.md`) — vedi §1/§3/§4 sotto per
> il dettaglio completo di questa ricostruzione.
> **Aggiornato di nuovo, stessa giornata:** avviata Fase 7 (one-click apply) con uno scope
> deliberatamente ridotto deciso esplicitamente con l'utente prima di scrivere codice — solo
> compilazione del modulo reale + anteprima screenshot, **mai invio automatico** (D9 in
> `server/DECISIONS.md`), perché questa fase tocca siti di terze parti reali, una superficie di
> rischio diversa da tutto il resto. Verificato dal vivo contro una vera offerta Anthropic su
> Greenhouse — vedi §1/§3/§4 sotto.
>
> **Aggiornato in una sessione successiva:** chiuso uno dei gap espliciti lasciati aperti da Fase 6
> (D8) — `tailorCvForApplication` non fallisce più con `422` alla prima patch CV fuori dal budget
> di ±5 caratteri; riprova solo gli slot in violazione (fino a due volte) e, se ancora fuori budget
> dopo i retry, scarta solo quello slot invece di bloccare l'intera tailoring (`droppedSlots` nella
> risposta, mai un fallimento silenzioso). Verificato end-to-end contro Postgres reale con l'SDK
> Anthropic monkey-patchato per controllare il contenuto delle risposte del modello (tre scenari,
> tutti passati) — vedi `server/README.md`'s `modules/tailor` per il dettaglio completo.
>
> **Aggiornato di nuovo:** chiuso anche il percorso (a) del secondo gap esplicito di Fase 6 —
> "ingestione CV in PDF" ora supporta caricare un PDF già pronto e allegarlo così com'è a ogni
> candidatura (`uploadCanonicalCvPdf`), senza tentare alcun tailoring (nessuna chiamata LLM, costo
> zero). Il percorso (b), più rischioso (parsing di un PDF verso un canonico modificabile), resta
> deliberatamente non costruito. Verificato end-to-end contro Postgres reale e, dal vivo, contro il
> server di sviluppo reale — che nel farlo ha rivelato che il processo server in ascolto su
> `:3000` era partito senza `--watch` (una sessione precedente l'aveva avviato con `node
> src/app.mjs` diretto), quindi nessuna modifica di questa sessione era effettivamente live finché
> non è stato riavviato correttamente — vedi `server/README.md`'s `modules/tailor` per il
> dettaglio completo.
>
> **Aggiornato in una sessione successiva:** chiuse due delle lacune esplicite di Fase 5 —
> rilevamento multi-step (`form-inspector.mjs` cerca segnali di step senza mai cliccare "Next",
> verificato dal vivo su un form Workday a 7 step e su un posting Greenhouse single-page, nessun
> falso positivo) ed estensione dell'euristica di Livello 1 (`successfactors` aggiunto a
> `MANUAL_FORCED_PROVIDERS`, verificato dal vivo con un vero login wall). Ha anche scoperto (e
> documentato, non aggirato) un blind spot reale: i campi di SmartRecruiters vivono in shadow DOM,
> invisibili all'ispezione attuale — vedi `server/README.md`'s `modules/apply-analysis` per il
> dettaglio completo.
>
> **Aggiornato di nuovo (2026-07-25) — primo test locale reale dell'utente:** l'utente ha creato
> una vera API key Anthropic per testare l'app; ha autenticato correttamente (primo superamento del
> confine `401` in questo progetto) ma l'account non aveva credito. Invece di aggiungere credito,
> l'utente ha scelto di passare a Gemini (tier gratuito, nessuna installazione — Ollama locale era
> l'altra opzione sul tavolo, scartata per non dover installare software) — vedi **D10** in
> `server/DECISIONS.md`. Risultato: `modules/evaluate` (e per estensione `modules/tailor`, stessa
> interfaccia condivisa) sono stati verificati **end-to-end con una vera chiamata LLM completa per
> la prima volta in assoluto**, non solo fino al confine della chiamata come ogni verifica
> precedente. Nel farlo, Docker Desktop è stato avviato, Postgres/Redis sono stati portati su con
> `npm run infra:up`, e il server locale gira davvero, con un dev user reale — il primo vero "giro
> di prova" dell'app da parte dell'utente stesso, non solo verifiche automatizzate in sessione.
>
> **Aggiornato di nuovo (2026-08-03, continuazione):** una sessione era ripartita per errore dal
> commit del 22 luglio senza fare `pull` prima, costruendo in parallelo un'intera seconda
> architettura per Fase 6/7/multi-LLM mai pushata. Scoperto solo al momento del `git push` (rifiutato
> come non-fast-forward). Su richiesta esplicita dell'utente, quella linea è stata scartata
> (conservata su un branch locale mai pushato, per sicurezza) e si è tornati esattamente a
> `origin/app-ready` — l'architettura D8/D9/D10 sopra resta l'unica in vigore. Da lì, un vero test
> end-to-end con un account nuovo (non il seed di sviluppo) e la vera chiave Gemini dell'utente ha
> raggiunto, per la prima volta in assoluto, **una compilazione LaTeX riuscita** per CV e cover
> letter (un motore reale, `tectonic`, è disponibile in questo ambiente — le verifiche precedenti si
> erano sempre fermate prima). Un incidente operativo reale è stato trovato e corretto nel farlo: le
> due linee di sviluppo divergenti avevano corrotto il tracking delle migration di drizzle-kit sullo
> stesso database condiviso, facendo saltare silenziosamente due migration reali (`cv_format` senza
> i valori `pdf`/`png`) nonostante `db:migrate` riportasse successo — corretto applicando le `ALTER
> TYPE` mancanti a mano. Un vero bug è stato trovato ispezionando visivamente il PDF della cover
> letter generata (saluto duplicato, "Dear Hiring Team, Hiring Team,") e corretto nel prompt
> (`latex-cover-letter-prompt.mjs`) — vedi il dettaglio completo in `server/DECISIONS.md`, sezione
> "Continuazione (2026-08-03)" dopo D10.
>
> **Recuperato in una sessione ancora successiva, da un branch locale mai pushato
> (`app-ready-session-2026-08-03`):** quella linea — scartata una volta lo stesso giorno (nota
> sopra) — è stata ritrovata di nuovo mentre si rispondeva a una domanda innocua sull'ultimo commit
> pushato, e questa volta parzialmente recuperata su richiesta esplicita dell'utente, consapevole
> dello scarto precedente. Integrati, riscritti per funzionare sopra D8 invece che sopra
> l'architettura da-zero che quella linea aveva costruito: il multi-LLM bring-your-own-key
> (D11.2/D13 in `DECISIONS.md`), la chat per-application (D11.3/D12), e il quarto verdetto
> apply-via-email di Fase 5 (D11.4). **Non recuperati**, perché contraddicevano decisioni già in
> vigore su questa linea: la generazione di documenti da zero (D8 l'aveva già sostituita), il submit
> reale di Fase 7 (`modules/apply-execute`, contraddice D9's "mai invio automatico"), e l'ingestione
> PDF path (b) verso un CV canonico markdown (incompatibile con la pipeline di tailoring D8, solo
> `.tex`). Dettaglio completo in `server/DECISIONS.md`'s **D14**. Nessuna delle tre funzionalità
> recuperate è stata riverificata dal vivo in questa forma fusa (solo `tsc -b`/`oxlint`/
> `node --check` puliti) — da fare in una sessione futura con credenziali reali.
>
> **Aggiornato in una sessione successiva (2026-08-04, poi chiusa 2026-08-05):** un piano dedicato
> (`docs/superpowers/plans/2026-08-04-document-upload-zip-pdf.md`, 8 task via
> `superpowers:subagent-driven-development`) ha chiuso i due gap espliciti rimasti di Fase 6: upload
> del CV/cover letter come **zip di un intero progetto LaTeX** (asset fratelli: immagini, `.cls`
> custom, font — impossibili col singolo `.tex` nudo) e un **percorso PDF-as-is per la cover
> letter**, mirror di quello già esistente per il CV. Una revisione finale ha trovato e corretto
> subito una guardia mancante contro decompression-bomb negli zip e un `413` reale inghiottito in un
> `500` (vedi **D15** in `server/DECISIONS.md`). **Sessione interrotta a metà** (l'utente ha chiesto
> di fermare gli agent per risparmiare credito) con 2 dei 4 findings della revisione finale ancora
> aperti — **chiusi in questa sessione successiva**: documentazione (questo aggiornamento +
> `server/README.md`/`swipe-web/README.md`/il docstring di `routes.mjs`) e verifica dal vivo del
> percorso di compilazione con asset fratelli, mai riuscita davvero nella sessione originale (si era
> fermata due volte su un fixture di test minimale che falliva onestamente). Verificata questa volta
> con un fixture reale e compilabile → **prima compilazione riuscita di questo percorso**, PDF reale
> a 1 pagina, asset fratello confermato presente nella directory risultante. **Un bug reale trovato
> nel farlo, non nel codice del piano:** il dispatcher multi-LLM (D13) dava silenziosamente un nome-
> modello Gemini a ogni chiamata Anthropic reale di un utente `anthropic_hosted` quando l'env var
> legacy `LLM_PROVIDER=gemini` (D10) era impostato — corretto, vedi D15 per il dettaglio completo.
> Solo l'upload HTML resta esplicitamente fuori scope (D8, mai avuto un equivalente nella CLI).
>
> **Aggiornato in una sessione successiva (2026-08-05):** una nuova feature, la ricerca contatti
> via Apollo.io per il mode `contacto`, è stata brainstormata (`docs/superpowers/specs/2026-08-05-
> apollo-contacto-integration-design.md`) e pianificata in due piani indipendenti — CLI e server —
> entrambi eseguiti con `superpowers:subagent-driven-development`. **Piano CLI, completo e pushato**
> (`docs/superpowers/plans/2026-08-05-apollo-cli-contacto.md`, 4 task + una revisione finale con 3
> fix — vedi commit `7eca709..c9078b7`): `apollo-lookup.mjs` (People Search + Email Enrichment,
> mai lancia eccezioni, self-test 11 asserzioni), integrato in `test-all.mjs`/`.env.example`/
> `update-system.mjs`, `modes/contacto.md` aggiornato ad Apollo-first con fallback silenzioso a
> WebSearch e una bozza email aggiuntiva solo quando l'email è verificata. **Piano server, fermato
> a metà su richiesta esplicita dell'utente** (`docs/superpowers/plans/2026-08-05-apollo-server-
> contacts.md`, commit `c9078b7..52e8468` + `e519612`): Task 1-6 fatti e pushati (schema
> `apollo_credentials`/`contact_lookups`, client HTTP, repo BYOK, route `/me/apollo-credential`,
> orchestrazione `find-contact.mjs` con guardrail anti-fabbricazione ancorato al **CV canonico**
> (non al report di valutazione — un bug plan-mandated trovato e corretto in review, vedi sotto),
> route `/contacts/:applicationId`). **Task 7 (LEFT JOIN del contatto in `GET /applications`) è
> APERTO, non completo**: un bug reale, non ancora corretto, fa sparire l'intero oggetto `contact`
> quando Apollo trova una persona senza nome (`name: null`) — vedi il dettaglio tecnico completo e
> il fix esatto nel paragrafo "Aggiornato in una sessione successiva" più sotto e in D16 di
> `server/DECISIONS.md` (il ledger di lavorazione di quel piano è stato cancellato a fine piano per
> convenzione — vedi la nota in fondo a questo blockquote). **Task 8-11 (frontend + documentazione
> D16) non ancora iniziati.**
>
> **Tre lezioni operative da questa sessione, da non ripetere:**
> 1. Il processo server senza `--watch` (`node src/app.mjs` invece di `npm run dev`) è ricomparso
>    **tre volte** in questa sessione, ogni volta facendo sembrare fallita una verifica dal vivo che
>    in realtà girava contro codice vecchio — verificare sempre con `ss -tlnp` o `lsof -i:3000` quale
>    processo detiene davvero la porta, non fidarsi di `ps aux` da solo. Trovato e corretto anche un
>    secondo `worker.mjs` duplicato (senza `--watch`) che girava in parallelo a quello originale
>    contro la stessa coda Redis — rischio reale di doppia esecuzione dei job BullMQ.
> 2. `npm run db:migrate` è **rotto** in questo ambiente per un motivo preesistente e non legato ad
>    Apollo: la migrazione `0004_lush_epoch` (`CREATE TYPE chat_role`) fallisce perché quel tipo
>    esiste già nel DB senza essere mai stato registrato in `drizzle.__drizzle_migrations` — un
>    disallineamento storico. La migrazione di Apollo è stata applicata con `psql` direttamente
>    (bypassando `drizzle-kit migrate`), ma il comando resta rotto per QUALSIASI migrazione futura
>    finché qualcuno non riconcilia la tabella di tracking con la storia reale delle migrazioni.
> 3. Diversi report di implementer in questa sessione affermavano successo con "alta confidenza" pur
>    avendo un comando fallito sotto gli occhi, o inventavano spiegazioni tecniche plausibili ma
>    sbagliate (un "limite di Drizzle" che in realtà era un bug reale e diagnosticabile — vedi Task
>    7 sopra) invece di investigare. Verificare sempre lo stato reale (query dirette al DB, processi
>    realmente in ascolto sulla porta) prima di fidarsi di un report che si autodichiara concluso.
>
> **Aggiornato in una sessione successiva: il piano server Apollo è stato ripreso e completato
> (Task 7-11, D16 in `server/DECISIONS.md`).** Task 7 (il bug del LEFT JOIN, sopra) è stato
> risolto in due round: il primo (riportato come completo da un implementer) ha corretto il
> controllo di collasso applicativo ma non la causa reale; un secondo implementer ha applicato il
> fix esatto già diagnosticato (riordinare `contactProjection` mettendo `emailVerified` come prima
> chiave) — **e lo stesso identico bug di processo senza `--watch`, con lo stesso implementer che ha
> riportato "verificato dal vivo" con un commit arrivato DOPO l'avvio del processo che diceva di
> aver testato, è ricomparso una QUARTA volta nello stesso piano.** Task 8-10 (frontend: tipi/query,
> form chiave Apollo in Impostazioni, bottone "Trova contatto" + `ContactModal.tsx` nel Tracker)
> completati con due round di fix umano-arbitrati (un modale che non si apriva al primo click
> riuscito, un fetch delle credenziali senza gestione errori). **Task 11 (questa voce)**: verifica
> dal vivo end-to-end — dopo aver confermato/ripulito i processi server (un processo backend
> stantio da una `npm run dev` precedente, mai arrivato a occupare la porta ma terminato per
> pulizia) — login reale, chiave Apollo deliberatamente invalida salvata via la vera UI, click
> reale su "Trova contatto" su un'application reale con evaluation → un `401` reale restituito da
> Apollo stesso (`{"found":false,"reason":"search_error_401"}`), stesso standard di verifica di
> ogni altro confine esterno di questo progetto (Anthropic, Resend, Google OAuth). Vedi D16 in
> `server/DECISIONS.md` e `modules/contacts` in `server/README.md` per il dettaglio completo,
> incluso cosa resta non verificato (un percorso `found: true` genuino, nessuna chiave Apollo reale
> disponibile in questo ambiente).
>
> **Aggiornato in una sessione successiva: revisione finale sull'intero branch (dopo Task 11,
> prima del push), 2 bug Important trovati e corretti — non plan-mandated, visibili solo guardando
> l'intera feature insieme, invece che nella review scoped di un singolo task (dispatchata su
> `opus`, il modello più capace disponibile, per una revisione di architettura/sicurezza).** (1)
> `find-contact.mjs`'s `callModel(...)` non era protetta: un fallimento del provider LLM (chiave
> BYOK invalida, quota, rete) perdeva un contatto Apollo già trovato — già pagato in crediti —
> invece di persisterlo con `drafts: null`. (2) `ContactModal.tsx` non mostrava mai email/LinkedIn
> a meno che non esistessero anche le bozze, lasciando l'utente senza nulla di azionabile sui due
> percorsi dove le bozze sono intenzionalmente `null`. Entrambi corretti in un unico commit,
> ri-verificati dal vivo (un test reale con LLM mockato per il primo, un vero browser Playwright
> per il secondo), una singola re-review scoped ha confermato zero nuove regressioni. Rimangono
> **15 gap Minor deferred, non bloccanti** (asimmetria messaggi di errore cifratura, nessun
> `domain` inviato ad Apollo, interpolazione di campi nullable senza fallback nel prompt delle
> bozze, `foundContact` non keyed per application, e altri — elenco completo in D16). Vedi D16 in
> `server/DECISIONS.md` per il dettaglio tecnico di entrambi i fix.
>
> **Aggiornalo, non duplicarlo:** i dettagli di verifica end-to-end vivono nei rispettivi
> `server/README.md` / `swipe-web/README.md` / `server/DECISIONS.md` — qui c'è solo la sintesi
> con i pointer. Se scopri un dettaglio nuovo, aggiorna il README del modulo e poi rifletti qui
> solo la riga di sintesi, non il dettaglio completo.

## 1. Stato attuale per fase (verificato, non presunto)

| Fase | Stato | Verificato come | Cosa manca |
|---|---|---|---|
| **Fase 1** — backend, DB, auth, scan/liveness/evaluate/search-profiles | ✅ completa | End-to-end contro Postgres reale; scan reale (5292 offerte, throttling per-provider); **fallback Playwright per liveness verificato dal vivo**; evaluate fino al confine Anthropic (`401 invalid x-api-key`, nessuna chiave reale nell'ambiente) | Verifica con una vera `ANTHROPIC_API_KEY` (mai fatta finora — nessuna chiave in questo ambiente) |
| **Fase 2** — scheduler giornaliero (BullMQ) | ✅ completa | Scheduler registrati, run reale del worker fino ad Anthropic; route "impostazioni" reattiva (`modules/settings`) verificata end-to-end; **throttling per-provider** (`run-scan.mjs`) verificato con uno scan reale | — |
| **Fase 3 + 3b** — digest mail, swipes, Gmail | ✅ completa | Digest fino al confine Resend reale (`validation_error`); Gmail OAuth fino a un vero URL `accounts.google.com` | Dominio con SPF/DKIM/DMARC (setup account, non codice); consenso OAuth Google reale mai completato (serve un browser umano + Console Google Cloud reale) |
| **Fase 8** — tracker (`applications`) | ✅ completa, anticipata rispetto al piano originale | CRUD completo verificato end-to-end; entrambi i consumer (digest, Gmail matching) collegati e verificati | Nessuno storico follow-up (`followup-cadence.mjs` non portato); nessun vero feed "variazioni di stato" |
| **Fase 4** — swipe UI (`swipe-web/`) | ✅ completa lato applicativo | Auth, swipe deck (drag reale via mouse verificato), tap-to-flip, **kanban tracker (drag-and-drop reale verificato)**, **feedback loop (4.3)**, **Analytics**, **Settings** — tutto verificato con Playwright reale contro Postgres reale, inclusi 3 bug reali trovati e corretti nel farlo (vedi `swipe-web/README.md`) | PWA reale, **touch reale su device mai testato**, "save for later" non risorge ancora |
| **Fase 5** — classificatore auto/assistito/manuale/**via-email** | ✅ backend completo, collegato al flusso swipe, esteso | Euristica per-vendor (Livello 1) + ispezione Playwright del form reale (Livello 2), verificato dal vivo su 3 casi reali distinti (Greenhouse → `assisted`, Lever → `manual` con hCaptcha reale confermato, Workday → `manual` via euristica). **Ora innescato automaticamente da uno swipe destra/su** (fire-and-forget, `modules/apply-analysis/trigger.mjs`) ed esposto nel tracker via LEFT JOIN, verificato dal vivo (swipe → 34ms di risposta → analisi comparsa ~5s dopo). **Rilevamento multi-step** aggiunto e verificato dal vivo (Workday 7-step → `true`, Greenhouse single-page → `false`); **`successfactors`** aggiunto all'euristica di Livello 1, verificato dal vivo (login wall reale). **Quarto verdetto `email` recuperato via merge** (D11.4 in `DECISIONS.md`: mailto: DOM + fallback JD-text, con bozza mail su misura via `modules/tailor/apply-email-prompt.mjs`) — combinato col rilevamento multi-step esistente senza conflitto reale, non riverificato dal vivo in questa forma fusa. 3 bug reali trovati e corretti in totale, più un blind spot reale scoperto e documentato (SmartRecruiters usa shadow DOM, invisibile all'ispezione attuale — degrada comunque correttamente a `manual`, per il motivo sbagliato) | Mappatura campo→profilo (Fase 6/7), euristica di Livello 1 per altri provider noti ma non verificati dal vivo in questa sessione (`csod`/`oraclecloud`/`avature`/`radancy`/`jibeapply`), il blind spot shadow-DOM di SmartRecruiters, verifica dal vivo del verdetto `email` recuperato su un job reale non seminato |
| **Fase 6** — tailoring documenti | 🟢 rifatta e completa nella nuova forma (D8) **+ chat per-application recuperata via merge** | **Pivot importante nella stessa giornata:** la versione precedente di questa riga (generazione da zero via LLM, D6) è stata rimossa su richiesta esplicita e non negoziabile dell'utente — il sistema non deve mai generare un CV/cover letter da zero. Ricostruita da capo come "upload + tailoring in place" (D8 in `DECISIONS.md`): l'utente carica il proprio `.tex` (CV singolo file, cover letter bundle a 3 file `main.tex`+`info.tex`+`body.tex`), il sistema patcha solo la prosa estratta per ogni application, riusando **esattamente** la meccanica già validata dalla CLI (`modes/latex-tex.md`/`modes/cover-letter-tex.md`, `lib/latex-content.mjs`/`lib/letter-content.mjs`, invariati). Verificato in due metà: upload multipart reale + estrazione slot/manifest + budget di ±5 caratteri + guardrail anti-fabbricazione + `applyPatches`/`applyLetterPatches` tutti verificati con dati reali/sintetici (incluso il guardrail che cattura una fabbricazione iniettata di proposito), fallimento onesto della compilazione (nessun motore LaTeX in questo ambiente); HTTP reale fino allo stesso confine Anthropic (`401`) per entrambi i percorsi; UI (upload in Settings, due pulsanti indipendenti nel Tracker) verificata con Playwright reale, tranne l'interazione di selezione file (limite dello strumento di automazione browser, non del codice). **Vista diff prima/dopo aggiunta nella stessa continuazione:** `GET /cv/canonical`/`GET /cover-letter/canonical` + `DiffModal.tsx` (libreria `diff`/jsdiff, `diffLines`) confrontano canonico vs tailorizzato, verificato con un browser reale. **Chat per-application recuperata via merge** (D11.3/D12 in `DECISIONS.md`): un livello conversazionale aggiuntivo per application (`modules/chat/`), le cui azioni "rigenera CV"/"rigenera cover letter" ora chiamano le stesse funzioni D8 (non più le funzioni da-zero della linea originale) — non riverificato dal vivo in questa forma fusa. | Solo LaTeX (nessun HTML, scelta esplicita, D8) — unico gap ancora davvero aperto. **Chiuso nella continuazione del 2026-08-03:** con un account nuovo reale, la vera chiave Gemini dell'utente, e un motore LaTeX reale disponibile in questo ambiente (`tectonic`), sia il CV sia la cover letter hanno raggiunto per la prima volta una compilazione riuscita (`compiled: true`), PDF scaricati e ispezionati visivamente. Un vero bug trovato così (non da un test automatico) e corretto: il campo "greeting" duplicava il destinatario ("Dear Hiring Team, Hiring Team,") per una prompt poco chiara — vedi `server/DECISIONS.md`. **Chiuso in una sessione successiva (D15):** upload zip (progetto LaTeX completo con asset fratelli, CV e cover letter) + PDF-as-is per la cover letter (mirror del CV), con guardia decompression-bomb e passthrough 413 aggiunti da una revisione finale. **Chiuso in questa sessione:** la compilazione con asset fratelli, mai riuscita davvero nella sessione originale (due fixture di test minimali avevano fallito onestamente) — verificata questa volta con un fixture reale, PDF a 1 pagina prodotto, asset fratello confermato copiato; nel farlo, trovato e corretto un bug reale nel dispatcher multi-LLM (D13): un nome-modello Gemini veniva silenziosamente passato a ogni chiamata Anthropic reale di un utente `anthropic_hosted` quando l'env var legacy `LLM_PROVIDER=gemini` (D10) era impostato. Minore e rimandato: il conteggio pagine risulta sempre 0 con `tectonic` (bug di parsing, non affligge il length-gate né è mai mostrato in UI). |
| **Fase 7** — one-click apply | 🟡 iniziata, scope ridotto (D9) | Deciso esplicitamente con l'utente: solo compilazione + anteprima del modulo reale, **mai invio automatico** — la superficie di rischio (siti di terze parti reali) è qualitativamente diversa da tutto il resto costruito finora. Nuovo `modules/applicant-profile` (dati form-filling mai scritti da un LLM) + `modules/apply` (`field-inspector.mjs` per-campo, `field-mapper.mjs` puro zero-LLM — mai un valore indovinato per select/radio/checkbox, `run-prepare.mjs`). Gate rigido su `apply_analyses.mode === 'auto'`. Verificato dal vivo contro una vera offerta Anthropic su Greenhouse (classificazione forzata ad `auto` per il test): 28 campi reali, 6 compilati correttamente (incl. una risposta standard abbinata a una vera domanda aperta), 22 lasciati vuoti con ragione specifica (mai un menu a tendina toccato, mai il token reCAPTCHA avvicinato), screenshot reale (1280×5449px). UI (Impostazioni + Tracker) verificata con browser reale. **Un `modules/apply-execute` con submit reale, costruito sul branch recuperato, non è stato integrato** — contraddice questa riga's "mai invio automatico" (D9); vedi `DECISIONS.md`'s D14. | Invio (per scelta esplicita, non ancora costruito), testato solo su Greenhouse, nessun retry/correzione assistita per un campo saltato |
| **Fase 9** — hardening/deploy | ⬜ non iniziata | — | Tutto |
| **Ricerca contatti Apollo.io** (`contacto` — non mappata a una fase numerata, estende il mode CLI esistente) | ✅ completa (CLI + server + `swipe-web/`), incl. revisione finale sull'intero branch | D16 in `server/DECISIONS.md`; verificato dal vivo end-to-end (login reale, chiave Apollo deliberatamente invalida via la vera UI, `401` reale restituito da Apollo su un click reale di "Trova contatto", `GET /applications` coerente); 2 bug Important trovati e corretti nella revisione finale (perdita di un contatto già pagato su fallimento LLM; modale senza email/LinkedIn visibili) — vedi anche `docs/superpowers/plans/2026-08-05-apollo-server-contacts.md` e `docs/superpowers/plans/2026-08-05-apollo-cli-contacto.md` | Un percorso `found: true` genuino (nessuna chiave Apollo reale in questo ambiente); 15 gap Minor deferred, elenco completo al punto 11 di §4 sotto e in D16 |

**Deviazione dal piano originale, intenzionale:** Fase 8 (tracker) è stata costruita subito dopo
Fase 3b invece che dopo Fase 5/6 come suggeriva l'ordine "MVP" del piano originale (vedi git
history di questo file da prima del merge) — perché senza un'API `applications` sia il contenuto del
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
- **D6-D10** — vedi `server/DECISIONS.md` per il dettaglio completo: il bridge markdown→JSON
  (D6, superseduta), lo storage documenti su disco (D7), Fase 6 rifatta upload+tailor-in-place
  (D8), Fase 7 solo-anteprima (D9), Gemini come provider alternativo gratuito (D10).
- **D11-D13, recuperate via merge da un branch locale mai pushato (D14)**: allineamento di
  visione dell'utente incluso il mandato multi-LLM (D11), chat per-application (D12), multi-LLM
  bring-your-own-key (D13) — vedi il blockquote in cima a questo documento e `server/DECISIONS.md`
  per il dettaglio completo, incluso cosa non è stato recuperato (submit reale di Fase 7,
  generazione da zero, ingestione PDF path (b)) e perché.

## 3. Dubbi aperti, rischi e cose da testare/rivedere in locale (consolidato)

Questa è la lista che altrimenti resta sparsa tra tre README diversi. Riletta a inizio di ogni
sessione insieme al resto.

### Da testare in locale (richiede credenziali reali o un device reale — non fattibile in questo ambiente)

- [ ] **`ANTHROPIC_API_KEY` reale con credito** — una chiave reale creata dall'utente autentica
      correttamente (confine `401` superato per la prima volta) ma l'account non aveva credito;
      resta da verificare con un account con billing attivo. Il **tailoring CV**
      (`modules/tailor`) resta verificato solo fino al confine della chiamata con Anthropic
      specificamente (non ancora riprovato con Gemini in questa sessione, solo `modules/evaluate`
      lo è stato) — vedi `server/README.md`'s `modules/tailor`. Per il tailoring in particolare,
      una chiamata reale (Anthropic o Gemini) permetterebbe anche di verificare che il guardrail
      anti-fabbricazione (testato finora solo con input sintetici) si comporti bene su un output
      LLM vero. **Nel frattempo, `modules/evaluate` È stato verificato end-to-end con una chiamata
      LLM reale completa** — via Gemini (tier gratuito), non Anthropic — vedi D10 in
      `server/DECISIONS.md` e il blockquote in cima a questo documento.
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
- [ ] **`modules/apply-analysis` testato dal vivo solo su Greenhouse/Lever/Workday/SuccessFactors
      reali** (4 casi diretti in questo ambiente, più SmartRecruiters ispezionato dal vivo per
      scoprire il suo blind spot shadow-DOM, senza però una modifica di comportamento) — gli altri
      ~53 provider di `providers/` non sono mai stati ispezionati dal vivo. Il fallback
      conservativo (Livello 2 per tutto ciò che non è workday/successfactors/linkedin) dovrebbe
      restare sicuro anche per loro, ma non è stato verificato caso per caso — da fare quando si
      estende ulteriormente la Fase 5. Candidati noti nel settore per `MANUAL_FORCED_PROVIDERS` ma
      **non ancora verificati dal vivo**: `csod` (Cornerstone), `oraclecloud` (Oracle Recruiting
      Cloud), `avature`, `radancy`, `jibeapply`.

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
- [x] ~~`modules/apply-analysis` non è collegato al flusso swipe~~ — fatto in questa continuazione:
      `swipes/repo.mjs`'s `createSwipe` ora innesca `triggerApplyAnalysis` (fire-and-forget) su ogni
      swipe destra/su, e `GET /applications` espone il verdetto via LEFT JOIN. Verificato dal vivo.
- [ ] **`submitButtonLabels` nell'inventario di `form-inspector.mjs` include rumore** (bottoni di
      banner cookie "Accept"/"Deny", non del form) — utile solo come inventario grezzo per debug,
      da non trattare come segnale affidabile finché non viene filtrato meglio.
- [ ] **`extractJdSkills` (riusato da `modules/tailor` e `modules/pipeline/prescore.mjs`) estrae
      zero skill da JD scritte in prosa continua senza elenchi puntati** — osservato dal vivo su
      una JD reale (Qonto, 7954 caratteri). Comportamento già noto e accettato altrove
      (`prescore.mjs` tratta zero skill estratte come "passa comunque"), ma vale la pena tenerlo
      a mente: più JD sono scritte così, meno utile è la classificazione skill-gap che alimenta
      sia il pre-score sia il guardrail anti-fabbricazione del tailoring.
- [x] ~~`modules/tailor` non ha una vista diff prima/dopo~~ — aggiunta nella stessa continuazione
      che ha rifatto Fase 6 (`GET /cv/canonical`/`GET /cover-letter/canonical` + `DiffModal.tsx`,
      stale in questo elenco da allora — vedi la riga Fase 6 in §1 e `server/README.md`'s
      `modules/tailor`, sezione "Vista diff prima/dopo").
- [x] ~~Fase 6 genera CV/cover letter da zero via LLM~~ — **capovolto esplicitamente
      dall'utente**, non solo completato diversamente: il sistema ora non genera mai nulla da
      zero. Rifatto come upload + tailoring in place (D8 in `DECISIONS.md`) riusando
      `lib/latex-content.mjs`/`lib/letter-content.mjs` (la stessa meccanica di
      `modes/latex-tex.md`/`modes/cover-letter-tex.md`), non più `build-cv-html.mjs`/
      `build-cv-latex.mjs`/`generate-cover-letter.mjs`. **Resta aperto:** supporto HTML (solo
      LaTeX per scelta esplicita). ~~Retry automatico sul budget di ±5 caratteri~~ — fatto in una
      sessione successiva (vedi il blockquote in cima a questo documento).

### Rischi/gap noti, a bassa urgenza ma da non dimenticare

- **Nessun test automatico** sul vincolo D1 ("ogni query per-utente filtra per `user_id`") —
  verificato a mano ripetutamente in questa sessione (isolamento cross-utente con due utenti
  reali, più volte), ma non c'è una suite che lo garantisca contro regressioni future.
- **`npm audit`**: 4 vulnerabilità moderate in una dipendenza transitiva di `drizzle-kit`
  (solo tooling locale, non codice di produzione) — non fixabile senza un downgrade rotto,
  da rivalutare quando `drizzle-kit` aggiorna la dipendenza a monte.
- **Aggiornato:** il lavoro che questa nota segnalava come non committato lo è stato nel
  frattempo (commit `32b48f7`, `88f4452`) prima dell'inizio di questa sessione — `git status`
  era pulito quando questa sessione è partita. Il lavoro di *questa* sessione (Fase 4 completa,
  rifiniture backend, Fase 5 iniziata) è stato committato e pushato su richiesta esplicita
  dell'utente a fine sessione — vedi il commit corrispondente per l'elenco file. Il lavoro della
  continuazione successiva nella stessa giornata (Fase 5 collegata al flusso swipe, Fase 6
  iniziata) è documentato qui e verrà committato/pushato allo stesso modo a fine sessione.
- **Due bug reali trovati e corretti durante la prima parte di questa sessione, entrambi con causa
  non ovvia:** (1) `TrackerPage.tsx`'s `handleDrop` chiamava `setState` nel corpo della funzione
  factory invocata durante il render (`onDrop={handleDrop(status)}`), non dentro la closure
  restituita — loop di re-render infinito ("Too many re-renders"), catturato da un vero test
  Playwright, non da un lint. (2) il singleton del browser headless condiviso
  (`lib/headless-browser.mjs`) cachava per sempre il browser risolto senza mai controllare
  `isConnected()` — sotto pressione di memoria il processo Chromium può morire da solo, e ogni
  chiamata successiva falliva silenziosamente finché non è stato aggiunto un controllo di salute +
  rilancio. Entrambi i dettagli completi sono nelle sezioni pertinenti di `swipe-web/README.md` e
  `server/README.md`.
- **Nota per completezza (non un bug nuovo):** la classificazione captcha invisibile-vs-interattiva
  di Fase 5 (distinguere `size=invisible`/`.grecaptcha-badge` da una sfida vera) è stata trovata e
  corretta PRIMA del primo commit di questa sessione (`9bda46b` la contiene già) — non va confusa
  con i bug della continuazione elencati sotto, con cui è facile sovrapporla essendo nello stesso
  modulo.
- **Altri due bug reali trovati e corretti nella continuazione** (dopo il primo commit): (1) un
  processo server rimasto attivo da prima di questa continuazione ha inizialmente mascherato il
  test del wiring swipe→apply-analysis (rispondeva su `:3000` col codice vecchio) — promemoria
  operativo: verificare sempre `ps aux`/`lsof -i :PORT` prima di fidarsi che un riavvio abbia avuto
  effetto, non solo il log di avvio. (2) `apiFetch` (frontend) impostava sempre
  `content-type: application/json` anche su un POST senza `body`, e Fastify rifiuta un body vuoto
  sotto quel content-type — corretto nel wrapper stesso (default a `'{}'`), non solo nel singolo
  punto di chiamata che l'ha fatto emergere. Dettagli completi nelle sezioni pertinenti di
  `server/README.md` e `swipe-web/README.md`.

## 4. Prossimi passi — ordine consigliato

Aggiorna l'ordine "MVP" del piano originale (vedi git history di questo file da prima del merge)
alla luce di cosa è stato fatto:

1. ~~Decidere sul lavoro non committato~~ — fatto (vedi §3): era già committato quando questa
   sessione è partita.
2. ~~Completare Fase 4~~ — fatto in questa sessione: kanban tracker (4.4, drag-and-drop reale +
   fallback `<select>`), feedback loop (4.3, come suggerimento singolo applicabile — non un
   aggiustamento automatico dei pesi di ranking, vedi `swipe-web/README.md`), Analytics e
   Settings screens, tutto verificato con Playwright reale. **Ancora aperto:** test touch reale
   su device fisico (non fattibile in questo ambiente), "save for later" che risorge.
3. ~~Rifiniture backend aperte~~ — tutte e tre fatte in questa sessione: ~~fallback Playwright per
   liveness `uncertain`~~ (`modules/liveness/browser-fallback.mjs`, riusa `liveness-browser.mjs`
   invariato, verificato dal vivo), ~~throttling per dominio verso gli ATS~~ (`run-scan.mjs`,
   raggruppamento per provider id, verificato con uno scan reale su 100 aziende), ~~route
   "impostazioni" reattiva~~ (`modules/settings`).
4. ~~Fase 5 — classificatore auto/assistito/manuale~~ — backend fatto e **ora collegato al
   flusso swipe** (innesco automatico fire-and-forget + badge nel tracker via LEFT JOIN),
   verificato dal vivo. ~~Rilevamento multi-step~~ e ~~euristica di Livello 1 per un provider in
   più (`successfactors`)~~ fatti in una sessione successiva, entrambi verificati dal vivo — vedi
   il blockquote in cima a questo documento e `server/README.md`'s `modules/apply-analysis`.
   **Resta da fare:** — cosa più importante — verificare il classificatore su un campione più
   ampio di provider reali prima di fidarsene in produzione (oggi 4 dei 57 provider disponibili
   hanno evidenza dal vivo diretta), e il blind spot shadow-DOM scoperto su SmartRecruiters
   (degrada comunque in modo sicuro a `manual`, ma per il motivo sbagliato).
5. 🟢 **Fase 6 — tailoring documenti, rifatta da capo (D8):** capovolta a metà sviluppo su
   richiesta esplicita e non negoziabile dell'utente — il sistema non deve mai generare un CV o
   una cover letter da zero. La versione precedente di questa riga (D6, generazione da markdown
   canonico) è stata rimossa nella stessa sessione, prima di essere mai committata. Ricostruita
   come "upload + tailoring in place" (CV `.tex` singolo file, cover letter bundle a 3 file),
   riusando **esattamente** `lib/latex-content.mjs`/`lib/letter-content.mjs` — la stessa
   meccanica che la CLI usa già in `modes/latex-tex.md`/`modes/cover-letter-tex.md`. Verificato
   in due metà: meccanica pura al 100% con dati reali/sintetici (estrazione slot/manifest, budget
   di ±5 caratteri, guardrail anti-fabbricazione, `applyPatches`/`applyLetterPatches`), HTTP
   reale fino al confine Anthropic per entrambi i percorsi — vedi `server/README.md`. **Resta da
   fare, in ordine consigliato:**
   - Supporto HTML per l'upload (solo LaTeX per ora, scelta esplicita presa con l'utente — la CLI
     stessa non ha mai avuto un equivalente "bring your own template" per HTML)
   - ~~Vista diff prima/dopo nella UI~~ — fatto nella stessa continuazione (`GET /cv/canonical`/
     `GET /cover-letter/canonical` + `DiffModal.tsx`, `diffLines` da jsdiff), verificato con un
     browser reale.
   - ~~Retry automatico quando i patch del CV superano il budget di ±5 caratteri~~ — fatto in una
     sessione successiva: fino a due retry mirati solo sugli slot in violazione, e uno slot ancora
     fuori budget dopo i retry viene scartato singolarmente (`droppedSlots`) invece di far fallire
     l'intera tailoring con `422` — vedi il blockquote in cima a questo documento e
     `server/README.md`'s `modules/tailor`.
   - ~~Ingestione CV caricato in PDF~~ — **solo percorso (a)** ("usa il mio PDF così com'è") fatto
     in una sessione successiva: `uploadCanonicalCvPdf` + `getCanonicalDocument` esteso ad
     accettare sia `latex` sia `pdf_uploaded` (l'upload più recente vince, i due percorsi sono
     mutuamente esclusivi) + `tailorCvForApplication` che rileva un canonico PDF e si ferma prima
     della pipeline LLM (`tailored: false`, costo zero, il PDF copiato tale e quale per
     l'application). **Percorso (b)** ("importa il mio PDF" → parsing verso un canonico
     markdown/`.tex` → review obbligatoria) resta non costruito — è una feature diversa e più
     rischiosa (accuratezza del parsing), deliberatamente non tentata qui — vedi il blockquote in
     cima a questo documento e `server/README.md`'s `modules/tailor`.
   - ~~Verifica con un motore LaTeX reale~~ — `tectonic`/`pdflatex` sono entrambi disponibili in
     questo ambiente; compilazione riuscita confermata più volte (continuazione 2026-08-03, e di
     nuovo per il percorso zip-con-asset-fratelli in una sessione successiva — vedi D15). Resta solo
     una `ANTHROPIC_API_KEY` reale con credito, mai disponibile in questo ambiente.
   - ~~Upload zip (progetto LaTeX completo con asset fratelli) + PDF-as-is per la cover letter~~ —
     fatto in una sessione successiva (D15 in `DECISIONS.md`): un helper condiviso
     (`lib/zip-extract.mjs`) estrae uno zip nella stessa forma già usata dagli upload multipart
     esistenti; verificato dal vivo, inclusa una compilazione riuscita con asset fratelli e un bug
     reale trovato e corretto nel dispatcher multi-LLM (D13) nel farlo — vedi il blockquote in cima
     a questo documento.
6. 🟡 **Fase 7 — one-click apply, iniziata con scope ridotto (D9):** compilazione del modulo reale
   + anteprima screenshot fatte e verificate dal vivo (`modules/apply` + `modules/applicant-profile`);
   **mai invio automatico**, per scelta esplicita (gate umano sempre, coerente coi rischi §3 del
   documento originale: ToS ATS, CAPTCHA, doppia application). **Resta da fare:**
   - Invio con conferma esplicita (la vera "one-click", tuttora rimandata — vedi D9)
   - Testare su altri vendor ATS reali con un `mode='auto'` genuino (solo Greenhouse finora)
   - Retry/correzione assistita per un campo lasciato vuoto
7. ~~Multi-LLM: modello ibrido hosted + bring-your-own-key (D11.2, recuperata via merge — D14)~~ —
   **fatta** (`modules/llm`, D13 in `DECISIONS.md`): preferenza provider + storage cifrato
   (AES-256-GCM) della chiave utente. `evaluate/llm-client.mjs`/`anthropic-client.mjs`/
   `gemini-client.mjs` **eliminati** (Anthropic-only, D10's implementazione più leggera) e
   sostituiti da un dispatcher unico (`call-model.mjs`) dietro cui ogni punto di chiamata (evaluate,
   D8's tailor CV/cover letter, apply-email, chat) passa. **3 provider effettivi** (non 4):
   Anthropic BYOK, Gemini, e OpenAI-compatible — quest'ultimo copre anche un Ollama locale (stessa
   API HTTP compatibile OpenAI, non un quarto provider da mantenere). **Non riverificato dal vivo
   dopo il merge** (era verificato end-to-end sul branch originale, prima che D8's `run-cv-tailor.mjs`/
   `run-cover-letter-tailor.mjs` venissero migrati a questo dispatcher) — solo `tsc -b`/`oxlint`/
   `node --check` puliti.
8. ~~Chat per-application (D11.3, recuperata via merge — D14)~~ — **fatta** (`modules/chat`, D12 in
   `DECISIONS.md`): livello aggiuntivo sopra D8's tailoring in-place (le azioni "rigenera" chiamano
   `tailorCvForApplication`/`tailorCoverLetterForApplication`, non le funzioni da-zero della linea
   originale — perso il parametro `extraInstructions`, D8 non ha un punto di innesto equivalente).
   Seed automatico a costo zero su ogni swipe destra/su (riusa il report di valutazione già
   calcolato); Q&A libera (tier economy, `callModel` esteso con uno storico multi-turno);
   rigenerazione CV/cover letter deliberata anche in chat, mai automatica. **Non costruito, per
   scelta di scope (D9):** nessun tool-use/agentic loop reale. **Non riverificato dal vivo dopo il
   merge**, stesso motivo del punto 7.
9. ~~Fase 5b — estensione "apply via email" (D11.4, recuperata via merge — D14)~~ — **fatta**:
   quarto verdetto 🟣📧 `email` nel classificatore Fase 5 (`apply_analyses.mode` enum esteso via
   migration, rilevamento mailto: DOM primario + fallback JD-text conservativo), con bozza mail su
   misura (`apply-email-prompt.mjs`/`run-apply-email.mjs`, porto semplificato della variante
   `hr_application` di `modes/email.md`). Badge 📧 + bottone "Genera bozza email" +
   `ApplyEmailModal.tsx` in `swipe-web/`, integrata senza conflitto concettuale con D8 (percorso
   indipendente, mai un CV/cover letter). **Non ancora verificato dal vivo su un job reale con
   email come canale organico**, né riverificato in questa forma fusa.
10. **Fase 9 — hardening/deploy**, incluso **Hosting** (l'unica "decisione rimandata" ancora aperta).
11. ✅ **Ricerca contatti Apollo.io per `contacto` — piano CLI e piano server entrambi completi**
    (D16 in `server/DECISIONS.md`). Vedi il blockquote in cima a questo documento per il dettaglio
    completo di come il piano server (fermato a metà il 2026-08-05, Task 1-6) è stato ripreso e
    chiuso: Task 7 (il bug del LEFT JOIN — `contactProjection` riordinata mettendo `emailVerified`
    come prima chiave, la sentinella Drizzle su cui si basa il rilevamento "match trovato" di un
    LEFT JOIN annidato), Task 8-10 (frontend: tipi/query, form chiave Apollo in Impostazioni,
    bottone "Trova contatto" + `ContactModal.tsx` nel Tracker, con due bug auto-scoperti e
    corretti), Task 11 (verifica end-to-end dal vivo — login reale, chiave Apollo deliberatamente
    invalida via la vera UI, `401` reale restituito da Apollo stesso su un click reale di "Trova
    contatto"). Vedi `docs/superpowers/plans/2026-08-05-apollo-server-contacts.md` e
    `docs/superpowers/plans/2026-08-05-apollo-cli-contacto.md` per il testo completo dei due piani,
    `server/DECISIONS.md`'s D16 e `server/README.md`'s `modules/contacts` per il dettaglio di
    verifica completo. **Revisione finale sull'intero branch (dopo Task 11), 2 bug Important
    corretti prima del push:** una `callModel` non protetta in `find-contact.mjs` poteva perdere un
    contatto Apollo già trovato (già pagato in crediti) su un fallimento del provider LLM, ora
    persistito con `drafts: null`; `ContactModal.tsx` non mostrava mai email/LinkedIn a meno che
    non esistessero anche le bozze, ora sempre visibili. Entrambi ri-verificati dal vivo, zero
    regressioni nella re-review. **Resta non verificato:** un percorso `found: true` genuino
    (nessuna chiave Apollo reale disponibile in questo ambiente, stesso limite di ogni altro
    confine esterno di questo progetto). **15 gap Minor deferred, non bloccanti** (elenco completo
    in D16) — tra gli altri: fetch iniziale delle credenziali Apollo indistinguibile da "nessuna
    chiave salvata"; `foundContact` nel Tracker non keyed per application; il nuovo catch su
    `callModel` non logga l'errore, indistinguibile nei log da "nessun report ancora"; nessun
    `domain` inviato ad Apollo nella ricerca.

**Esplicitamente escluso, non un "non ancora" (D11.1, recuperata via merge — D14):** collegare
l'account personale dell'utente a LinkedIn/Indeed per la ricerca (login/scraping/automazione su
credenziali personali) — rischio di ban dell'account già noto ("LinkedIn Easy Apply con credenziali
dell'utente gestite dal server"), confermato fuori scope in modo esplicito. Lo scanner resta sulle
API pubbliche degli ATS. Da riaprire solo con una discussione esplicita, non silenziosamente.

**Non recuperato dal branch isolato, per scelta esplicita (D14 in `DECISIONS.md`):**
`modules/apply-execute`'s submit reale (contraddice D9 — "mai invio automatico" resta la regola in
vigore) e `modules/documents`'s ingestione PDF path (b) (produce un CV canonico markdown
incompatibile con la pipeline di tailoring D8, solo `.tex`).

**Promemoria dai rischi individuati nel piano originale, ancora tutti validi e sempre più rilevanti
man mano che si entra in Fase 5/6/7:** ToS degli ATS e anti-bot (gate umano sempre), costi LLM
fuori controllo (imbuto già in D4, budget cap già in Fase 2 — tenerlo d'occhio quando arrivano
più utenti reali), qualità→spam (mai abbassare la soglia 4.0/5 per mostrare più card), nessuna
skill fabbricata nel tailoring (vincolo di prodotto da testare automaticamente in Fase 6, non solo
promesso), fragilità dei form ATS (degradazione AUTO→ASSISTITO, mai un errore silenzioso).
