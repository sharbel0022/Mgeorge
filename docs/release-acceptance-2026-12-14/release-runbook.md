# Förberett publicerings- och driftprotokoll

Status: förberedelse. Kräver användarens godkännande enligt uppdragets §13 innan merge och produktion. Verklig massombearbetning kräver därefter separat godkännande av exakt dry-run. Acceptansmålet är fortsatt FAILED/BLOCKED enligt [rapporten](README.md).

## 1. Frysning och kontroll före publicering

1. Läs PR #72:s aktuella fullständiga head-SHA. Kontrollera alla obligatoriska slutkvitton och Actions mot just denna källa. En PR-merge-SHA ska redovisas separat från branchens head. OCR-rapportens kvalitetsutfall måste redovisas även om körningen tekniskt lyckades.
2. Ta en ny skrivskyddad inventering: Site-version/source, D1-binding och samtliga tabeller/radantal, R2-binding/objektantal, originalens metadata/hashar, miljörevision med enbart namn och redigerade värden, callbackadresser och befintliga scheman. Bevara samtliga hemligheter. Den sparade driftobservationen är historik, inte aktuell releaseinventering.
3. Behåll senaste verifierade backup 25 november och dess nyckelreferens. Den observerade nyare 683-filers backupen är ofullständig och får inte räknas som återställningspunkt. Gör plattformens godkända D1-export/snapshot och säkra alla nya original före migrering; om en aktuell återställningspunkt inte kan skapas ska publiceringen pausas.
4. Verifiera befintliga D1/R2-bindningar mot Site `appgprj_6adf2f7f7e848191b64192161886b528`. Byt inte resurs eller skapa en tom ersättningsdatabas. Bevara bank/Gmail-medgivanden, krypteringsnycklar och historik.
5. Migreringarna är additiva: backupmarkörer/fel, två tabeller för ombearbetning och sex företagsgränstriggers. Snapshotinventeringen innehåller 29 tabeller. Testad isolerad återställning accepterar historiska inventeringar och pausar återställda aktiva batcher.
6. Efter uttryckligt godkännande: merge godkänd SHA, bygg den faktiska main-versionen och publicera via befintligt Site-flöde. Spara deployment-ID, source-SHA och migreringsresultat.

## 2. Efterkontroll och återställning

Kontrollera läsande publicerad source-version, inloggning/företagskontext, originalantal/hashar, faktura- och betalningssummor, dashboard, adminrättigheter, bank/Gmail-status och att inga oönskade batcher eller scheman startats. En lyckad deployment är inte ett ekonomiskt acceptanskvitto.

Vid fel: stoppa nya behandlingskörningar, bevara audit och nya original, återgå till föregående programversion där additivt schema medger det. Återställning av data får inte ersätta nyare ekonomiska poster utan avstämning. Kör isolerad återställning först, kontrollera `PRAGMA integrity_check`, ekonomiska summeringar och varje originalhash. Gamla leases får inte återaktiveras. Dokumentera exakt återställningspunkt och eventuell tidslucka.

## 3. Backup — ändra befintlig uppgift, skapa ingen dubblett

Observerat task-ID: `Automation_c8747435cd908191bc323aabc2a5704d`. Avstängd engångsuppgift, ingen återkommande RRULE. Förslag efter publiceringsgodkännande: aktivera samma uppgift var 15:e minut, tidszon Europe/Stockholm. Sätt DTSTART till nästa faktisk kvartstid vid aktivering; nedanstående RRULE är förberedd, inte ett redan satt schema.

```text
RRULE:FREQ=MINUTELY;INTERVAL=15
```

Föreslagen uppgiftstext:

> Använd enbart befintlig MG Fakturakoll-anslutning och godkänd företagskontext. Läs backup_status. Om backup är aktiverad och status anger fortsatt kopiering eller verifiering: kör högst åtta sekventiella backup_step-anrop under denna körning. Varje steg använder serverns gränser: högst 50 filer, 20 MB och 20 sekunder. Läs status mellan stegen och avsluta vid busy/aktiv annan lease, fel, utebliven progress eller komplett verifiering. Återförsök inte felaktiga filer med återställd räknare utan administratörens uttryckliga begäran. Fortsätt befintligt backup-ID; starta inte en ny dagens backup över ett pågående snapshot. Redovisa körnings-ID, backup-ID, start/slut, kopierade/verifierade antal, filfel och nästa åtgärd. Rapportera verifierad endast när servern har verifierat databas och alla original. Ändra inga kund- eller ekonomiska uppgifter.

Med 50 filer/steg och två genomgångar krävs minst 28 steg för 683 original och 80 för 2 000. Åtta steg per kvart ger nominellt fyra respektive tio uppgiftskörningar, cirka 1 respektive 2,5 timmar. Byte-/tidsgränser, fel och faktisk schemaläggning kan kräva fler. Det är dimensionering, ingen SLA. Kontrollera faktisk CPU- och minnesanvändning på den befintliga plattformen innan ett native cron-alternativ väljs.

Full produktionsbackup ska därefter färdigställas och återställas isolerat innan massombearbetning ens övervägs. Nya original efter snapshotgränsen säkerhetskopieras i nästa omgång.

## 4. Gmail och arbetare

Bevara befintliga Gmail-medgivandet och uppgiften `Automation_3939edd93e188191818f152286aa9ee3` (timvis). Skapa inte en parallell hämtare. Läs status och korrelera schemakörningens verkliga ID/start/slut med appens hämtning, original och efterbehandling. Nästa körtid ska läsas vid aktivering, inte kopieras från historisk observation.

Enbart tidsmässig närhet räcker inte för `external_schedule_verified=true`. Behåll false tills en verifierbar schemaläggarattest enligt befintligt kontrakt finns. Kontrollera att hämtade dokument verkligen når registrerat eller granskningsläge och att OCR-lease, retry och slutkvitto är färdiga. Molnjobben har observerade stora luckor; orsaken är inte fastställd. Den befintliga lokala arbetaren är fungerande men beroende av den lokala maskinen. Ett nytt molnschema kräver godkänd driftbinding och ska ersätta, inte dubblera, befintlig exekvering.

## 5. Swedbank och BankID

Förbered anslutning på [den befintliga banksidan](https://mg-fakturakoll-sharbel.sharbelrasho.chatgpt.site/bank). Detta är inte en redan skapad BankID-session.

1. I befintliga Enable Banking-applikationen: läs aktuell `/application`-metadata och verifiera aktiv status, produktions-AIS och Swedbank Business. Kontrollera att befintligt applikations-ID och privat nyckel hör ihop utan att skriva ut nyckeln. Äldre cache med gammal domän räcker inte som dagens bevis.
2. Registrerad och konfigurerad callback ska vara exakt `https://mg-fakturakoll-sharbel.sharbelrasho.chatgpt.site/api/bank/callback`. Nuvarande serverkonfiguration har denna adress; aktuell providerregistrering är ännu inte verifierad.
3. Lägg `BANK_COMPANY_AUTHORIZATIONS` i skyddad serverkonfiguration först när bankens/providerens faktiska företags-/kontobevis finns. Använd exakt `companyId`, `storageOwnerId`, provider `enablebanking`, bankens riktiga namn, `country: SE`, `status: active`, `origin: bank` eller `provider`, spårbart `evidenceId`, `checkedAt`, `validUntil` och exakt godkända `accountKeys`, enligt `sites/lib/bank-company-authority.js`. Varken wildcard, namnlikhet eller påhittad evidens är giltigt.
4. Öppna banksidan i rätt företagskontext, starta anslutning och signera hos banken med BankID. Behåll nycklar och historiska konton.
5. Kontrollera läsande rätt konto, organisationskoppling, giltighet, faktiska transaktioner/originalreferenser, upprepad hämtning, dubblettskydd, separat automatisk hämtning och utgånget medgivande. Faktisk fakturamatchning kräver ekonomiskt godkänd hantering. Inga betalningar ska initieras.

## 6. Bankgiro

Faktiskt avtal/rapportprofil är inte tillgängligt i observationen. Be Swedbank kontrollera företagets befintliga avtal för **Inbetalningar bankgiro med betalningsspecifikation och originalreferenser**, tillgänglighet för **ISO 20022 camt.054C**, eller BgMax endast om banken verkligen erbjuder det i avtalet, samt godkänd automatisk filöverföring/SFTP och mottagarkonto. Ingen avtalsrätt följer av att ett format finns i bankens dokumentation.

Återanvänd `bridge/bankgiro` när verkliga anslutnings- och hostkeyuppgifter finns. Till dess används befintlig manuell CSV/XML/CAMT/XLSX-import med bankens verkliga rapport. Kontrollera filidentitet, avsändare, mottagarkonto, betalarspecifikation, referenser, samlingsbetalning, dubbletter och koppling till den redan importerade banktransaktionen. Ett syntetiskt bryggtest bevisar inte företagets bankavtal.

## 7. OpenAI — inga nycklar i chatten

Avsedd skyddad serverkonfiguration saknade `OPENAI_API_KEY`. Lägg nyckeln där och håll `OPENAI_ENABLED=false` tills godkännandena nedan är verkliga. Verifiera modellåtkomst med syntetiskt original via befintlig adapter innan kunddokument övervägs.

Använd aktuell granskad exakt modellprofil enligt `docs/integrations/openai.md`; dokumentation är inte samma sak som det här kontots API-åtkomst. Befintliga profiler är `gpt-6-luna` och valfri reserv `gpt-6.1-sol`. Aktuell dokumentation/pris måste verifieras igen vid aktivering om datum eller profil har ändrats. Strukturerat schema garanterar inte ekonomisk korrekthet.

Startgränser: `OPENAI_MAX_OUTPUT_TOKENS=2000`, `OPENAI_TIMEOUT_MS=30000`, `OPENAI_DAILY_BUDGET_USD=2`, `OPENAI_MONTHLY_BUDGET_USD=50` och befintlig dokumentgräns 250 000 mikro-USD. Höj inte gränser utan beslut. Följ exakta variabelnamn i `.env.example`.

För verkliga kunddokument krävs dokumenterade sekretess-, säkerhets- och kostnadsbeslut: `OPENAI_INVOICES_PRIVACY_APPROVED`, `OPENAI_INVOICES_SECURITY_APPROVED`, `OPENAI_INVOICES_COST_APPROVED`, spårbart `OPENAI_INVOICES_APPROVAL_ID`, exakt `OPENAI_INVOICES_ALLOWED_OWNERS` och `OPENAI_INVOICES_COMPANY_ORGANIZATIONS`. Sätt inte flaggorna utan besluten. När detta är klart kan C/D jämföras på samma frysta syntetiska original med faktisk tokenkostnad, tid, recall, precision och registrering. AI-förslag passerar fortsatt original-/fält-/identitets- och budgetkontroller.

## 8. Dry-run och separat massgodkännande

Efter verifierad publicering och full backup: läs aktuell kö (senaste observation 689, inte ett fast antal), starta förhandsanalys utan ändring av dokument eller ekonomiska poster. Körningskvitton får sparas. Presentera exakt antal i sju grupper: säkra kandidater, förbättrad OCR, inte faktura, identitetskonflikt, beloppskonflikt, overifierad motpart och annan mänsklig granskning; redovisa dessutom fel/överhoppade och totalavstämning.

Visa urval, originalhash, föreslagna fältändringar och ekonomisk påverkan. Först efter användarens godkännande av detta konkreta resultat får vald batch tillämpas. Börja begränsat och kontrollera resultat i databas/frontend. Att hela förhandsanalysen är klar innebär inte automatiskt godkännande av hela kön.
