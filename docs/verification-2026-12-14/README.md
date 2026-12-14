# MG Fakturakoll · leveranskontroll 14 december 2026

**Beslut för produktion — FAILED.** Koden är avsedd för lokal provning och granskning i en draft-PR. Den fullständiga beroendekontrollen för Sites underkändes, OCR missar täckningsmålet och driftkrav återstår. Ingen sammanslagning eller publicering ingår.

- Basen är `2d392094a02c35d487874d4f238cea13847ff3bf`. Grenen heter `codex/mgeorge-final-complete-verification`.
- Källversionen för den levererade applikationen är `dba796dc77d11e7a5108f18c3410d53bc20c4980`. De två sista ändringarna rör enbart Node-tester, med slutversion `60407b68b251d007c87245c40d7450b7e82f6900`. Rapporten tillkommer efter mätning. GitHub Actions på PR:ns mergeversion redovisas separat i GitHub.
- Utgångsläget var [258,5/330](../cleanup/33-assessment.json). Ny bedömning är **261,5/330 eller 7,92/10**. 27 områden ligger på minst 8, inget på 9,5. Det krävs både 313,5 poäng och minst 9,5 i varje område.
- Ordningen var att skydda belopp och original, följa riktiga arbetsflöden, pröva behörigheter och därefter köra om kontrollprofilerna. Inget kundoriginal eller verkligt medgivande användes i testerna.

## Avgränsning och grundorsaker

Node startar genom `scripts/start`, använder `apps/api`, `src/server.js`, SQLite, `public/` och dokumentarbetare vid behov. Sites använder React, Vinext, Workers och D1/R2. Genomgången omfattade Node-dispatchern med fasta och dynamiska vägar, 45 Sites-filer för API-rutter, deras gemensamma tjänster och 24 SQL-migreringar. En fil kan hantera flera metoder eller åtgärder. Inventeringen ger ingen egen garanti om exekvering av varje gren. Se [arkitekturen](../architecture/ARCHITECTURE.md).

| Problem och orsak | Åtgärd | Ny kontroll |
|---|---|---|
| En ny bilaga kunde ärva tidigare värden och kryss för granskning. Uppdelade belopp fördes inte vidare konsekvent. | Nollställ dokumentbundna fält och attest. Förifyll bara balanserade belopp. Servern avvisar även en ensam moms- eller nettodel över totalen. | Byt mellan PDF, tom text och PDF igen. Läs lagrade värden och kör negativa fall i `manual-invoice-ocr`. |
| Förslagsvyn kunde erbjuda allokering som saknade förutsättningar. Upprepade läsningar och sökning per faktura gjorde listor dyra. | Återanvänd samma inlästa uppgifter, indexera transaktioner och gruppera ursprungsfel per faktura. Visa orsaken i gränssnittet och pröva den på nytt vid skrivning. | `bank-import-api-q8`, `bank-ui`, `manual-allocation-evidence-api`, 2 000-radersprov och saldokontroll efter omstart. |
| Mobilmenyn kunde tappa fokus. Historik kunde visa ett föråldrat svar. Smala paneler klippte innehåll. | Fokus och återgång med Escape, särskild reserv för hjälpsidan, versionskontroll vid omladdning, radbrytning av rubriker, sökfält och export. | Chromium med faktisk tangentbordsinmatning och mätning av både sida och panel. Visuell kontroll och ett nytt prov som först visade att Avbryt delvis föll utanför fakturadialogen vid 320 px. Knapparna ryms nu på varsin rad. |
| I en 720 px hög vy pressade en fast sidomeny ihop företagsnamnet och gjorde länken Import & underlag oåtkomlig. | Låt navigeringen rulla i höjdled och företagsrutan behålla sin höjd. | Före rättningen misslyckades fokusprovet vid 1 024 × 720. Med 600 px höjd i sex bredder gick det att fokusera länken, trycka Enter och få rätt vy. Namnet rymdes i alla sex fall. |
| Skriv- och integrationsknappar kunde vara aktiva för fel roll. | Knyt knappar till aktuell företagskontext och befintliga klientregler. Även den fristående Gmail-vyn följer klientens administratörskrav för ändringar. | Riktiga rollvyer, kund- och leverantörslistor, läsare nekad skrivning utan revisionsändring, administrativ AI-status och meddelandekö. |
| Svag optisk läsning av halvvarvsroterat papper gav oläsliga ord. | Gör högst ett extra försök med 180 graders rotation vid låg säkerhet utan kända etiketter. Kräv tydlig förbättring och minst tre rubriker. Behåll en hel observation och originalet. | Samma syntetiska faktura i 0, 90, 180 och 270 grader samt separat blindprov nedan. |
| Arton banktester började falla efter 1 december. En mall för testsvar kapade alla medgivanden vid ett fast datum. | Svara med efterfrågat slutdatum i tester med verklig klocka. Behåll den fasta klockans prov där banken förkortar giltigheten. Ingen ändring av bankens produktionsregler. | 439 riktade banktester, inklusive utgångna medgivanden, samt full Sites-svit. |

## Start och lokala verifieringar

I avskild miljö prövades ren start, ny start med befintliga lokala inställningar, frånvaro av integrationsnycklar, `npm start`, `npm run dev`, `npm run doctor` och kontrollerat stopp. Upptagen port gav begripligt meddelande och felkod. Både startsida och hälsokontroll gav HTTP 200 efter omstart. Sites kördes från byggda filer med lokal Wrangler. Skrivande tester gjordes i separata databaser. En start mot skarp databas är NOT RUN.

Ubuntu 24.04 i WSL, UTC, rena Git-kopior, npm med låsta beroenden och Chromium. Status gäller exakt det angivna provet. Ett godkänt avslag är ett godkänt test. Sviter och Node-versioner överlappar och ska inte summeras. Rader med kommandon och övningar räknar körningar, inte underliggande enhetsfall.

| Svit eller grind | Godkända | Fel | Överhoppade | Blockerade | Resultat |
|---|---:|---:|---:|---:|---|
| `npm run check` | 1 | 0 | 0 | 0 | VERIFIED, 350 JS-filer |
| `npm test` | 3 366 | 0 | 0 | 0 | VERIFIED |
| `quality:node` 22.23.4 | 3 366 | 0 | 0 | 0 | VERIFIED |
| `quality:node` 24.22.1 | 3 366 | 0 | 0 | 0 | VERIFIED |
| `quality:sites` tester | 5 960 | 0 | 0 | 0 | VERIFIED |
| `quality:sites` övriga steg | 7 | 1 | 0 | 0 | FAILED, full audit |
| `quality:bridge` | 47 | 0 | 0 | 0 | VERIFIED |
| `quality:performance` | 3 | 0 | 0 | 0 | VERIFIED för 1/10/100 |
| `quality:browser` | 78 | 0 | 0 | 0 | VERIFIED med syntetiska API-svar |
| `npm run build` | 1 | 0 | 0 | 0 | VERIFIED |
| `quality:e2e` utförda kontroller | 1 658 | 0 | 0 | 0 | VERIFIED lokalt, se matrisens separata begränsningar |
| Egenkontroll av kundfakturor och internlänkar | 14 | 0 | 0 | 0 | VERIFIED |
| Publika banklänkar i fyra roller | 8 | 0 | 0 | 0 | VERIFIED för destinationer |
| Kort sidomeny, 600 px hög | 6 | 0 | 0 | 0 | VERIFIED |
| Manuella flermatchningar i `test/quality8` | 17 | 0 | 0 | 0 | VERIFIED |
| Syntetisk företagsacceptans Node / Sites | 500 / 1 251 | 0 | 0 | 0 | VERIFIED |
| Isolerad återställningsövning | 1 | 0 | 0 | 0 | VERIFIED |
| Oberoende OCR-mål, en bedömning per motor | 0 | 2 | 0 | 0 | FAILED, recall |

`npm run check`, `npm test` och båda `quality:node` kördes på `60407b6`. Övriga obligatoriska slutprofiler kördes på `dba796d`. De enda filerna som skiljer versionerna är `test/company-read-api.test.js` och `test/db.test.js`. Sites, bryggan, bygget, kapacitetsprovet och webbläsarproven använder inte dessa filer. Företagsacceptans, separat flermatchning, återställning och OCR avser `c6a2d7a` med oförändrade berörda moduler. Senare ändringar gäller testfiler, testservrarnas portar och Sites-stilmallen.

En tidigare parallell körning av `npm test` på `dba796d` gav 3 365 godkända och ett fel, `ECONNRESET` vid statusläsning. En direkt omkörning gav 3 366 godkända och tre riktade körningar gav 6/6 vardera. Problemet gick att upprepa genom att fördröja den andra förfrågan 6,6 sekunder under synkron testuppstart. Med delad anslutning föll 1 av 2 prov. När varje anrop öppnade en ny förbindelse gick 2 av 2 igenom med samma fördröjning. Rättningen gäller enbart testklienten. Den gör inga automatiska omförsök.

En annan parallell körning på `d54359e` gav 3 355 godkända och 11 fel. Följande två problem undersöktes var för sig.

- Saldoprovet läste första fakturan oavsett identitet. När registreringarna skedde på var sin sida om ett sekundskifte kom leverantören först och rätt värde för den raden var noll. Felet reproducerades med tidsstämplar en sekund isär. Provet väljer nu rätt ID och kräver både kundens betalda 125 000 öre, kvarvarande 62 500 öre och leverantörens oförändrade 25 000 öre. Alla 22 databasprov passerade i både Node 22 och 24.
- Tio lokala transportprov avvisade ett nygenererat klientcertifikat. En separat mätning i samma WSL-miljö registrerade att klockan gick bakåt 940 ms under en minut. Det kan göra att ett precis utfärdat testcertifikat tillfälligt ligger i framtiden. Tidsförskjutningen under själva felet är inte belagd. Tre nya körningar av transportfilen gav 25/25 vardera. Vid slutkontrollen gav de tre berörda testfilerna tillsammans 53/53. Giltighetskontrollen, nyckelhanteringen och produktionskoden är oförändrade.

Provningen hittade också en kollision när två lokala testservrar försökte använda 5178. Den reproducerades med två samtidiga starter. Testservrarna får nu egna portar från operativsystemet. Den fristående manuella serverns port är kvar. I ett annat försök saknade 13 Gmail-fall en företagskontext i sin komponentladdare. Den är korrigerad och ett nytt test kräver att ekonomrollen får läsa men inte starta Gmail-hämtning. Samtliga 31 tester i den filen kördes om.

Första försöket med webbläsarprofilen saknade en användbar Chromium-sökväg i den rensade processmiljön. Automatisk installation av webbläsarens systempaket krävde administratörsrättigheter och avbröts. Efter låst installation av testverktygen och Sites kördes alla 78 fall med `--skip-install` och en absolut sökväg till befintlig Chromium 151.0.7922.34 med lokala bibliotek. Ett första separat försök med `test/quality8` stoppades före testerna av isoleringsskyddet. Omkörningen angav `NODE_ENV=test`. Inga valideringar stängdes av.

De tre slutliga Node-processerna returnerade framgång var för sig. Det omgivande WSL-kommandot rapporterade ändå slutkod 1 efter utskriften av resultaten. Orsaken till den yttre koden är inte fastställd. En separat kontroll av de båda testkvittona, totalsummorna, processutfallen och npm-loggen gick igenom. Inget test avbröts. Den unika radtäckningen i laddade filer var 92,06 % respektive 92,08 % för Node och 86,95 % för Sites. Siffrorna omfattar enbart filer som respektive profil laddade.

### Beroenden för Sites

Den ordinarie fulla kontrollen gav 1 kritiskt, 4 höga och 9 måttliga fynd. `cross-spawn` fick kritisk nivå. `@cloudflare/vite-plugin`, `miniflare`, `wrangler` och `ws` fick hög nivå. Produktionsurvalet gav 1 måttligt fynd. Detta är npm:s klassning i den installerade beroendekedjan. Någon praktisk exploatering har inte prövats. En separat provkopia med uppdaterade byggberoenden, Next.js och låsfil gav 0 fynd i produktionsurvalet samt 7 måttliga, 0 höga och 0 kritiska totalt. Alla 5 960 tester, typkontrollen, minimatch och produktionsbygget godkändes i provet på `2c32c87` med separat paketändring. Kandidaten prövade Next.js 16.4.5, Cloudflares Vite-plugin 1.72.2, Workers-typer 5.20261201.1, Wrangler 4.171.0 och uppdaterade transitiva beroenden. Den provkopian ingår inte i grenen. Ingen ändring av auditnivån eller av den obligatoriska minimatch-kontrollen gjordes.

## Kontrollmatris och egenkontroll

[Den befintliga profilen](../../scripts/quality/browser.mjs) använder syntetiska API-svar. [Det nya provet](../../qa/browser/local-e2e.mjs) använder Chromium, verkliga API-svar och en [tillfällig lokal runtime](../../qa/browser/local-runtime.mjs). Webbläsaren tillåts endast nå sin egen lokala server. Identitet och medgivande för testkontot är syntetiska. D1 och R2 körs lokalt under Wrangler. Testet laddar samtliga migreringar och behåller lagringen över omstart.

Den primära körningen nedan använder [den versionsstyrda testkoden](../../qa/browser/local-e2e.mjs). Den privata filen `Kontrollmatris-slutlig.csv` kompletterar råmatrisen med separata kontroller av kundfakturor och länkar. Matrisen har de åtta begärda kolumnerna. Varje rad är knuten till runtime, vy, roll och etikett. Samma knapp i olika vyer eller roller ger flera rader. Identiska etiketter inom samma vy och roll kan slås ihop. Ett antal rader gäller ett helt arbetsflöde eller en behörighetskontroll.

I 26 huvudvyer registrerades 4 422 synliga förekomster inklusive upprepningar vid olika bredder. Webbläsarprovet körde **1 658 kontroller**, registrerade 1 920 API-svar och samlade 246 skärmbilder för vy och bredd. Inga sidfel registrerades. Efter gruppering och separat egenkontroll finns **1 586 rader**. Av dessa är 71 sidvisningar. Återstående 1 515 avser kontroller, arbetsflöden eller behörigheter, varav 30 enbart behörighet.

| Runtime | Vy och roll | Övriga rader | Provade | VERIFIED | FAILED | BLOCKED | NOT RUN |
|---|---:|---:|---:|---:|---:|---:|---:|
| Node | 11 | 236 | 232 | 232 | 0 | 4 | 0 |
| Sites | 60 | 1 279 | 1 271 | 1 271 | 0 | 8 | 0 |
| Summa | 71 | 1 515 | 1 503 | 1 503 | 0 | 12 | 0 |

De 71 sidvisningarna är VERIFIED och redovisas separat från antalet provade åtgärder. De 12 spärrade raderna avser fem anslutningar till Gmail, fem medgivanden för utskick, en bankförnyelse och en bankuppdatering. Noll NOT RUN gäller den avgränsade matrisen. Ej inventerade tillstånd saknar status.

Länkproven omfattar bland annat de två publika Swedbank-anvisningarna. Webbläsaren kontrollerade klickmål i fyra roller. Destinationerna svarade HTTP 200 vid separat anonym sidladdning. Inga lokala identitetsuppgifter följde med. I den separata egenkontrollen skapade Node-administratören och de tre skrivande Sites-rollerna varsin kundfaktura med dubbelklick. Exakt ett skrivande anrop per registrering, exakt en sparad faktura på 123 456 öre, utfärdad 2026-12-31 och förfallen 2027-01-30, kontrollerades efter omstart. Läsaren öppnade den sparade fakturan i skrivskyddat läge.

### Täckningsgräns

Ingen extern signering eller försändelse utfördes. Ett prov av behörighet, dialog eller avbryt visar bara den angivna egenskapen. Matrisen styrker inte alla elva delkrav för alla tillstånd i varje kontroll. Alla dynamiska dialoger, felkombinationer och kundspecifika tabellåtgärder är inte uttömmande inventerade. Fullständig knappacceptans är därför fortfarande BLOCKED.

Node har 11 huvudvyer med lokal administratör. Sites har 12 arbetsvyer och tre fristående sidor med owner, admin, accountant och viewer. Bredderna är 320, 390, 768, 1 024, 1 440 och 1 920 px för Node och Sites owner. Övriga Sites-roller har 390 och 1 440 px. Skärmbilderna är lokala och ingår inte i det publika repot. Den visuella granskningen omfattar översiktsbilder och närbilder av upptäckta avvikelser. Varje pixel och tänkbart dialogläge har inte inspekterats.

Det ekonomiska provet följer faktura `0606` med referens `000018`, netto 300 000 öre, moms 75 000 öre och totalt 375 000 öre. Node går via CSV-förhandsgranskning och sparad import. Sites använder en manuellt registrerad transaktion med granskningsbeslut. Efter en enda matchning och omstart läses historiken tillbaka. Det hämtade dokumentet jämförs byte för byte med det uppladdade originalet. Node visar betald med noll kvar. Sites kräver fortfarande granskning av betalningsunderlaget. Den skillnaden bevarar gränsen mellan manuellt beslut och bankverifiering.

## Observationer om ekonomi, OCR och drift

### Dokument och OCR

| Underlag per motor | Precision | Recall | Helt rätt | Manuell granskning | Medeltid Node / Sites |
|---|---:|---:|---:|---:|---:|
| 40 textfall | 100 % | 100 % | 40/40 | 70 % | 0,31 / 0,35 ms |
| 3 text-PDF | 100 % | 100 % | 3/3 | 0 % | 113 / 113 ms |
| 2 skannade PDF | 100 % | 100 % | 2/2 | 100 % | 1 419 / 1 419 ms |
| 4 raster, inklusive blank och pixlig | 96,67 % | 70,73 % | 3/4 | 100 % | 970 / 970 ms |
| 10 läsbara bilder, fryst v2, 10 obligatoriska fält | 100 % | **74 %** | 1/10 | 100 % | 2 190 / 2 186 ms |

För kontrollmängden [v2](../../scripts/quality8/measure-ocr-holdout-v2.mjs) frystes facit i `c17365187c5e97f164199e7ab070e6dacca6abec`. En lokal bindning till `c6a2d7a` skapades och checkades in i en engångskopia före OCR. Kontroll av källfiler, mätmiljö och korpus var stabil. Samma optiska läsning ligger till grund för båda motorerna. Räkna inte dem som oberoende dokument.

74 av 100 obligatoriska värden hittades utan felaktigt returnerat värde. När förvald riktning utesluts blir utfallet 64/90. För alla 13 fälten blev det 97/130. De båda svåra extrafallen lämnades för granskning. Inget kritiskt fel fick grönt i provet, men inga läsbara kontrollbilder blev heller gröna. Precisionen översteg målet 99 %. Recall låg under både målet 95 % och det tidigare kravet på 85 %. De två extra vinklarna som nu fungerar i det separata rotationsprovet ökade inte kontrollmängdens recall. Ingen anpassning efter dess facit har gjorts.

De bredare testsamlingarna prövar bland annat kredit, flera sidor, beloppskonflikter, ofullständiga dokument och olika etiketter. Mätvärdena ovan är inga separata dokumenterade framgångstal för varje språk, momssats, kreditlayout eller skadetyp.

### Integrationer

| Område | Isolerat prov | Faktisk drift och nästa steg |
|---|---|---|
| Gmail och dokument | VERIFIED för status, skillnaden mellan hämtning och schema, bilagor, kö, återförsök, lokal automatik och granskning. | BLOCKED för bekräftad kadens. Skrivskyddad observation visar konfigurerad anslutning med gammalt körningskvitto. Följ ett nytt schemalagt jobb från rätt konto till sparat original, köbeslut och slutkvitto. |
| Bank | VERIFIED med syntetiskt medgivande, bankfil, rätt konto, upprepning och avbrott. | BLOCKED. Behörig firmatecknare behöver förnya medgivandet hos bankleverantören med BankID, välja rätt företagskonto i SEK och sedan kontrollera manuell och separat automatisk hämtning. |
| Bankgiro | VERIFIED för lokala format- och bryggprov. | BLOCKED. Bekräfta avtal, aktiverad rapportkälla och behörighet, konto och rapportprofil. Verifiera ett av banken levererat original mot rätt insättning. |
| OpenAI | VERIFIED för lokal konfiguration och avslag, struktur, timeout, återförsök, reservväg, beständig budgetreservation, dubblett- och företagskontroller med testtransport. | BLOCKED för modellåtkomst och jämförelse med live-AI. Kräver [granskad modell, beslut om integritet, säkerhet och kostnad, besluts-ID, ägarlista, organisationsbindning och godkänd budget](../integrations/openai.md). Ingen aktivering, kostnad eller dokumentöverföring. |
| Scheman | VERIFIED för [separat schemakörning av moln-OCR](https://github.com/sharbel0022/Mgeorge/actions/runs/49263233568) på huvudgrenen med 0 bearbetade och 0 fel. | Körningen verifierar inte schemalagd Gmail-import, bankhämtning eller slutförd dokumentbehandling. |
| Säkerhetskopia | VERIFIED för isolerad återställning. | BLOCKED för full återställning av aktuell driftmiljö med nyckelåtkomst och verklig RPO/RTO. |

Den observerade dokumentkön visade framför allt pågående mänsklig granskning. Osäker motpart, lågt förtroende, ofullständiga identiteter och datum är olika skäl till granskning. Inget underlag godkändes i drift för att minska kön. Körning utan nya poster isolerar inte orsaken till ett uteblivet schema. Nästa steg är att jämföra utlösarens kvitto, anropet till tjänsten och tjänstens avslut inom samma tidsfönster.

### Kapacitet

Bankprovet kör 10 transaktioner per företag i SQLite med syntetisk leverantör, omimport och samtidiga anspråk. I samtliga mätningar klarades isolering, omimport och samtidighet. Exakt 10, 100 och 1 000 poster sparades. p95 avser inledande synkförsök per företag. RSS är högsta observerade processminne inom omgången och inkluderar tidigare omgångar.

| Företag | Totalt före / efter, ms | p95 före / efter, ms | RSS före / efter, MiB |
|---:|---:|---:|---:|
| 1 | 591 / 965 | 88,9 / 123,4 | 100,6 / 98,3 |
| 10 | 3 846 / 5 585 | 331,5 / 366,1 | 189,6 / 168,3 |
| 100 | 42 509 / 69 141 | 378,4 / 484,7 | 518,0 / 514,5 |

Hela mätningen tog **46,96 s före och 75,71 s efter**. Samtidigt pågick andra testsviter. En tidigare mätning på `68e6f41` tog 46,72 s. Variationen är för stor för att dra slutsatser om en generell hastighetsvinst. Omimportens p95 vid 100 företag ökade från 342 till 1 131 ms i den belastade körningen.

I en ny mätning i följd från `2d39209` till `980462a` blev tiden 79,31 → 43,26 s. Starten för ett företag tog ovanligt lång tid på basversionen. Med flera mätningar ändras alltså vilken källversion som ser snabbast ut.

| Företag | Totalt före / efter, ms | p95 före / efter, ms | RSS före / efter, MiB |
|---:|---:|---:|---:|
| 1 | 14 148 / 627 | 3 171,9 / 93,7 | 98,4 / 99,3 |
| 10 | 8 021 / 3 837 | 412,6 / 317,7 | 142,5 / 149,2 |
| 100 | 57 129 / 38 780 | 462,5 / 372,5 | 518,8 / 519,5 |

Vid slutprovet på `dba796d` med samtidig installation och fulla sviter tog profilen 110,18 s. Resultaten för 1, 10 och 100 företag var 10 232, 27 530 och 68 326 ms. Motsvarande p95 var 161,2, 647,9 och 474,7 ms. RSS var 93,3, 136,8 och 515,0 MiB. Ingen produktionslatens eller garanterad kapacitet kan härledas ur dessa tal.

Separat mätning med 2 000 syntetiska fakturor, bankposter och allokeringar per databas, basen mot `0baaf97`. Node-koden är identisk med levererad applikationskod för dessa vägar. I Chromium tog första synliga fakturaraden 3 847 → 2 859 ms och filtrering till en rad 50 → 45 ms. Medianen av fem anrop efter uppvärmning inklusive JSON-läsning blev 353 → 247 ms för fakturor, 592 → 468 ms för bankposter och 707 → 239 ms för förslag. Det är en lokal mätserie med en specifik fördelning av betalningar.

### Återställning och publiceringskontroll

[Återställningsövningen](../../scripts/run-saas-recovery-acceptance.mjs) verifierade 430 av 430 SHA-256-värden över 185 567 855 byte, 27 tabeller och 22 negativa kontroller. Två fakturor och två bankposter på totalt 75 000 öre per kategori, en allokering på 62 500 öre samt återtagna krediter och länkar bevarades. Återställning med kontroll tog 13 936 ms. Den simulerade återställningspunkten på 15 minuter och tidsgränsen 60 sekunder utesluter operatör, molnhämtning, nyckelåtkomst och produktionsstart.

Vid `60407b6` omfattade den lokala publiceringskontrollen 2 870 spårade filer. Den lokala nyckelns värde gav noll träffar i dessa. Mönsterkontroll av 4 617 historiska textobjekt i det tidigare urvalet vid `c6a2d7a` gav inga träffar på de valda nyckelmönstren. De två historiska CSV-objekten hade samma sökväg för en testfil. Kontrollen av valda format och filnamn utesluter inte varje möjlig personuppgift, binär kodning eller historisk hemlighet. Ingen historik skrevs om. Inställningar, privata driftvärden, matris, skärmbilder och loggar hålls utanför Git.

## Bedömning av alla 33 områden

Betygen är en samlad bedömning mot de ursprungliga kriterierna. VERIFIED gäller det beskrivna provet. FAILED betyder att en uttrycklig gräns inte klarades. BLOCKED innebär ett kvarstående hinder. NOT RUN avser ej utförd kontroll. En godkänd lokal kontroll kan därför ha kvarstående driftkrav.

| Nr | Område | Före | Nu | Status | Testbevis | Kvar att visa |
|---:|---|---:|---:|---|---|---|
| 1 | Design | 8 | 8 | VERIFIED | Svartvit presentation på båda plattformarna. Visuell stickprovskontroll av huvudvyer vid 320 och 1 440 px. | Inget komplett hjälpmedels- eller användbarhetsprov. |
| 2 | Startsida | 8 | 8 | VERIFIED | Ekonomiöversikt, meny, omladdning och länkar till beloppen. Syntetiska summeringar i economy-payment-evidence. | Ingen fullständig kontroll av kundreskontran i drift. |
| 3 | Navigation | 8 | 8,5 | VERIFIED | Riktiga länkar, retur, fokus och Escape per vy. Mobilmenyn på Hjälp fick ett fungerande fokusmål. | Fler dialoger och skärmläsare återstår. |
| 4 | Mobil | 8 | 8,5 | VERIFIED | Vid 320 px ryms rubriker i Node samt export, kontaktsökning och båda åtgärderna i fakturadialogen i Sites. Kontroll med skärmbild och mätning. | Chromium med ändrad bredd. Fysisk telefon och bankinloggning återstår. |
| 5 | Sök/filter | 8 | 8,5 | VERIFIED | Träff och noll träffar för 0606, status, kö, bankfilter och sökning bland 2 000 fakturor. | En lokal belastningsserie. Ingen distribuerad svarstidsgräns. |
| 6 | Minimal manuell hantering | 6,5 | 6,5 | FAILED | Alla tio läsbara kontrollbilder krävde granskning. Osäkra data stoppades. | För liten automatiskt behandlad andel. |
| 7 | Kundfakturor | 8 | 8 | VERIFIED | Dubbelklick gav ett anrop och en faktura på 123 456 öre. Fyra skrivande rollfall och en läsare efter omstart, över årsskiftet. | Kundbetalning i ekonomitester. Det fulla dokumentprovet i Chromium gäller leverantörsfaktura. |
| 8 | Leverantörsfakturor | 8 | 8,5 | VERIFIED | PDF till registrering, bankpost, manuell matchning och omstart. Sites bevarar nu kontrollerat netto och moms. | Fler leverantörslayouter och verklig bankhändelse återstår. |
| 9 | PDF | 8 | 8,5 | VERIFIED | Tre text-PDF och två bild-PDF gav exakta fält. Originalet kunde hämtas byteidentiskt efter omstart i båda apparna. | Liten syntetisk uppsättning. Bild-PDF delar OCR-begränsningar. |
| 10 | Bild-OCR | 6,5 | 6,5 | FAILED | Fyra rotationsvinklar klarade kärnfälten. Fryst prov gav 74 % recall och 100 % precision för tio obligatoriska fält. | Ny oberoende population behövs vid ny optisk förbättring. |
| 11 | Gmail | 7,5 | 7,5 | BLOCKED | Återförsök, bilagor och schemaläggning med testtransport. Behörighetsprov i båda Gmail-vyerna. | Inget färskt kvitto på schemalagd hämtning av berättigad bilaga. |
| 12 | Automatisk registrering | 8 | 8 | VERIFIED | Försiktiga registreringsregler, beständig kö och återstart i document-queue-recovery och gmail-retry-automation. | Verklig genomströmning för säkra normalfall återstår. |
| 13 | Dubbletter | 8 | 8 | VERIFIED | Omimport, samtidiga anspråk, spärr mot dubbel lagring och en aktiv matchning efter omstart. | Lokal last och syntetisk motpart. |
| 14 | Dokumentgranskning | 8,5 | 9 | VERIFIED | Byte av PDF till ett tomt underlag nollställer fält och attest. Ny fil kräver ny granskning. Negativa beloppsprov. | Ingen avbrottsövning i skarp R2. |
| 15 | Swedbank | 6,5 | 6,5 | BLOCKED | Giltigt och utgånget testmedgivande, omval, kontogräns och avbrott. Rättad datumhantering i testbanken. | Banken behöver förnyad auktorisation. |
| 16 | Automatisk bankhämtning | 6,5 | 6,5 | BLOCKED | Syntetisk synk med 1, 10 och 100 företag, omförsök och konkurrerande jobb. | Ny faktisk hämtning och efterföljande automatisk körning saknas. |
| 17 | Bankgiro-import | 8 | 8 | BLOCKED | CSV med förhandsgranskning och sparat original. Formatprov för specifikationer och 47 tester av bryggan. | Källa, avtal, rapportprofil och verkligt original krävs. |
| 18 | Verklig betalare | 8 | 8 | VERIFIED | payer-evidence och reconciliation-manual-provenance håller isär rapporterad betalare och manuellt beslut. | Aktuell bankidentitet kräver eget källbevis. |
| 19 | Verklig OCR/referens | 8 | 8 | VERIFIED | 000018 bevarat i webbläsarkedjan och 0599 hålls isär från 599 i källproven. | En referens räcker inte för att styrka en inbetalning. |
| 20 | Automatisk matchning | 8 | 8 | VERIFIED | Förslag ändrar inget saldo. Saknat original och medgivandehinder visas före allokering och prövas igen på servern. | Ingen uppmätt falskmatchningsfrekvens i drift. |
| 21 | Delbetalning | 8 | 8 | VERIFIED | Delbetalningar och restsaldo i manual-multiple-allocation och ekonomiproven. | Inte alla kombinationer med äldre krediter. |
| 22 | Överbetalning | 8 | 8 | VERIFIED | Överskott, återföring och gränser prövas i fördelnings- och returfallen. | Ingen faktisk återbetalning. |
| 23 | Flera fakturor per betalning | 8 | 8 | VERIFIED | Flera delbelopp per bankpost, oförändrade totalsummor och motprov i båda API-sviterna för manuell flermatchning. | Ingen verklig samlingsinsättning. |
| 24 | Historik | 8 | 8,5 | VERIFIED | Ny matchning syns i händelsehistoriken efter tjänsteomstart. Registerexport och versionsstyrd omladdning provade. | Ingen revision av all äldre historik. |
| 25 | Betalstatus | 8 | 8,5 | VERIFIED | Rätt betalt och kvar i Node. Manuell Sites-koppling hamnar i granskning och visas inte som bankverifierad. | Behöver jämföras med aktuella kontoutdrag i drift. |
| 26 | Kontrollera alla betalningar | 8 | 8 | VERIFIED | Sparat körnings-ID i båda apparna, omkörning samt oförändrade fakturabelopp. Delvis klart godtas enbart som avslutad lokalkontroll. | Saknade externa källor kan lämna steg ofullständiga. |
| 27 | Mejlförslag | 8 | 8 | VERIFIED | Meddelandekö, versioner, godkännande, återförsök och isolerad sändning i gmail-send och motsvarande Sites-tester. | Ingen leverans till kund har provats. |
| 28 | Schemaläggning | 6,5 | 6,5 | BLOCKED | En separat schemakörning för moln-OCR observerades med noll behandlade dokument. | Gmail och bank behöver egna färska automatiska körningar med data. |
| 29 | Backup | 8 | 8 | VERIFIED | Kopia och 430 verifierade original i isolerad övning, med återupptagning och kontroll av ägare. | Ingen aktuell fullständig produktionsinventering. |
| 30 | Säkerhet | 8,5 | 8 | FAILED | Roller, ägargränser, filåtkomst och sessionsprov. Beroendegrinden för Sites stoppade leveransen. | Full audit har höga och kritiska fynd. Alternativ låsning bara provad separat. |
| 31 | Katastrofåterställning | 8,5 | 8,5 | VERIFIED | Återställd reskontra, 27 tabeller, 22 motprov och alla originalhashar. Uppmätt återställning med kontroll på 13,936 s. | Simulerad RPO. Driftens nyckelåtkomst och återställningstid är okända. |
| 32 | Kod/tester | 9 | 8,5 | FAILED | Kompletta sviter för Node och Sites, verkliga lokala webbläsarprov och fryst OCR-test. En obligatorisk beroendekontroll fallerar. | Röd releasegrind och ofullständig funktionstäckning. |
| 33 | Verklig produktionsverifiering | 8 | 8 | BLOCKED | Skrivskyddade statuskvitton och observerad molnkörning ger avgränsad driftevidens. | Ingen ny publicering, full livekedja, bankauktorisation eller provåterställning i drift. |
| | **Totalt** | **258,5** | **261,5** | **FAILED** | 313,5/330 krävs tillsammans med 9,5 i varje område. | Inget område har tillräckligt stöd för 9,5. |

## Prova lokalt

Använd en ny lokal kopia utan kunddata eller anslutna tjänster. Node 24.22.1, Linux eller WSL och installerade systembibliotek för Chromium användes i slutprovet. `npm start` i roten startar Node. Läs adressen som skrivs ut. Den lokala standardanvändaren har full åtkomst när lösenordsskydd saknas. Kör bara på loopback med syntetiskt innehåll. Stoppa från samma mapp med `npm run stop`.

1. Registrera en kundfaktura med ören och inledande nollor i numret. Ladda om, sök på numret, filtrera status och kontrollera historiken.
2. Välj ett syntetiskt fakturaunderlag i leverantörsflödet. Kontrollera förslag, datum, valuta, referens, moms och netto mot originalet innan godkännande. Byt fil och bekräfta att tidigare attest försvinner i Sites.
3. Prova sök, export, menyer och avbryt i både bred och smal vy. Prova tabb, Escape och återgång. Använd demoläget i Sites för fiktiva betalningar.
4. Kör det isolerade provet nedan för behörigheter, skyddade original, fullständigt testkonto, matchning, betalningskontroll och serveromstart. Testmiljöerna tas bort när provet avslutas. Verifieringsfilerna ligger kvar i angiven mapp.
5. För resterande integrationer används de syntetiska profilerna i [CI](../../.github/workflows/payment-control-ci.yml). Kör varje profil i en separat ren kopia. Livekraven finns i integrationstabellen ovan.

```bash
npm ci --ignore-scripts
npm --prefix sites run install:ci
npm --prefix qa/browser ci --ignore-scripts
npm --prefix qa/browser exec -- playwright install chromium
npm run build
npm run quality:e2e -- "$PWD/.codex-work/local-e2e"
```

Vid en befintlig Chromium-installation går det att ange `MGEORGE_QA_CHROMIUM` som absolut körsökväg. I resultatet finns `results.json` med körningar och fel, `geometry.json`, `responses.json`, skärmbilder och `controls.csv`. Råfilen innehåller NOT RUN för åtgärder som bara kördes i den kompletterande egenkontrollen. Den sammanställda privata matrisen innehåller även dessa observationer.

## Fortsätt här

1. Granska den separat provade versionen av `sites/package.json` och `sites/package-lock.json`. Bevara gränsen high och kontrollen av minimatch. Kör därefter om de låsta installationerna, typkontrollen, båda auditkontrollerna, Sites-sviten, bygget och båda Chromium-profilerna på samma källversion. Jämför med utfallet i PR-kontrollerna.
2. Utöka matrisen med fler dynamiska dialog- och felkombinationer per roll. Mät optisk läsning på en ny fryst serie, med manuell kontroll kvar för saknade och motstridiga fält.
3. Följ respektive godkänt schema med ett berättigat dokument och verifiera kö, original och slutkvitto. Slutför de separata godkännandena för bank, rapportkälla och eventuell AI. Prova återställning av en godkänd aktuell kopia i isolerad miljö innan beslut om drift.
4. Sammanslagning, produktionspublicering, utskick och betalning är NOT RUN. Grenen innehåller inga nya migreringar. För återgång före sammanslagning kan grenen lämnas utanför main. Vid senare behov återställs kod med en separat revert och oförändrad historik. Ändra aldrig lagrade fakturor för att rulla tillbaka en klientändring.
