# Independent Czech web interface review · PR #29

Reviewed head `8bb0b47161e6aeb4a63eb65f5ac293f71fa1c2b3`. The checkout was clean at this exact revision before and after the tests. I read the PR description first, compared the catalog with the earlier ledger, and tested the supplied production build in Chromium.

**One changed message gives the wrong status after Stop.** A user who returns to an interrupted thread sees a request for an answer that can no longer be submitted. The new GitHub Approvals messages passed review in all tested states.

## Findings affecting the verdict

1. **Interrupted question, `07f0df035a3cea89`**. English “Input requested” appears as “Čeká na vaši odpověď”. This is correct for a live question. Stop a run without answering, then reload. The same present-tense label remains immediately above “Běh přerušen · Zastaveno uživatelem” even though the answer controls are gone. This reproduces at both widths. In `session-logic.ts:593–595`, only the presence of an answer changes the fallback label. Use **“Otázka pro vás”** for the shared key, or keep the current wording for live questions and use “Nezodpovězená otázka” in interrupted history. Evidence in `menus/{1440,390}/03-request.png`, `04-stop.png` and `05-reload.png`.
2. **Waiting question at 390 px, `5ab6871c01dee1db`**. English “Type your own answer, or leave this blank to use the selected option” appears as “Napište vlastní odpověď, nebo nechte pole prázdné a použije se vybraná možnost”. The blue “Odeslat” button covers part of “možnost” on the second line. Reproduced on two fresh runs with a question that accepts a choice or free text. At 1440 px the entire hint is legible. Try **“Napište vlastní odpověď, jinak platí výběr.”** Reserve space for the button if the placeholder still wraps into it. Evidence in `flow/390/09-request.png` and `menus/390/03-request.png`.
3. **Voice → Your dictionary at 390 px, `07eef13e9bd59a25`**. English “Add words, separated by commas” appears as “Přidejte slova oddělená čárkami”. The field cuts off at “Přidejte slova oddě…”, hiding the only instruction about commas. Use **“Např. Git, API”** as the placeholder and show “Slova oddělte čárkami.” as wrapping help text, or move the Add button below the field. Evidence in `more/390/03-voice.png`.

The first finding changes the meaning and is sufficient for FAIL. The other two obscure instructions in the mobile layout. Both messages already existed in the earlier ledger. No failure to send or save is inferred from the layout.

## Other visible English and minor notes

These sources bypass the Czech catalog or carry data supplied at runtime. They are separate from the 28 translation changes.

| Place | English | Visible with Czech selected | Cause and proposed display |
| --- | --- | --- | --- |
| Model picker and effort control, both widths | Reasoning / Medium | Reasoning / Medium | The server provides these labels in `CodexProvider.ts:199,318`. The picker prints the descriptor and option labels. Use “Uvažování” / “Střední” for the known controls, preserving model names. See `flow/390/06-model.png`. |
| Diagnostics → Resource monitor | Native unavailable / Native degraded | Nativní unavailable / Nativní degraded | `ResourceTelemetryDiagnostics.tsx:192` inserts the raw status. Translate each state, e.g. “Nativní monitor nedostupný” / “Nativní monitor s omezenou funkčností”. See `extra/{1440,390}/diagnostics.png`. |
| Server-created welcome thread in sidebar and search | New thread | New thread | The bootstrap flag creates a stored title in `serverRuntimeStartup.ts:347`. The new chat heading correctly says “Nové vlákno”. Use that label for a known untitled system draft only. Preserve user titles. See `flow/1440/05-new.png`. |
| Settings → Providers and Source control | “Could not start Codex CLI …”, “Claude Agent CLI … was not found on PATH.”, “gh --version exited with status 1 …” | English detail after “Nenalezeno” or “Na tomto serveru není k dispozici” | Server diagnostics. Suggested summaries “Codex CLI se nepodařilo spustit. Zkontrolujte cestu k binárnímu souboru.”, “Claude Agent CLI se v PATH nenašlo.” and “Příkaz gh --version skončil s kódem 1. Zkontrolujte cestu k gh.” Preserve raw detail for troubleshooting. |
| Command palette, `6ff43492dc27cf70` | An agent investigates a problem with Lazurio Chat | Agent prošetří problém s aplikací Lazurio Chat | Secondary text needs 262 px, with 233 px available at 1440 and 135 px at 390. The action “Prošetřit problém” is readable. Try “Agent prověří chat” or allow wrapping. See `flow/{1440,390}/08-palette.png`. |
| Command palette, `abd95723403df0ca` | New thread in {project} | Nové vlákno v projektu {project} | At 390 px even the short fixture project name ends in “proj…”. Try “Nové vlákno · {project}”. Keep the full name accessible for longer projects. |

“Default” in Browser settings is a profile name beside the translated “Výchozí” badge. Technical shortcut conditions, package identifiers, theme names, synthetic repository titles and command output were treated as data. The sidebar section “Rozpracovaná vlákna” and its per-thread status “Pracuje” appear separately as intended.

## Catalog comparison and meaning

The CSV has 11,437 distinct keys. I decoded the JSON arrays in the English and Czech cells before comparing them. All prior English values match. The current English and Czech catalogs have the same 11,455 keys. There were **11,427 unchanged Czech values, 10 edits, 18 additions and zero removals**. No other differences. The earlier review proposals are a separate column and were excluded from the comparison.

I checked each entry below against the English source and its use. The tables flatten structured messages for reading. The time variable, indexed error slot and all three mode selector branches are intact. No tag or variable was dropped. Formal address is consistent. “Review”, “pull request” and “issue” follow the developer terminology elsewhere in the catalog.

### Ten edits

| Key | English | Czech at reviewed head |
| --- | --- | --- |
| `07f0df035a3cea89` | Input requested | Čeká na vaši odpověď |
| `0462710704f77d56` | System | Podle systému |
| `4aba6b8ab9dc0484` | Light | Světlé |
| `cfa1cbe98de1978a` | Dark | Tmavé |
| `abfca5724188e907` | Working | Rozpracovaná vlákna |
| `ea57f4b5a0a6b25f` | Appearance: System / Appearance: Light / Appearance: Dark | Barevné schéma: Podle systému / Barevné schéma: Světlé / Barevné schéma: Tmavé |
| `b98758fde5f1896b` | System alerts when a thread finishes, fails, or needs input or approval. Applies to this device while T3 Code is open. | Systémová upozornění, když vlákno skončí, selže nebo čeká na váš vstup či schválení. Platí pro toto zařízení, když máte otevřený Lazurio Chat. |
| `557a6e22489fb58d` | Working section | Rozpracovaná vlákna |
| `a5169b903d6a9126` | Reset working section to default | Obnovit výchozí nastavení rozpracovaných vláken |
| `b4c541137a76b351` | Fold working and monitoring threads into a Working section. They return to the top of the inbox when they need you. The boring sidebar in Labs has no Working section. | Sbalí vlákna, která pracují nebo něco sledují, do oddílu Rozpracovaná vlákna. Jakmile vás budou potřebovat, vrátí se na začátek seznamu. Jednoduchý boční panel v Labs oddíl Rozpracovaná vlákna nemá. |

### Eighteen additions

| Key | English | Czech at reviewed head |
| --- | --- | --- |
| `4e78a6a45f544112` | This environment has no GitHub account to read with. Sign in to the GitHub CLI or save a token, then try again. | Toto prostředí nemá účet GitHub, přes který by mohlo číst. Přihlaste se v GitHub CLI nebo uložte token a zkuste to znovu. |
| `829ce3bb85ae61f2` | GitHub is limiting requests. Try again later. | GitHub omezuje počet požadavků. Zkuste to později. |
| `85b5375ebd871231` | GitHub is limiting requests until {time}. Try again then. | GitHub omezuje počet požadavků do {time}. Pak to zkuste znovu. |
| `ade5ef83937a3f3c` | GitHub could not be read. Try again. | GitHub se nepodařilo načíst. Zkuste to znovu. |
| `496c15bc86ade411` | Asking GitHub what is waiting for you | Zjišťuje se na GitHubu, co na vás čeká |
| `94f0bbbc2972e28b` | Could not load approvals | Schvalování se nepodařilo načíst |
| `53c1e9ccc2c65243` | Pull requests to review | Pull requesty k review |
| `bdaa050669ede5df` | No pull requests are waiting for your review. | Na vaše review nečeká žádný pull request. |
| `7ce300f08a6f59cf` | Issues assigned to you | Issues přiřazená vám |
| `8edb1911b9845ebf` | No open issues are assigned to you. | Nemáte přiřazené žádné otevřené issue. |
| `96b37bb6ad21ddf5` | Approvals breadcrumb | Drobečková navigace schvalování |
| `688fefe633059e3b` | Approvals | Schvalování |
| `2118bf68cdca6d87` | Refresh approvals | Načíst schvalování znovu |
| `1fd9b2d2e4e95adf` | GitHub has more than this list shows. | Na GitHubu je toho víc, než ukazuje tento seznam. |
| `91e80cbba67a7dd8` | Show all on GitHub | Zobrazit vše na GitHubu |
| `f38848618bd05240` | {error} Showing what loaded last. | {error} Zobrazuje se naposledy načtený stav. |
| `08ea7b97c7aa5ff9` | Nothing is waiting for you | Nic na vás nečeká |
| `9134ee814530539d` | Pull requests on GitHub that need your review and issues assigned to you appear here. | Tady uvidíte pull requesty na GitHubu, které potřebují vaše review, a issues přiřazená vám. |

The 18 additions match the heading, sidebar link, navigation and refresh labels, loading caption, list sections, empty states, overflow link and failures in `ApprovalsPage.tsx` and `ApprovalsSidebarItem.tsx`. “Schvalování” is consistent across the entry points. The empty state describes both review requests and assigned issues. The stale-data warning correctly retains the preceding error. No Czech label in these views overlapped or was cut off.

For the edits I checked the notification and sidebar settings, search and reset labels, the sidebar section, theme choices, editor labels, appearance shortcut and timeline projection. “Světlé” and “Tmavé” agree with “Barevné schéma”. The product name in the notification refers to the running app. The only incorrect meaning I found in the edits was the interrupted question.

### Independent sample

I read **427 other English–Czech pairs**. The sample has 427 distinct keys and English values, none of the 28 above. I found no further definite wrong meaning, broken Czech or missing ordinary Czech wording in those pairs. This is a targeted sample, not a second full linguistic review of the catalog.

The reproducible selection is in `compare.py`, with the exact ordered pairs in `sample.tsv`. I indexed single-line literals in double quotes, backticks or JSX text in web source `.ts` and `.tsx` files, skipping paths matching `test|stories|\.gen\.`. I considered plain English strings of at least four characters. Within each group I ranked by descending number of matching files, then ascending key. I kept one key per English wording and skipped wording already sampled. A file match is a sampling hint, since identical English text can have multiple contexts.

| Order | Source path match or filter | Read |
| --- | --- | ---: |
| 1 | PendingUserInput, Approval, Question or UserInput | 45 |
| 2 | Sidebar or sidebar/ | 65 |
| 3 | Composer, composer, ModelPicker, RuntimeMode, Permission, NewThread or NewChat | 85 |
| 4 | session-logic, chat/, ChatView, Thread or thread | 72 |
| 5 | settings/ | 110 |
| 6 | All indexed files, English matching `fail`, `unable`, `error`, `cannot`, `could not`, `can.t`, `couldn.t` or `unavailable`, case-insensitive | 50 |

## Browser coverage

I ran the built web app and server with clean, disposable homes, an empty inherited environment, a read-only checkout and isolated network namespaces. The GitHub service and agent were synthetic. I paired fresh Chromium profiles with locale `cs-CZ` at 1440 × 900 and 390 × 844. I inspected screenshots at both sizes, including full-size views of suspected problems, and compared visible text with accessibility snapshots and overflow measurements. Evidence filenames below are relative to the screenshot collection.

- **Language passed at both widths.** Fresh profiles started in English. I opened the Language control in Settings → General, selected Čeština, reloaded and confirmed Czech remained selected. Choosing English restored English. Explicitly choosing the system default also produced Czech. See `lists`, `more` and `extra`.
- **Chat and navigation.** Home, New chat, model and permission pickers, sidebar, project filter, thread menu, search results, command palette and appearance submenu. See `flow`, `talk`, `more` and `extra`.
- **Settings.** All 21 visible navigation pages at each width, including the Labs prompt and content. Also checked Diagnostics, Tools and open-source licenses. The legacy Beta, Integrations and Storage routes reached Labs, Browser and Maintenance. Secrets redirected to General with no configured secret provider. See `settings`, `more` and `extra`.
- **GitHub Approvals.** Started without credentials in a fresh session. Verified the sign-in instructions plus Settings and Retry actions in `more/390/05-signed.png` and `more/1440/05-signed.png`. Separate sessions covered loading, both lists, each list empty alone, both empty, missing authors, long titles, more results, a filtered first page, read failure, rate limits with and without a retry time, and stale data after a failed or throttled refresh. See `lists` and `untimed`.
- **Thread states.** A synthetic provider produced an active run, a waiting multiple-choice question with free input, interrupted history after reload, and a supervised command approval with readable “Odmítnout” and “Schválit” controls. On the narrow run I temporarily widened the viewport to activate Stop and returned to 390 px for the history check. See `menus`, `flow` and `dialog`.

**Limits.** I did not rebuild the supplied artifacts, test a deployed service, real accounts, a physical phone, other browsers or native clients. I did not test the Secrets panel behind the redirect, every setting below the fold, every submenu, the appearance shortcut notification at runtime, or actual approval execution. Suggested replacements have not been applied or tested.

**Verdict: FAIL**
