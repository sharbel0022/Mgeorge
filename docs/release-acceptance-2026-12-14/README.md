# MG Fakturakoll — releasekandidat och oberoende acceptans

## Beslut och bevisgräns

**Produktionsacceptans: FAILED / BLOCKED. Målet 9,5/10 är inte uppnått.** Backup, administrativ ombearbetning och registreringsskydd har rättats. Den nya frysta OCR-mängden når inte 95 % recall eller 95 % kompletta normala fakturor. Verklig bankanslutning, komplett produktionsbackup, regelbunden efterbehandling och AI-jämförelsen återstår. Ett grönt kodtest är inte samma sak som godkänd produktionsdrift.

Arbetet fortsätter på `codex/mgeorge-final-complete-verification`, [PR #72](https://github.com/sharbel0022/Mgeorge/pull/72). Jämförelsebas är `1dbac48b74e7b53cb8f5096e4a8817d5fd3dabc0` och dokumenterade 275/330. Ingen merge, deployment, ändring av verkliga scheman, massombearbetning, betalning eller kundutskick ingår. Användarens §13 kräver separat godkännande av merge och publicering.

Denna fil följer källkoden och beskriver implementation, första observation och acceptanskrav. **Slutliga körningar knyts till exakt fryst commit i PR-beskrivningen och Actions-artefakterna.** De innehåller `source`, `sourceAfter`, källhash, runtime, resultat och fel. Tidiga utvecklingskörningar nedan ersätter inte dessa slutkvitton. Inga testresultat för en framtida commit förhandsdeklareras som godkända.

## 1. Genomförda rättningar

### Backup

`sites/lib/backup-engine.ts` bevarar samma snapshot och körnings-ID över flera svenska dygn. Checkpoints är beständiga; nya original efter snapshotgränsen ingår i nästa backup. Kopiering och verifiering har separata markörer. En 180-sekunders lease och villkorade skrivningar hindrar gamla eller samtidiga arbetare från att skriva över nyare progress. Varje original har egen felstatus och försökstak. Ett reparerat fel kan återförsökas uttryckligen av administratören utan att tidigare verifierad backup tas bort.

Standard är högst 50 filer, 20 MB och 20 sekunder per steg. Misslyckade filer blockerar inte alla senare filer; en ofullständig backup får aldrig status verifierad. Administratören ser faktiskt kopierade/verifierade antal, fel och nästa åtgärd i båda applikationerna. API och MCP kräver `manage_integrations`.

Isolerade tester använder 683, 1 000 och 2 000 original, 25 filer per steg för att tvinga många checkpoints, flera dygnsbyten, processavbrott och utgångna leases. Samtliga original dekrypteras och hashjämförs; återställd SQLite kontrolleras för integritet och ekonomiskt innehåll. Separata fall täcker samtidighet, tids-/bytegräns, filfel, manuell återställning av försökstak och historiska tabellinventeringar. En pågående ombearbetning återställs **pausad**, utan gamla leases, med historiken bevarad. Den startar inte automatiskt efter katastrofåterställning.

### Administrativ ombearbetning

En gemensam kärna används bakom tunna Node- och Sites-adaptrar. Två beständiga tabeller lagrar körning och dokumentkvitton. Företagsgränser skyddas i API, lagringsnycklar och Sites-databastriggers. Kö, originalhash och tidigare förslag fryses innan behandling. Original och redan registrerade fakturor ändras inte.

Panelen finns under Import och Inställningar. Administratören kan starta förhandsanalys, läsa före/efter-värden och orsaker, välja över flera sidor, godkänna exakt urval, pausa, fortsätta, avbryta och läsa tidigare körningar. Resultaten visar sju ömsesidigt uteslutande handlingsgrupper samt fel och överhoppade dokument. Nio dokumenttyper skiljs åt: kundfaktura, leverantörsfaktura, kreditfaktura, orderbekräftelse, betalningsbekräftelse, påminnelse, följesedel, offert och okänt.

En godkänd batch använder det lagrade förslaget och kontrollerar att dokumentet fortfarande har samma innehåll och tillstånd. Den skapar inte ekonomiska poster direkt. Vanlig validering och registreringslogik gäller även efter ombearbetning. OCR-förbättringar kan köas till den vanliga arbetaren. Kostnadsreservation, försökstak, lease och kvitto/checkpoint hindrar dubbelarbete efter avbrott.

Browserprovet laddar upp 55 riktiga syntetiska PDF-filer i vardera applikationen, testar alla nio klasser, sidbyte, val, paus, serveromstart, återupptagning, tillämpning, avbrott och historik. Databasen visar exakt ett godkänt dokumentförslag och inga nybildade ekonomiska poster. Samtliga 55 originalhashar kontrolleras. Admin tillåts, redovisare och läsare får 403 för skyddade GET/POST. Ett tidigare Node-fel där paus-API skickade en ouppklarad Promise har rättats och täcks av svarskontroll och okänt körnings-ID.

### OCR och registreringsskydd

Orienteringsförsök i OCR avslutas först när den gemensamma fullständighetskontrollen är uppfylld. Kreditfakturor markeras för granskning i båda parsrarna. Automatisk registrering kräver vanlig faktura, grönt resultat utan konflikter, tillräcklig tillförlitlighet för obligatoriska fält, oförändrade lagrade värden och aktuell exakt verifierad motpart. Organisationsnummer, juridiskt namn, avsändare, bankgiro, valuta och referens kontrolleras. Legitima spärrar vid låg OCR-tillförlitlighet har behållits.

Det äldre resultatet `falseGreenTotal: 1` var kreditfakturan `eval-017`. Den äldre rårapporten mätte inte nedströms registrering; påståendet om noll felaktiga automatiska registreringar var därför inte styrkt. Nya tester anropar verklig registrering i Node och Sites, inklusive ett historiskt grönt kreditresultat. Detta kan inte registreras som vanlig faktura. Den nya OCR-mätningen kör dessutom faktisk Node-registrering för alla 112 dokument.

### Säkerhet och enkelhet

De sju måttliga utvecklingsfynden löses med kompatibel låst uppgradering till `typescript-eslint` 8.76.0 och `minimatch` 11.0.13. Kontrollverktyget verifierar version, källa, integritet och runtimefiler. Historiska kontroller finns kvar. Inga auditundantag, företagskontroller, ekonomiska valideringar eller tester har sänkts.

Produkt-/konfigurationsfiler: **364 → 368** enligt samma deklarerade inventeringsregel i [file-census.json](file-census.json). Fyra nya produktfiler är gemensam panel, Sites-komponent, adminroute och delad ombearbetningskärna. Migrationer, testdata, verktyg och rapporter räknas separat. Den delade kärnan ersätter parallell ombearbetningskod.

## 2. Oberoende OCR — första frysta observationen

[Manifest](ocr-holdout-manifest.json) och [komprimerade original i base64](ocr-holdout.json.gz.b64) innehåller 100 nya normalfall och 12 säkerhetsfall med nya företag, värden, layouter och störningar. Det avkodade arkivets SHA-256 är `89a1ba469f24a41b2965be5090a6f9d198bf8454d6d779ee77fcfe79a324e196`. Base64 möjliggör överföring via den befintliga GitHub-anslutningens text-API utan ändring av en enda originalbyte. Sanningsdata och bytes frystes före mätning. **Mängden används inte för att optimera implementationen.**

[Första råmätningen](ocr-first-observation.json) är ett utvecklingsprov: källfiler ändrades under körningen. Den får inte anges som exakt slutcommitbevis. En ny körning av samma oförändrade mängd ingår i slutverifieringen och behåller misslyckade kvalitetsmål synliga.

| Mått, 100 normalfall | A: ingående version | B: kandidat | Krav/resultat |
|---|---:|---:|---|
| Precision, obligatoriska 10 fält | 100 % | 100 % | ≥99 %, VERIFIED i mängden |
| Recall, obligatoriska 10 fält | 91,8 % | 91,8 % | ≥95 %, FAILED |
| Kompletta, obligatoriska 10 | 63/100 | 63/100 | ≥95/100, FAILED |
| Precision / recall, alla 13 | 100 / 91,54 % | 100 / 91,54 % | Rapporteras separat |
| Granskningsbehov | 84 % | 84 % | Ingen bevisad förbättring |
| Falskt gröna säkerhetsfall | 2/12 | 0/12 | Säkerhetsförbättring |
| Faktisk automatisk registrering | NOT RUN | 16/100 normalfall | 16 %, 0/12 säkerhetsfall |
| Felaktiga registreringar | NOT RUN | 0 av 16 registrerade | 100 % registreringsprecision i litet prov |
| Median / p95 per normaldokument | 3 305 / 12 263 ms | 3 169 / 12 582 ms | Observation, ingen fartgaranti |
| Extern API-kostnad | 0 USD | 0 USD | Lokal beräkningskostnad ej mätt |
| OpenAI C / hybrid D | BLOCKED | BLOCKED | Ingen skyddad servernyckel; kostnad/tid ej mätt |

16 av 20 text-PDF-filer registrerades automatiskt (80 %). Bild- och skannade dokument med låg fälttillförlitlighet hålls fortfarande kvar. Precision 100 % bland registrerade är ett utfall för 16 exempel, inte en garanti för verkliga fakturor.

| Familj | Kompletta | Recall, obligatoriska fält |
|---|---:|---:|
| Text-PDF med nya brevhuvuden | 16/20 | 98,00 % |
| Tvåsidigt skannade PDF | 0/14 | 57,86 % |
| Ren bild | 6/8 | 97,50 % |
| Två kolumner | 7/8 | 98,75 % |
| Rotation | 3/12 | 92,50 % |
| Snedställning | 10/12 | 98,33 % |
| Svag kontrast/skugga | 8/10 | 98,00 % |
| Låg upplösning | 6/8 | 97,50 % |
| JPEG-störning | 7/8 | 98,75 % |

Granskningsorsaker överlappar: saknad motpart 19; saknade total/netto/moms/valuta 11; samma grupp plus motpart 3; tvetydig organisationsroll 6; saknat organisationsnummer 6; kredit 3; totalkonflikt 3; ogiltigt netto 3; saknad total 3; ogiltig moms 2; saknat nummer och motpart 1; saknat nummer 2. Resultatet visar var acceptansen brister, inte att samtliga fall kan godkännas genom lägre trösklar.

Fortsatt OCR-utveckling behöver separat utvecklingsdata och ett nytt orört acceptansunderlag. Den här mängden och dess negativa resultat ska bevaras. Förbättrad säkerhet får inte beskrivas som förbättrad extraktionsrecall.

## 3. Verklig drift — skrivskyddad observation

Källa: [production-observation.json](production-observation.json), 14 december 2026 kl. **21.24 svensk tid**. Det är en tidsstämplad observation av dåvarande produktion, inte kandidatens driftresultat.

| Del | Observerat | Bedömning |
|---|---|---|
| Publicering | Befintlig version 71, ingen kandidatpreview | Kandidaten NOT RUN i produktion |
| Backup | 683 original; 35 kopierade, 0 verifierade | Ofullständig; senaste verifierade 25 november, 677 original |
| Backupuppgift | Avstängd, engångstid 27 november, ingen RRULE | Schemaproblem fastställt |
| Gmail | Ansluten; senaste hämtning 20.46 svensk tid | Läsande drift fungerar |
| Granskningskö | 689 needs_review, 2 PDF väntar | Exakta sju grupper kräver godkänd kandidatdry-run |
| Lokal OCR | Heartbeat 21.22 svensk tid, online | Observerat fungerande arbetare |
| Moln-OCR | Heartbeat 11.17 svensk tid, gammal | Regelbunden efterbehandling BLOCKED |
| Gmail-schema | Aktivt varje timme; körning avslutad 20.47 | 4 nya original; efterbehandlingen ej färdig i kvittot |
| Schemaläggarattest | `external_schedule_verified=false` | Bevarad; tidskorrelation ersätter inte attest |
| Swedbank | Frånkopplad, `BANK_RECONNECT_REQUIRED` | BLOCKED: verifiering, kontoauktorisation, BankID |
| Bankgiro | `SOURCE_NOT_CONFIGURED` | BLOCKED för automatisk källa; manuell import testas |
| OpenAI | Ingen `OPENAI_API_KEY` i avsedd serverkonfiguration | C/D och verklig modellåtkomst BLOCKED |

De granskade molnjobben avslutades 13 december 07.57 och 23.45, samt 14 december 11.17 svensk tid, med noll behandlade dokument. Observerade mellanrum var cirka 15 h 49 min och 11 h 32 min. **Orsaken är inte bevisad GitHub-strypning.** Bevisen räcker till att schemakadensen inte är godkänd. Den lokala arbetaren kan för närvarande göra arbetet, men det bevisar inte tillförlitlig obevakad molndrift.

## 4. Testning och prestanda

Tidiga riktade körningar: backup 111/111; återställning 63/63; företagsspärrar 19/19; beroendekontroller 40/40. Första fulla E2E-provet passerade 1 879 kontroller och 246 layoutprov utan browserfel. Dess 1 790 matrisrader innehöll dock 15 NOT RUN och 8 BLOCKED. De aktiva luckorna har fått faktiska klick- och svarskontroller; slutkörningen underkänner varje kvarvarande NOT RUN. Externa medgivanden särredovisas BLOCKED. De får inte döljas som testade.

Första utseendeprovet: Chromium och Firefox, 104 rörelse-/interaktionskontroller, 360 bilder, 61 axe-granskningar, inga fel. Slutprovet omfattar även WebKit. En explicit installerad Chromium används lokalt eftersom standardnedladdningen blockerades av miljön; samma riktiga körbara browser används i testerna. Låsta npm-beroenden installeras fortfarande. Ingen browser simuleras.

Visuell regression jämför kandidatens senare frysta körning med dess första bildserie. Det visar stabilitet inom kandidaten, **inte** pixelidentitet mot äldre produktion. Bara den synliga uppdateringstiden normaliseras; ekonomiska uppgifter maskeras inte. Axe och tangentbordskontroller ersätter inte full manuell skärmläsargranskning.

Första jämförbara lokala prestandaprov, samma runtime, maskin och syntetiska arbetsmängd, 100 företag × 10 transaktioner:

| Mått | Baslinje | Kandidat |
|---|---:|---:|
| Första hämtning p50 | 401,01 ms | 419,69 ms |
| Första hämtning p95 | 516,59 ms | 625,30 ms |
| Importerade transaktioner | 1 000 | 1 000 |
| Fel | 0 | 0 |
| Dubbletter avvisade vid replay + konkurrens | 2 000 | 2 000 |

Enheten är ett företags synkförsök. Ingen hastighetsvinst är styrkt; kandidatens p95 var cirka 21 % högre i denna enskilda mätning. Värdlast och filcache kan påverka, men är inte bevisad förklaring. Slutkvitto redovisar en ny mätning på fryst källa. Detta är inte ett produktionstest eller en statistisk kapacitetsstudie.

Obligatoriska kommandon på fryst slutversion är `npm run check`, `npm test`, `quality:node`, `quality:sites`, `quality:bridge`, `quality:performance`, `quality:browser`, `quality:e2e` och `npm run build`. Därutöver körs mörkt E2E med reducerad rörelse, oberoende OCR samt utseende-/a11y-/bildjämförelse. CI behåller befintliga säkerhetsgrindar och lägger till fulla ljusa/mörka E2E, tre browsermotorer och den frysta OCR-mätningen.

OCR-jobbets processresultat kontrollerar reproducerbar källa och säker registrering. Dess **`releaseTargetStatus: FAILED`** är en separat spärr för 9,5-acceptans. Ett grönt mätjobb får aldrig tolkas som att recall-/kompletthetskraven passerat.

## 5. Bedömning av 33 områden

Bedömningen är en konservativ poängsättning stödd av angivna bevis, inte en automatisk effekt av antalet tester. Status gäller aktuell acceptans och skiljer lokal verifiering från drift. Om slutgrindar misslyckas måste berörda poäng omprövas. **275 → 275,5 / 330 = 8,35/10.** Fyra ändringar: OCR −1, backup +0,5, säkerhet +0,5, återställning +0,5. Resterande poäng behålls eftersom inga nya produktionsbevis motiverar höjning.

| # | Område | Före | Nu | Bevis och kvarvarande gräns |
|---|---|---:|---:|---|
| 1 | Design | 9 | 9 | Rörelse och bilder lokalt; kandidatpreview saknas |
| 2 | Startsida | 9 | 9 | Verkliga lokala Node/Sites-vyer |
| 3 | Navigation | 9 | 9 | Klickmatris och tangentbord |
| 4 | Mobil | 9 | 9 | 320–1 920 px, ombearbetning utan overflow |
| 5 | Sökning | 8,5 | 8,5 | Befintliga lokala regressionsprov |
| 6 | Minimalt manuellt arbete | 8,5 | 8,5 | Komplett adminflöde; 84 % OCR-granskning kvar |
| 7 | Kundfakturor | 8 | 8 | Isolerade ekonomiska regressionsprov |
| 8 | Leverantörsfakturor | 9 | 9 | Registreringsskydd; ingen ny driftacceptans |
| 9 | PDF | 9,5 | 9,5 | Original och läsning verifieras; skannad extraktion bedöms i OCR |
| 10 | OCR | 9 | 8 | FAILED: 91,8 % recall och 63 % kompletta |
| 11 | Gmail | 7,5 | 7,5 | Verklig hämtning; schemalagd slutbehandling BLOCKED |
| 12 | Automatisk hantering | 8,5 | 8,5 | Säker batch; 16 % normalfall faktiskt autoregistrerade |
| 13 | Dubblettskydd | 8,5 | 8,5 | Replay, krasch och ekonomiska kontroller |
| 14 | Granskning | 9,5 | 9,5 | Före/efter, val, paus, historik och rättigheter |
| 15 | Swedbank | 6,5 | 6,5 | BLOCKED: verkligt medgivande och kontobevis |
| 16 | Automatisk bank | 6,5 | 6,5 | BLOCKED: schemalagd verklig bankhämtning |
| 17 | Bankgiro | 8 | 8 | Import/brygga lokalt; avtalskälla BLOCKED |
| 18 | Betalaridentitet | 8 | 8 | Källidentitet bevaras; liveprofil saknas |
| 19 | Referenser | 8,5 | 8,5 | Ledande nollor och exakta referensspärrar |
| 20 | Matchning | 8 | 8 | Syntetiska ekonomiska prov; livebank NOT RUN |
| 21 | Delbetalning | 8 | 8 | Befintliga regressionsprov |
| 22 | Överbetalning | 8 | 8 | Befintliga regressionsprov |
| 23 | Samlingsbetalning | 8 | 8 | Import/brygga och dubbelräkningsskydd |
| 24 | Historik | 8,5 | 8,5 | Beständiga batchkvitton och återställning |
| 25 | Betalstatus | 8,5 | 8,5 | Registerinvarianter; ingen verklig matchning utförd |
| 26 | Kontrollera allt | 8 | 8 | Lokal hela-kedjan-verifiering |
| 27 | Mejlutkast | 8 | 8 | Syntetiskt; inga verkliga utskick |
| 28 | Schemaläggning | 6,5 | 6,5 | Backup avstängd, molnkadens ej accepterad |
| 29 | Backup | 8,5 | 9 | 683/1 000/2 000, dygn/lease/hash; livebackup BLOCKED |
| 30 | Säkerhet | 9 | 9,5 | Beroenderättning och förstärkt verklig registreringsgräns |
| 31 | Återställning | 8,5 | 9 | Isolerad integritet; återställda körningar pausas säkert |
| 32 | Kodstruktur | 9,5 | 9,5 | Delad kärna; 368 produktfiler |
| 33 | Produktionsberedskap | 8 | 8 | FAILED/BLOCKED enligt separata acceptanskrav |

## 6. Publicering och nästa konkreta steg

Se [release-runbook.md](release-runbook.md) för exakt ordning, befintligt backupschema att uppdatera, callback, BankID, rapportavtal och skyddad AI-konfiguration. Dessa steg är förberedda och ännu inte utförda i produktion.

Start lokalt efter checkout av godkänd commit: `npm start`. Startprogrammet skriver faktisk adress och hjälper till med saknade beroenden. En lokal testadress i exekveringsmiljön är ingen delbar preview. [Befintlig produktionsadress](https://mg-fakturakoll-sharbel.sharbelrasho.chatgpt.site) visar tidigare publicerad version, **inte denna kandidat**.

Merge och kontrollerad publicering kan godkännas separat från 9,5-acceptans. Efter publicering krävs ny verifierad backup och läsande efterkontroller innan en dry-run över aktuell kö. Ingen verklig batch får tillämpas innan användaren sett och godkänt just det resultatet.
