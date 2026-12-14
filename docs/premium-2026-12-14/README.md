# MG Fakturakoll · gränssnitt och ny kontroll den 14 december 2026

**Beslut för produktion — FAILED.** Den fullständiga beroendekontrollen för Sites faller. OCR och externa kontroller når inte acceptanskraven. Detta är en lokal granskningsversion med ett [öppet PR-utkast](https://github.com/sharbel0022/Mgeorge/pull/72). Ingen sammanslagning eller produktionspublicering har gjorts.

[Förra leveransen](../verification-2026-12-14/README.md) på `bf70fe9` är bas för jämförelsen. `origin/main` kontrollerades på `2d39209`. Arbetsgrenen är `codex/mgeorge-final-complete-verification`. Gränssnitt och test av bankens felmeddelande finns på `c80b85a31c05afdedd9cfb8105fa9a05cdbd0e57`. Sista ändringen av tillgängliga namn och motsvarande regressionstest ligger i `7ea0a4bbde731f11bfbb9df41ef67187f360f9e1`.

## Öppna och bedöm

Starta Node i en privat testkopia med `npm ci --ignore-scripts --no-audit --no-fund` och `npm start`. Använd adressen i terminalen och `npm run stop` i samma mapp för att stoppa. Den lokala startguiden i leveransen gäller två redan startade, isolerade instanser. Sites körs från ett lokalt produktionsbygge med Wrangler, temporär D1 och R2. Öppna Inställningar och välj **Öppna demoläge** för den interaktiva visningen utan inloggning. Databasproven körs med separata syntetiska roller i den riktiga appen.

1. Öppna **Utseende**, växla mellan ljust, mörkt och system. Ladda om, växla tillbaka med tangentbordet och stäng med Escape. Inställningen sparas per webbläsare och adress. Vid otillgänglig lokal lagring gäller valet bara den aktuella sidan.
2. För pekaren över ett beloppskort, följ länken och gå tillbaka. Testa flödesdiagrammets månad, kvartal, år och enskilda perioder när registret har poster. Kontrollera att markerad period, summa och senaste poster motsvarar underlaget.
3. Prova **Rörelse och 3D** av och på. Enhetens inställning för minskad rörelse har företräde. Prova även smal vy och pekskärm. Åtgärderna kräver varken hovring eller synlig animation.
4. Använd en syntetisk faktura, byt bilaga, granska, registrera, importera bankunderlag, matcha och öppna historik. Prova sparad uppgift efter omstart. Inga kundoriginal, medgivanden eller åtkomstnycklar ingår i Git.

## Ändringar och verifierade fel

| Område | Tidigare problem | Åtgärd och kontroll |
|---|---|---|
| Helhet | Två olika gränssnitt, lokala färgval och begränsat stöd för mörka vyer | Delade tokenvärden, kontrastanpassade ytor, mörk sidomeny, gradienter, kort, formulär, tabeller, statusord, ikoner och fokus. Initiering före första målningen. Två teman i sex bredder och sparade val efter omladdning. |
| Översikt | Belopp, filter och underlag var svåra att följa mellan vyer | Interaktiva kort, tidsval, in- och utgående flöden, granskning, kommande och förfallna belopp, bank och Gmail samt senaste poster. Rensa inaktuella filter vid länkning. I Sites pekar månadens betalningar ut transaktionerna från den befintliga summeringen. |
| Ekonomisk betydelse | En summering kan felaktigt tolkas som bekräftad betalning | Diagrammet visar registrerade SEK-poster i heltalsören. Dubbletter, underposter och ogiltiga värden prövas separat. Saknade eller osäkra underlag ger inget påhittat saldo. Betalstatus och bokförda belopp ändras aldrig av diagram, hover eller förslag. Node använder befintliga register. Sites visar preliminärt läge vid otillräckliga bevis. |
| Rörelse | En tidigare effekt flyttade klickytan två pixlar | Dekorativt skikt med perspektiv, högst fem graders lutning per axel och återställning med pekaren. En uppdatering per bildruta, utan React-rendering vid varje rörelse. Samma rektangel före och efter, provad återställning och pektryck utan lutning. |
| Fokus | Ett sent stängningsevent kunde stjäla fokus från nästa vy | Återställ fokus bara när användaren inte redan gått vidare. Test av stängning följd av direkt navigering, Escape och tangentbord. |
| Tillgänglighet | Klippning i surfplatteläge och låg kontrast på formulär, detaljvyer och statusfel | Layouten ryms. Felpanelen på banksidan använde ljus bakgrund med ljus text i mörkt läge. Uppmätt kontrast var 1,61 mot 1. Felpanelen använder nu temafärger. Separat omprov med avvikande klienttid visar läsbart avslag och ny inläsning. Bankens kontroll av aktualitet är oförändrad. |
| Bildjämförelse | Två bilder i följd var identiska men klockan för senaste hämtning ändrades mellan körningar | 276 av 360 avvikelser i första jämförelsen. En fryst klocka påverkade verifieringen av bankstatus. Nu kontrolleras tidsformatet och endast sidfotens uppdateringstid standardiseras i bildkopian efter axe. Inga saldon, banktider eller sidytor maskeras. |

### Gemensam kod och filantal

Inventeringen omfattar Git-spårade filer. Kategorierna räknas i ordning. Dokumentation omfattar `docs/` och Markdown, test omfattar `qa/`, testkataloger och `.test.`, migreringar är `migrations/` och `sites/drizzle/`. Verktyg omfattar GitHub, skript, källunderlag och exempel. Leverantörsfiler är incheckade OCR-, PDF- och vendor-filer i Sites. Resten räknas som produkt och konfiguration.

| Kategori | Före | Efter |
|---|---:|---:|
| Produkt och konfiguration | 419 | 361 |
| Tester och provmiljö | 524 | 525 |
| Migreringar | 50 | 50 |
| Verktyg och exempel | 119 | 119 |
| Leverantörsfiler | 10 | 10 |
| Dokumentation, inklusive historik | 1 749 | 1 750 |
| Totalt | 2 871 | 2 815 |

- Frontend som delmängd av produkten gick från 116 till 58 filer. Avgränsningen är `public/`, `sites/app/` utom API, `sites/components/`, `sites/styles/` och det gemensamma skriptet. Nio CSS-filer efter ändringen. Komponentinventeringen visade 61 primitiver, varav bara `button` hade en konsument utanför gruppen. 60 oanvända filer togs bort i `ee40fde` med efterföljande typkontroll och bygge. Inga tester, migreringar eller historiska bevis raderades.
- [Delad presentation](../../sites/styles/premium.css) och [klientlogik](../../sites/public/mg-ui.js) används från både Node och Sites. Inställningar, diagram och rörelse delas. Befintliga React-, TypeScript-, Tailwind- och Lucide-delar i Sites finns kvar. Inga ändringar i Sites-paketfilerna. CSS och webbläsarens API hanterar rörelsen och diagrammet utan nya bibliotek.
- Målet runt 400 uppnås med två miljöer. 250 kräver en större migrering. Node och React har fortfarande separata formulär, tabeller, API-klienter och delar av navigeringen. Nästa steg är att jämföra egenskaper och svar för ett register i taget innan dess vy kan delas. SQLite och D1/R2 är kvar.
- Den gemensamma designen omfattar de 26 navigerbara huvudvyerna. Bankgiro, matchning, dokumentbehandling, AI, behörigheter och företag är delvis funktioner i dessa vyer. Fristående integritetspolicy och användarvillkor följer operativsystemet. De har ingen skriptstyrd inställning. Tidigare dokumentationsbilder är historiska.

## Kontrollmatris

Kontrolltyper, dynamiska mallar, sidor, rollvillkor och API-rutter inventerades i källan. Efter ändringen hittades exempelvis 286 deklarationer av `button`, 117 `input`, 60 `a`, 39 `summary`, 33 `select`, 21 `textarea`, 19 formulär och tre inbyggda dialoger. Det är statiska textträffar. En mall kan förekomma många gånger eller döljas för en roll. En rad i webbläsarens matris identifieras med app, vy, roll och kontrolltext. Identiska etiketter kan sammanfalla.

| Verifiering per läge | Antal | VERIFIED | BLOCKED |
|---|---:|---:|---:|
| Node, identifierade element | 256 | 252 | 4 |
| Sites, identifierade element | 1 352 | 1 344 | 8 |
| Kompletterande kundfakturafall | 5 | 5 | 0 |
| Delsumma för kontrollrader | 1 613 | 1 601 | 12 |
| Sidvisningar | 71 | 71 | 0 |
| Övriga arbetsflöden och rollprov | 44 | 44 | 0 |
| Hela matrisen | 1 728 | 1 716 | 12 |

Båda lägena har samma kontrollidentiteter. De ska inte summeras. Utan rolldimensionen finns 596 kombinationer av app, vy och elementtext. Det finns 4 830 observerade elementförekomster per läge över alla layoutprov. Även avsiktligt spärrade kontroller kan få VERIFIED för att de verkligen är spärrade.

- Råmatrisen per körning innehåller 1 723 rader. Tio NOT RUN kompletterades med faktiskt klick på logotypen, företagsknappen före namnbyte och åtta klick på två publika Swedbank-länkar över fyra roller. Måladressen fångades lokalt. Separata anonyma sidladdningar gav HTTP 200 utan företagets testidentitet. De fem extra kundfakturafallen gäller fyra skrivande roller med dubbelklick, ett POST-anrop, en faktura och kontroll av 123 456 öre efter omstart samt en läsare utan skrivrätt.
- Tolv BLOCKED gäller fem Gmail-anslutningar, fem Gmail-medgivanden för utskick, en bankförnyelse och en bankuppdatering. Inga verkliga godkännanden gavs. Inget kundmejl och ingen betalning skickades.
- De privata CSV-filerna innehåller runtime, sida, komponent, kontroll, användarroll, förväntad funktion, förväntad animation, observerat resultat, API och databas, teststatus och testbevis. Svaret **Ingen separat API-observation** betyder att separat nätverksbevis saknas för den raden. Databasens innehåll kontrolleras i utvalda beständighetsprov.
- **NOT RUN** för uttömmande bevis av alla tolv krav per enskild kontroll, samtliga dynamiska dialog- och felkombinationer, alla tillstånd för alla roller samt komplett manuell hjälpmedelsrunda. Förväntad animation i CSV är en klassning. Händelsemätningarna hör till den separata sviten. Heltäckande verifiering av alla framtida datavarianter och tillstånd går inte att sluta sig till från antal rader.

## Prov och mätningar

Körmiljö var isolerade Git-kopior i Ubuntu 24.04 via WSL, UTC och låsta paket. Appens databasprov använder Node-serverns faktiska HTTP-vägar i den lokala appen och Workers i Sites. Underlag, identiteter och medgivanden är syntetiska. Kontroll av ett förväntat avslag räknas som godkänt. Omkörningar och profiler överlappar och ska inte summeras.

| Slutligt prov inom angiven omfattning | Godkända | Fel | Överhoppade | Blockerade | Bedömning |
|---|---:|---:|---:|---:|---|
| `npm run check` | 350 filer | 0 | 0 | 0 | VERIFIED |
| `npm test` | 3 366 | 0 | 0 | 0 | VERIFIED |
| `quality:node` 22.23.4 | 3 366 | 0 | 0 | 0 | VERIFIED |
| `quality:node` 24.22.1 | 3 366 | 0 | 0 | 0 | VERIFIED |
| `quality:sites`, tester | 5 960 | 0 | 0 | 0 | VERIFIED |
| Sites, typkontroll och produktionsbygge | 2 | 0 | 0 | 0 | VERIFIED |
| Sites, produktionsurval och full audit | 1 | 1 | 0 | 0 | FAILED |
| `quality:bridge` | 47 | 0 | 0 | 0 | VERIFIED |
| `quality:performance` | 3 storlekar | 0 | 0 | 0 | VERIFIED |
| `quality:browser`, befintlig syntetisk profil | 78 | 0 | 0 | 0 | VERIFIED |
| `npm run build` från roten | 1 | 0 | 0 | 0 | VERIFIED |
| `quality:e2e`, ljust med rörelse | 1 799 | 0 | 0 | 0 | VERIFIED |
| `quality:e2e`, mörkt med minskad rörelse | 1 799 | 0 | 0 | 0 | VERIFIED |
| Animation och interaktion | 156 | 0 | 0 | 0 | VERIFIED |
| Oberoende bildjämförelse | 360 | 0 | 0 | 0 | VERIFIED |
| axe, grundvyer och avvisad bankstatus | 61 | 0 | 0 | 0 | VERIFIED för automatiska regler |
| axe, ifyllda vyer, formulär och dialoger | 38 | 0 | 0 | 0 | VERIFIED för automatiska regler |
| Kompletterande länkar och kundfakturor per läge | 23 | 0 | 0 | 0 | VERIFIED |
| Integrationsåtgärder per läge | 0 | 0 | 0 | 12 | BLOCKED |

**Beroenden.** Rotens installation, syntax och båda auditprov gick igenom. Sites klarade installation, typkontroll, tester, produktionsurval och bygge. Full profil är FAILED med 1 kritiskt, 4 höga och 9 måttliga fynd. Produktionsurvalet har 1 måttligt fynd. `sites/package.json` och `sites/package-lock.json` är oförändrade mot main. Provuppgraderingen i förra rapporten ingår inte. Detta är en kvarvarande intern spärr för leverans.

**Versioner och omprov.** Node 22, brygga och företagslast kördes på `6c366e1`. På `c80b85a` verifierades Node 24, Sites, animationsproven och bankens felpanel. De laddade källornas radtäckning var 92,03 % i Node 22, 92,05 % i Node 24, 86,96 % i Sites och 97,86 % i bryggan. Måtten inkluderar bara inlästa filer. Den efterföljande teständringen `fb44626` klarade syntax, 25 riktade tester och `npm test`. På `7ea0a4b` ändrades två tillgängliga namn och kontrollen av dessa. Bygge, syntax, typkontroll, webbläsarprofil, skärmbilder, namn och användarflöden har därför egna omprov på den versionen. För GitHub Actions gäller PR-körningarna på respektive revision.

- Under parallell belastning avvisades nyligen skapade syntetiska klientcertifikat i fyra fristående testfall och tolv i den första Node 24-profilen. Tidigare klockavvikelse i WSL är dokumenterad men orsaken under just dessa körningar är inte säkerställd. De 51 riktade proven samt hela Node 24-profilen gick igenom vid omprov. Ingen produktionskontroll av certifikat ändrades.
- Ett lokalt Gmail-test fick ECONNRESET efter företagskonfiguration. Testklienten använder nu en ny HTTP-anslutning per anrop. Tre körningar om vardera 22 tester gick igenom. Ett separat startprov hann inte bli klart under hög samtidig belastning. Omprov av start och företagskontroller i ren kopia samt hela `npm test` passerade med samma gränser.
- Under samtidiga körningar inträffade tidsgränser på 8,5 och 9,5 sekunder för länkar, företagsladdning och skärmbild. En körning avbröts efter 523 kontroller och en annan rapporterade tre fel. En tidigare gemensam körning gav också slutkod 1 trots två resultatfiler med noll fel. Omproven fick egna loggar och slutkoder. Slutproven returnerade var för sig kod 0, med 1 799 godkända kontroller och 246 geometrier i båda lägena. Inga tidsgränser höjdes för att få godkänt. Det finns ingen garanti för svarstid under tung samtidig last.

### Vilka rörelser mättes

[Animationssviten](../../qa/browser/appearance.mjs) kör mot lokala instanser i Chromium 151.0.7922.34, Firefox 153.0 och WebKit 26.5. Två appar, tre motorer och två inmatningssätt ger tolv fall. De 156 observationerna består av 15 typer av kontroller. Fyra namngivna effekter, `mg-enter`, `mg-value`, `mg-open` och `mg-grow`, kontrolleras för både start och slut i tolv fall. Det är 48 start/slut-par. Dessutom finns tolv avslutade temabyten och sex tester av lutning, träffyta och återgång med mus.

- Centrala tider är 120 ms för tryck, 170 ms för hover, 200 ms för expanderbara ytor, 220 ms för dialog, 250 ms för vy och tema, 240 ms för lutning och 430 ms för diagram. Rörelsekurvan för kort är en CSS-kurva med lätt överslag. Alla underliggande CSS-övergångar har inte egna händelseprov.
- Prov omfattar avbrott, systembyte, omladdning, pektryck, dubbelklick, fokus och minskad rörelse. Inga oändliga animationer observerades i vila. Detta mäter inte enhetens energiförbrukning. Standardkontroller och vissa arbetsflöden är statiska. Någon generell animering av varje tabellrad eller enskild laddningsindikator har inte införts.

### Bild, användning och tillgänglighet

- Huvudvyer i Node är översikt, kunder, leverantörer, bank, anslutningar, import, granskning, meddelanden, inställningar, historik och hjälp. Sites har översikt, kund- och leverantörsfakturor, bank, anslutningar, importer, granskning, dokument, meddelanden, inställningar, historik, kontakter och tre separata sidor för bank, Gmail och kundmeddelanden.
- 11 + 15 vyer samt två offentliga dokument per app, 320, 390, 768, 1 024, 1 440 och 1 920 px i två färgteman. 360 helsidesbilder i Chromium. Två identiska bildrutor krävdes per position. En ny körning på `7ea0a4b` matchade samtliga 360 referensbilder från `c80b85a` byte för byte. Inget horisontellt sidspill i mätningen. En separat serie med testföretag och flera roller omfattar 246 geometrier per läge, varav alla huvudvyer i sex bredder för administratör respektive ägare. Föregående serie med samma huvudvyer finns i den privata leveransen.
- axe-core 4.11.4 med WCAG-taggar genom 2.2 AA rapporterade noll överträdelser i slutproven. Grundserien med bankfelet gav även 48 ofullständiga bedömningar av färgkontrast och sju för ARIA-attribut. De kräver separat manuell bedömning. Vid visuell granskning och med Playwright provades bland annat tabbordning, fokus, namn, menyer, formuläretiketter, kontrast, tillgängliga spärrorsaker, pekskärm och smala layouter. Det är inte en fullständig manuell WCAG-bedömning. Mänskliga skärmläsarprov, fysiska enheter och varje tillstånd på varje bredd är NOT RUN.
- [Arbetsflödesproven](../../qa/browser/local-e2e.mjs) kontrollerar bland annat original vid omstart, PDF, OCR med ledande nollor, registrering, bankpost, aktiv matchning, fel, rollgränser, sökning och omladdning. Firefox och WebKit ingår i rörelse- och navigeringsproven. Hela rollmatrisen kördes i Chromium.

### Prestanda

Tre nystartade lokala Chromium-sidor per app och version, 1 440 × 900. Labbet använder en administratör i Node och en syntetisk ägare i Sites. Mediantiderna bygger på små urval. Sista mätningen gjordes under annan webbläsarprovning.

| Mått | Node före | Node efter | Sites före | Sites efter |
|---|---:|---:|---:|---:|
| Fristående JS/CSS-filer i inventeringen | 8 | 10 | 24 | 25 |
| Okomprimerade byte | 240 055 | 290 170 | 2 171 478 | 2 137 385 |
| Summerade gzip-byte | 71 652 | 85 623 | 644 948 | 645 832 |
| Initialt laddade JS/CSS-byte, avkodade | 269 149 | 319 264 | 1 585 578 | 1 551 370 |
| LCP, median i ms | 88 | 156 | 156 | 220 |
| CLS, median | 0 | 0 | 0,10064 | 0,05689 |
| Största observerade händelselängd, ms | 16 | 40 | 16 | 24 |
| Längsta navigeringsprov, ms | 83 | 83 | 67 | 84 |
| Lighthouse prestanda, desktop | 100 | 100 | 95 | 99 |
| Lighthouse tillgänglighet, desktop | 95 | 100 | 94 | 100 |
| Lighthouse LCP, ms | 775 | 782 | 883 | 880 |
| Lighthouse CLS | 0 | 0 | 0,1315 | 0,0521 |

- Filinventeringen omfattar JS och CSS i `public` och de delade filerna för Node, respektive `sites/dist/client` för Sites. OCR-katalogen är exkluderad. Gzip beräknades fil för fil. Verklig startladdning med dynamiska resurser har mätts separat. Node ökade med 13 971 gzip-byte. Sites ökade med 884 gzip-byte samtidigt som första avkodade laddningen minskade med 34 208 byte.
- Lighthouse 13.8.0 kördes en gång per adress före och efter, på den lokala startsidan respektive Sites utan inloggning. Total blockeringstid var noll i dessa prov. Ett separat diagnostikprov för `label-content-name-mismatch` markerade den tvåradiga företagsknappen respektive företagslänken även efter rättningen av namnen. I Chromium matchade båda tillgänglighetsnamnen den synliga texten efter normalisering av radbrytningar. Båda gick att nå med exakt roll och namn och fick fokus. En separat kontroll av talstyrning återstår. En sond som väntade på nätverksvila på Sites startsida fick timeout. Kontroll via inställningssidan, med en synlig demoknapp som tecken på att appen laddat, passerade.
- För aktiva 3D-kort gav 100 pekarsteg per miljö cirka 60,0 bildrutor/s. Intervallens p95 var 16,7 ms i Node och 16,8 ms i Sites. Inget intervall översteg 33 ms. Mätningen avser `requestAnimationFrame` under en kort körning på en och samma dator. Inga slutsatser om alla enheter.
- LCP blev längre i det egna labbet. Lokalt ligger LCP under 2,5 s och CLS under 0,1. Navigeringsprovet går från Playwright-klick till aktiv navigering och två bildrutor. Webbläsarens Event Timing och navigeringsprovet är **inte INP**. Fältdata för LCP, INP och CLS är NOT RUN.

Bankprovet på SQLite med testtransport använde 1, 10 och 100 företag. 10, 100 och 1 000 poster importerades i första omgången. Omimport och konkurrerande behandling gav noll nya poster. Total tid med samtidig annan testlast var 82,62 sekunder, jämfört med 75,71 i förra leveransens motsvarande samtidiga mätning. Körningarna är för varierande för ett påstående om generell hastighetsvinst.

## Bedömning av produktmålen

Skalan är en bedömning, inte ett automatiskt testresultat. Åtta motsvarar ett fungerande lokalt flöde med reproducerbara kontroller och kända luckor. Nio kräver flera oberoende provsätt i båda apparna och hög lokal täckning i kärnflödena. 9,5 kräver dessutom godkända obligatoriska kontroller för området och realistisk användnings- eller driftevidens. För 9,8 ska även relevanta kombinationer, manuella användarprov och representativa enheter vara belagda.

| Område | Mål | Bedömt | Underlag och avstånd till målet |
|---|---:|---:|---|
| Design | 9,8 | 9,0 | Gemensamma stilar och stabila bildpar. Oberoende användarbedömning saknas. |
| UI/UX | 9,8 | 9,0 | Roller, tangentbord, responsivitet, kontrast och två teman. Full manuell tillgänglighetskontroll återstår. |
| Animation och 3D | 9,8 | 9,0 | Mätta händelser och träffytor i tre motorer. Ingen fysisk enhetsserie eller händelselogg för varje kombination. |
| Funktionalitet | 9,5 | 8,5 | Verkliga lokala kedjor och avslag. OCR, externa åtgärder och full kontrolltäckning återstår. |
| Prestanda | 9,5 | 8,0 | Lokala laddnings- och rörelsemätningar. Mer klientkod i Node, samtidighetskänsliga testkörningar och inga fältdata. |
| Kodkvalitet | 9,5 | 8,5 | Färre oanvända komponenter, delade regler och breda tester. Två delvis duplicerade klienter och underkänd audit. |
| Produktionsberedskap | 9,5 | 8,0 | Lokala återställnings-, roll- och ekonomiprov. Full audit, aktuell bankåtkomst, scheman och driftåterställning kvarstår. |

## Ny bedömning av de 33 områdena

**264,5/330 eller 8,02/10**, tidigare 261,5/330. 27 når minst 8, inget når 9,5. Det återstår 49 poäng till 313,5 och varje område måste också nå 9,5. VERIFIED gäller enbart det avgränsade provet. För oförändrad OCR-, integrations- och återställningskod avser historiska primärbevis [förra leveransens underlag](../verification-2026-12-14/README.md). De har inte räknats som ny driftverifiering.

| Nr | Område | Före | Nu | Status | Bevis | Begränsning |
|---:|---|---:|---:|---|---|---|
| 1 | Design | 8 | 9 | VERIFIED | Delade färger, läsbara statusetiketter, temabyte och bildpar i båda miljöerna. | Kvarvarande manuella AA-kontroller och användarstudie. |
| 2 | Startsida | 8 | 9 | VERIFIED | Kort, källmärkta transaktioner, månad, kvartal, år och spärrade summeringar. Öppning av rätt register och period. | Kundreskontra och källa till driftens bankposter behöver stämmas av. |
| 3 | Navigation | 8,5 | 9 | VERIFIED | Länk, återgång, avbrott, dialogfokus och snabb navigering med och utan rörelse. | Ingen fullständig manuell skärmläsarrunda. |
| 4 | Mobil | 8,5 | 9 | VERIFIED | Sex bredder, två teman, kompakt meny och touch med tre webbmotorer. | Emulering. Fysiska enheter och BankID återstår. |
| 5 | Sök/filter | 8,5 | 8,5 | VERIFIED | Beloppsfilter, senaste period och nollträff i register, 0606, kö och status. Tidigare prov med 2 000 fakturor. | Ingen distribuerad svarstidsgräns. |
| 6 | Minimal manuell hantering | 6,5 | 6,5 | FAILED | Alla tio läsbara kontrollbilder krävde granskning. Osäkra data stoppades. | För liten automatiskt behandlad andel. |
| 7 | Kundfakturor | 8 | 8 | VERIFIED | Dubbelklick gav ett anrop och en faktura på 123 456 öre. Fyra skrivande rollfall och en läsare efter omstart, över årsskiftet. | Kundbetalning i ekonomitester. Det fulla dokumentprovet i Chromium gäller leverantörsfaktura. |
| 8 | Leverantörsfakturor | 8,5 | 8,5 | VERIFIED | PDF till registrering, bankpost, manuell matchning och omstart. Sites bevarar nu kontrollerat netto och moms. | Fler leverantörslayouter och verklig bankhändelse återstår. |
| 9 | PDF | 8,5 | 8,5 | VERIFIED | Tre text-PDF och två bild-PDF gav exakta fält. Originalet kunde hämtas byteidentiskt efter omstart i båda apparna. | Liten syntetisk uppsättning. Bild-PDF delar OCR-begränsningar. |
| 10 | Bild-OCR | 6,5 | 6,5 | FAILED | Fyra rotationsvinklar klarade kärnfälten. Fryst prov gav 74 % recall och 100 % precision för tio obligatoriska fält. | Ny oberoende population behövs vid ny optisk förbättring. |
| 11 | Gmail | 7,5 | 7,5 | BLOCKED | Återförsök, bilagor och schemaläggning med testtransport. Behörighetsprov i båda Gmail-vyerna. | Inget färskt kvitto på schemalagd hämtning av berättigad bilaga. |
| 12 | Automatisk registrering | 8 | 8 | VERIFIED | Försiktiga registreringsregler, beständig kö och återstart i document-queue-recovery och gmail-retry-automation. | Verklig genomströmning för säkra normalfall återstår. |
| 13 | Dubbletter | 8 | 8 | VERIFIED | Omimport, samtidiga anspråk, spärr mot dubbel lagring och en aktiv matchning efter omstart. | Lokal last och syntetisk motpart. |
| 14 | Dokumentgranskning | 9 | 9 | VERIFIED | Byte av PDF till ett tomt underlag nollställer fält och attest. Ny fil kräver ny granskning. Negativa beloppsprov. | Ingen avbrottsövning i skarp R2. |
| 15 | Swedbank | 6,5 | 6,5 | BLOCKED | Giltigt och utgånget testmedgivande, omval, kontogräns och avbrott. Rättad datumhantering i testbanken. | Banken behöver förnyad auktorisation. |
| 16 | Automatisk bankhämtning | 6,5 | 6,5 | BLOCKED | Syntetisk synk med 1, 10 och 100 företag, omförsök och konkurrerande jobb. | Ny faktisk hämtning och efterföljande automatisk körning saknas. |
| 17 | Bankgiro-import | 8 | 8 | BLOCKED | CSV med förhandsgranskning och sparat original. Formatprov för specifikationer och 47 tester av bryggan. | Källa, avtal, rapportprofil och verkligt original krävs. |
| 18 | Verklig betalare | 8 | 8 | VERIFIED | payer-evidence och reconciliation-manual-provenance håller isär rapporterad betalare och manuellt beslut. | Aktuell bankidentitet kräver eget källbevis. |
| 19 | Verklig OCR/referens | 8 | 8 | VERIFIED | 000018 bevarat i webbläsarkedjan och 0599 hålls isär från 599 i källproven. | En referens räcker inte för att styrka en inbetalning. |
| 20 | Automatisk matchning | 8 | 8 | VERIFIED | Förslag ändrar inget saldo. Saknat original och medgivandehinder visas före allokering och prövas igen på servern. | Ingen uppmätt falskmatchningsfrekvens i drift. |
| 21 | Delbetalning | 8 | 8 | VERIFIED | Delbetalningar och restsaldo i manual-multiple-allocation och ekonomiproven. | Inte alla kombinationer med äldre krediter. |
| 22 | Överbetalning | 8 | 8 | VERIFIED | Överskott, återföring och gränser prövas i fördelnings- och returfallen. | Ingen faktisk återbetalning. |
| 23 | Flera fakturor per betalning | 8 | 8 | VERIFIED | Flera delbelopp per bankpost, oförändrade totalsummor och motprov i båda API-sviterna för manuell flermatchning. | Ingen verklig samlingsinsättning. |
| 24 | Historik | 8,5 | 8,5 | VERIFIED | Ny matchning syns i händelsehistoriken efter tjänsteomstart. Registerexport och versionsstyrd omladdning provade. | Ingen revision av all äldre historik. |
| 25 | Betalstatus | 8,5 | 8,5 | VERIFIED | Rätt betalt och kvar i Node. Manuell Sites-koppling hamnar i granskning och visas inte som bankverifierad. | Behöver jämföras med aktuella kontoutdrag i drift. |
| 26 | Kontrollera alla betalningar | 8 | 8 | VERIFIED | Sparat körnings-ID i båda apparna, omkörning samt oförändrade fakturabelopp. Delvis klart godtas enbart som avslutad lokalkontroll. | Saknade externa källor kan lämna steg ofullständiga. |
| 27 | Mejlförslag | 8 | 8 | VERIFIED | Meddelandekö, versioner, godkännande, återförsök och isolerad sändning i gmail-send och motsvarande Sites-tester. | Ingen leverans till kund har provats. |
| 28 | Schemaläggning | 6,5 | 6,5 | BLOCKED | En separat schemakörning för moln-OCR observerades med noll behandlade dokument. | Gmail och bank behöver egna färska automatiska körningar med data. |
| 29 | Backup | 8 | 8 | VERIFIED | Kopia och 430 verifierade original i isolerad övning, med återupptagning och kontroll av ägare. | Ingen aktuell fullständig produktionsinventering. |
| 30 | Säkerhet | 8 | 8 | FAILED | Roller, ägargränser, filåtkomst och sessionsprov. Beroendegrinden för Sites stoppade leveransen. | Full audit har höga och kritiska fynd. Alternativ låsning bara provad separat. |
| 31 | Katastrofåterställning | 8,5 | 8,5 | VERIFIED | Återställd reskontra, 27 tabeller, 22 motprov och alla originalhashar. Uppmätt återställning med kontroll på 13,936 s. | Simulerad RPO. Driftens nyckelåtkomst och återställningstid är okända. |
| 32 | Kod/tester | 8,5 | 8,5 | FAILED | Kompletta sviter för Node och Sites, verkliga lokala webbläsarprov och fryst OCR-test. En obligatorisk beroendekontroll fallerar. | Röd releasegrind och ofullständig funktionstäckning. |
| 33 | Verklig produktionsverifiering | 8 | 8 | BLOCKED | Skrivskyddade statuskvitton och observerad molnkörning ger avgränsad driftevidens. | Ingen ny publicering, full livekedja, bankauktorisation eller provåterställning i drift. |

## Upprepa kontrollerna

Utgå från rena kopior i Linux eller WSL med Node 24, npm och lokala testdatabaser. Byt till Node 22 för den andra Node-profilen. Arbetskataloger för bevis ska vara separata från Git och ha lediga namn. Kör profiler som installerar om paket var för sig. Webbläsarproven använder den låsta Playwright-versionen i `qa/browser` och axe-core från Sites. Webbmotorn måste ha sina Linux-bibliotek tillgängliga.

```bash
OUT="$(mktemp -d)"
npm ci --ignore-scripts --no-audit --no-fund
npm run check
npm test
npm run quality:node -- "$OUT/node"
npm run quality:bridge -- "$OUT/bridge"
npm run quality:performance -- "$OUT/performance"
npm run quality:sites -- "$OUT/sites"
```

Sista kommandot ska fortfarande rapportera den underkända auditgrinden med nuvarande låsning. Kör sedan följande i en egen testkopia med variabeln `OUT` satt till en privat katalog. Peka vid behov `MGEORGE_QA_CHROMIUM` och `MGEORGE_QA_WEBKIT` på lokala körbara binärer.

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix sites run install:ci
npm --prefix qa/browser ci --ignore-scripts --no-audit --no-fund
(cd qa/browser && npx --no-install playwright install chromium firefox webkit)
npm run build
npm run quality:browser -- "$OUT/browser" --skip-install
MG_E2E_AXE=1 npm run quality:e2e -- "$OUT/normal"
MG_E2E_REDUCED=1 npm run quality:e2e -- "$OUT/reduced"
node --experimental-strip-types qa/browser/appearance.mjs "$OUT/first"
MG_TEST_ENGINES=chromium MG_VISUAL_ONLY=1 MG_VISUAL_BASELINE="$OUT/first" \
  node --experimental-strip-types qa/browser/appearance.mjs "$OUT/compare"
```

Råmatrisen genereras av `quality:e2e`. De kompletterande länkkontrollerna och sammanställningen finns med de privata bevisen. För bildjämförelse måste webbmotor, typsnitt, tidszon, användarspråk och testförutsättningar vara desamma. Granska nya bilder innan de används som referens. Datumberoende innehåll utanför sidfotens uppdateringstid kan ändras över tid. Felspår ska hållas utanför Git.

För verktygens användning se [Playwright och webbmotorer](https://playwright.dev/docs/browsers), [tillgänglighet med axe](https://playwright.dev/docs/accessibility-testing) och [Lighthouse](https://github.com/GoogleChrome/lighthouse). Mätvärdena ovan kommer från lokala körningar.

## Fortsätt här

1. Kontrollera PR-körningarna mot den publicerade committen. Behåll utkastet och befintliga paketversioner tills ett nytt beroendebeslut tagits. Kör i så fall hela Sites-profilen, båda apparnas webbläsarprov, bildjämförelser och den fullständiga auditkontrollen på den faktiska uppgraderingen.
2. Slutför per-kontrollbevis för återstående dialoger, laddnings- och felfall samt skärmläsare, fysiska enheter och verkliga fältmätningar. Utöka den oberoende OCR-kontrollen. Nuvarande frysta prov gav 74 % recall och 100 % precision. Alla tio läsbara kontrollbilder krävde granskning.
3. **BLOCKED** för faktisk AI-körning tills modell, aktivering, budget och beslut om dataöverföring finns. Lokal konfiguration, testtransport och spärrfunktioner ger inget skarpt leverantörskvitto. Inget anrop gjordes med användarens nyckel.
4. **BLOCKED** för förnyat bankmedgivande, rätt konto, Bankgirokälla med avtal och rapporttyp samt färska Gmail- och bankscheman med riktiga kvitton. En anslutning eller separat OCR-körning med noll dokument visar inte att Gmail och bank fungerar schemalagt. Verifiera även en ny färdig säkerhetskopia och en godkänd återställningsövning.
5. Ingen ändring av befintligt Sites-projekt, driftens D1/R2, nycklar eller scheman ingår. Om gränssnittet behöver jämföras med föregående version, använd en separat ren kopia av `bf70fe9` med egna testdata. En sådan återgång kräver ingen nedgradering av databasschemat för denna ändring.
