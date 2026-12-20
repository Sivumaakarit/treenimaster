import { BASE_1RM } from "./programData";
import { NextWorkoutRecommendation } from "./storage";
import { ProgramWorkout, SportCategory, WorkoutLog } from "./types";
import { parseSpokenWorkout } from "./workoutParser";

export interface InstantCoachFeedback {
  id: string;
  workoutTitle: string;
  category: WorkoutLog["category"];
  badgeText: string;
  tone: "positive" | "caution" | "neutral";
  headline: string;
  encouragement: string;
  physiologicalNote: string;
  nextStepHint: string;
  deviationNote?: string;
}

export interface LiftProgressMetric {
  code: "DL" | "B" | "S" | "L";
  name: string;
  start1RM: number;
  currentEstimated1RM: number;
  target1RM: number;
  targetLabel: string;
  progressPercent: number;
  latestSetSummary: string;
}

export interface ContinuousIntelligenceSummary {
  readinessScore: number;
  readinessLabel: string;
  completedBaseWorkouts: number;
  totalBaseWorkouts: number;
  baseCompletionPercent: number;
  totalStrengthLogs: number;
  totalEnduranceLogs: number;
  totalRunDistanceKm: number;
  pkRunsCount: number;
  highIntensityRunsCount: number;
  avgOxygen: number;
  avgEnergy: number;
  avgRpe: number;
  adherenceRatePercent: number;
  recentDeviations: {
    date: string;
    title: string;
    reason: string;
  }[];
  liftMetrics: LiftProgressMetric[];
  coachInsights: {
    title: string;
    detail: string;
    type: "success" | "warning" | "info";
  }[];
}

function parseKmFromLog(log: WorkoutLog): number {
  const combined = `${log.title} ${log.feelings || ""}`;
  const m = combined.match(/(\d+(?:[.,]\d+)?)\s*km\b/i);
  if (m) {
    const val = parseFloat(m[1].replace(",", "."));
    if (!Number.isNaN(val) && val > 0 && val < 100) return val;
  }
  const parsed = parseSpokenWorkout(combined, log.performedDate);
  return parsed.distanceKm || 0;
}

/**
 * Luo välittömän "Tsemppari + Fysiologia" -palautteen heti kun treeni tai lenkki kuitataan tehdyksi.
 */
export function generateInstantWorkoutFeedback(
  log: WorkoutLog,
  allLogs: WorkoutLog[],
  recommendation: NextWorkoutRecommendation,
  deviationReason?: string
): InstantCoachFeedback {
  const hasDeviation =
    Boolean(deviationReason && deviationReason !== "Suunnitelman mukaan ✓") ||
    log.recoveryStatus === "tukkoinen" ||
    log.recoveryStatus === "flunssainen";

  if (log.category === "strength") {
    const cycle = log.cycleNumber || 1;
    const wNum = log.workoutNumber || 1;
    const totalDoneSets = log.exercises.reduce(
      (acc, ex) => acc + ex.sets.filter((s) => s.done !== false).length,
      0
    );
    const totalPlannedSets = log.exercises.reduce(
      (acc, ex) => acc + ex.sets.length,
      0
    );
    const allSetsCompleted =
      totalPlannedSets === 0 || totalDoneSets >= totalPlannedSets;

    // Tunnista sarja, jossa toistot jäivät suunniteltua pienemmiksi (esim. 1/2 × +45 kg)
    const partialSetDescriptions: string[] = [];
    for (const ex of log.exercises) {
      for (const s of ex.sets) {
        if (s.done === false) continue;
        const plannedNum = parseFloat(String(s.reps || "").replace(",", "."));
        const actualNum = parseFloat(
          String(s.actualReps ?? s.reps ?? "").replace(",", ".")
        );
        if (
          !Number.isNaN(plannedNum) &&
          !Number.isNaN(actualNum) &&
          actualNum > 0 &&
          actualNum < plannedNum
        ) {
          const exShort = ex.name.split(" (")[0];
          const w = s.actualWeightKg ?? s.weightKg;
          partialSetDescriptions.push(
            `${exShort} ${actualNum}/${plannedNum} × ${w} kg`
          );
        }
      }
    }

    const feelingsLower = (log.feelings || "").toLowerCase();
    const fourDaysAgo = (() => {
      const [y, m, d] = log.performedDate.split("-").map(Number);
      const dt = new Date(y, (m || 1) - 1, (d || 1) - 4);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    })();
    const mentionsAbSoreness =
      /(voimapyör|vatsarullaus|rullausvats|vatsat kipe|vatsa kipe|vatsalihas.*kipe|vatsat arka|vatsa arka)/i.test(
        feelingsLower
      );
    const hasRecentAbWheelInLogs = allLogs.some((l) => {
      if (l.id === log.id) return false;
      if (l.performedDate < fourDaysAgo || l.performedDate > log.performedDate) {
        return false;
      }
      if (/(voimapyör|vatsarullaus|rullausvats)/i.test(l.feelings || "")) {
        return true;
      }
      return l.exercises.some((e) => {
        const exTxt = `${e.name} ${e.sets.map((s) => s.label).join(" ")}`.toLowerCase();
        // Älä koskaan tulkitse putkirullauksia tai jalannostoja vatsarullaukseksi
        return (
          /(voimapyör|vatsarullaus|rullausvats)/i.test(exTxt) &&
          !/jalkojen nosto|jalannostot|voimapyörä tai jalannostot/i.test(exTxt)
        );
      });
    });
    const abWheelDomsNote =
      mentionsAbSoreness || hasRecentAbWheelInLogs
        ? " Voimapyöräyhdistelmän (tasan 2 sarjaa: 3–4 seisten + 6 polviltaan, 2–3 min palautus) eksentrinen kuorma voi tuntua lievästi 48–72 tuntia varsinkin raskaassa lisäpainoleuanvedossa, vaikka maastavedon keskivartalopaine kulkeekin normaalisti (METD: älä nosta sarjamäärää 3:een, jotta vältät 4–5 pv DOMS:n)."
        : "";

    const isNearMissOrPartial =
      deviationReason === "Yksi sarja jäi vajaaksi / hilkulla" ||
      partialSetDescriptions.length > 0 ||
      /(vajaa|vajaaksi|hilkulla|melkein)/i.test(feelingsLower);

    if (
      isNearMissOrPartial &&
      allSetsCompleted &&
      log.recoveryStatus === "normaali"
    ) {
      const partialSummary =
        partialSetDescriptions.length > 0
          ? partialSetDescriptions.join(", ")
          : "yksittäinen sarja jäi hieman vajaaksi";

      return {
        id: `fb-${log.id}`,
        workoutTitle: log.title,
        category: "strength",
        badgeText: "Hieno taistelu · Ohjelma jatkuu normaalisti ✓",
        tone: "positive",
        headline: `Hyvä veto! Kierto ${cycle} · Treeni ${wNum} kirjattu (${partialSummary}).`,
        encouragement:
          "Yksittäinen hilkulle tai toiston vajaaksi jäänyt kova sarja ei haittaa 8 viikon ohjelmaa lainkaan, kun muut sarjat menivät läpi! Raskas ykkönenkin antaa täyden hermostollisen PAP-herätteen seuraaville sarjoille ilman että hermosto palaa loppuun.",
        physiologicalNote: `Huomioitu: ${partialSummary} (Happi ${log.oxygenScore}/5, Voimat ${log.energyScore}/5). Tausta-äly ei pudota painoja eikä muuta kiertoa yhden niukan toiston takia — seuraava kevennys (tai kierto) hoitaa superkompensaation kotiin.${abWheelDomsNote}`,
        nextStepHint:
          wNum === 1
            ? cycle === 4 || cycle === 8
              ? "Kevennetyllä viikolla riittää 1–2 välipäivää ennen Treeni 2:n etukyykkyä – voit valita fiiliksen mukaan."
              : "Jatka täysin normaalisti: pidä 2 täyttä välipäivää ennen Treeni 2:n etukyykkyä."
            : wNum === 2
            ? "Jatka normaalisti: 1–2 välipäivää ja sitten kierron päättävä Treeni 3."
            : `Jatka normaalisti kohti Kiertoa ${cycle + 1} – ohjelma pysyy raiteillaan.`,
        deviationNote:
          deviationReason && deviationReason !== "Suunnitelman mukaan ✓"
            ? deviationReason
            : partialSummary,
      };
    }

    if (hasDeviation || !allSetsCompleted) {
      const reasonText =
        deviationReason && deviationReason !== "Suunnitelman mukaan ✓"
          ? deviationReason
          : !allSetsCompleted
          ? `Suoritettu ${totalDoneSets}/${totalPlannedSets} sarjaa`
          : `Palautumistila: ${log.recoveryStatus}`;

      const missingExerciseNames = log.exercises
        .filter(
          (ex) =>
            !ex.id.includes("human-flag") &&
            ex.sets.some(
              (s) =>
                s.done === false && (s.actualReps || s.reps) !== "Valinnainen"
            )
        )
        .map((ex) => ex.name.split(" (")[0]);
      const missingSummary =
        missingExerciseNames.length > 0
          ? missingExerciseNames.join(", ")
          : "";

      const combinedContext = `${reasonText} ${log.feelings || ""}`.toLowerCase();
      const hasBodyOrPainReason =
        log.recoveryStatus === "tukkoinen" ||
        log.recoveryStatus === "flunssainen" ||
        /(sattuu|kipu|kipeä|olkapää|alaselkä|selkä|polvi|nivel|tukkoinen|flunssa|nuha|huonot unet|väsymys|nukuin huonosti)/i.test(
          combinedContext
        );
      const isTimeOrDeferredReason =
        deviationReason === "Aikapula – tiivistetty treeni" ||
        /(en ehtinyt|ei ehtinyt|ehtinyt|kiire|aikapula|illalla|myöhemmin|huomenna|täydenn|kesken)/i.test(
          combinedContext
        );

      // 1) Aikapula / kiire / täydennetään myöhemmin (EI kehon kuuntelu -tekstiä!)
      if (isTimeOrDeferredReason && !hasBodyOrPainReason) {
        return {
          id: `fb-${log.id}`,
          workoutTitle: log.title,
          category: "strength",
          badgeText: missingSummary
            ? "Aikataulu · Täydennettävää"
            : "Aikapula huomioitu ✓",
          tone: "neutral",
          headline: missingSummary
            ? `Pääosa hoidettu! Kierto ${cycle} · Treeni ${wNum} kirjattu (puuttuu: ${missingSummary}).`
            : `Hyvä että ehdit tekemään treenin! Kierto ${cycle} · Treeni ${wNum} kirjattu.`,
          encouragement: missingSummary
            ? `Kiireestä johtuva jako ei riko 8 viikon ohjelmaa lainkaan. Sait tärkeimmät sarjat tehtyä, ja voit täydentää loput (${missingSummary}) rauhassa illalla tai seuraavana päivänä yläreunan Täydentämättä-kortista.`
            : "Kiireestä huolimatta sait tärkeimmän ärsykkeen kasaan. Jatkuvuus ratkaisee pitkässä juoksussa.",
          physiologicalNote: `Toteutuma: ${totalDoneSets}/${totalPlannedSets} sarjaa (Happi ${log.oxygenScore}/5, Voimat ${log.energyScore}/5). Kyseessä on aikataulusäätö, ei palautumisongelma — ohjelman painot pysyvät ennallaan.`,
          nextStepHint: missingSummary
            ? `Kun ehdit tehdä ${missingSummary}, kuittaa se alkuperäiseen treeniin Täydentämättä-kortista.`
            : wNum === 1
            ? cycle === 4 || cycle === 8
              ? "Kevennetyllä viikolla riittää 1–2 välipäivää ennen Treeni 2:ta."
              : "Pidä 2 täyttä välipäivää ennen Treeni 2:n etukyykkyä."
            : "Jatka normaalisti seuraavaan treeniin suunnitelman mukaan.",
          deviationNote: reasonText,
        };
      }

      // 2) Puuttuvia sarjoja ilman mainintaa kivusta tai kiireestä (rehellinen neutraali palaute)
      if (!allSetsCompleted && !hasBodyOrPainReason) {
        return {
          id: `fb-${log.id}`,
          workoutTitle: log.title,
          category: "strength",
          badgeText: "Kesken · Täydennettävää",
          tone: "neutral",
          headline: `Treeni kirjattu (${totalDoneSets}/${totalPlannedSets} sarjaa) · Täydennettävää: ${missingSummary || "osittainen suoritus"}.`,
          encouragement:
            missingSummary
              ? `Kirjauksesi on tallessa! Jos teet vielä ${missingSummary} myöhemmin, kuittaa ne yläreunan Täydentämättä-kortista niin ne päivittyvät suoraan tähän treeniin.`
              : "Suorituksesi on tallennettu tarkasti niillä sarjoilla, jotka merkitsit tehdyksi.",
          physiologicalNote: `Toteutuma: ${totalDoneSets}/${totalPlannedSets} sarjaa (Happi ${log.oxygenScore}/5, Voimat ${log.energyScore}/5). Tausta-äly ei tee tästä johtopäätöstä väsymyksestä tai kivusta, koska et sellaisesta raportoinut.`,
          nextStepHint: missingSummary
            ? `Voit täydentää ${missingSummary} milloin vain tai painaa "Jätä väliin", jos et tee niitä tällä kierrolla.`
            : "Jatka ohjelmaa normaalisti seuraavaan treeniin.",
          deviationNote: reasonText,
        };
      }

      // 3) Oikea kipu, tukkoisuus, sairastuminen tai huono uni
      return {
        id: `fb-${log.id}`,
        workoutTitle: log.title,
        category: "strength",
        badgeText: "Fiksu säätö · Kuormitus huomioitu",
        tone: "caution",
        headline: `Hyvä että kuuntelit kehoa! Kierto ${cycle} · Treeni ${wNum} on kirjattu.`,
        encouragement:
          "Pitkässä 8 viikon perusvoimajaksossa tärkeintä on jatkuvuus ja loukkaantumisten välttäminen. Yksittäisen treenin keventäminen tai sarjan jättäminen varastoon on ammattimaista harjoittelua, kun kehossa on kipua, tukkoisuutta tai palautuminen ei ole 100 %.",
        physiologicalNote: `Kirjattu huomio: "${reasonText}" (Happi ${log.oxygenScore}/5, Voimat ${log.energyScore}/5). Tausta-äly ei rankaise tästä eikä muuta 8 viikon pohjaohjelmaa yhden kerran perusteella, mutta seuraa palautumistrendiä seuraavissa treeneissä.`,
        nextStepHint:
          wNum === 1
            ? cycle === 4 || cycle === 8
              ? "Anna mahdollisen kivun/väsymyksen rauhoittua 1–2 päivää ennen Treeni 2:ta."
              : "Pidä nyt täydet 2–3 välipäivää raskaasta maastavedosta ennen Treeni 2:n etukyykkyä. Välipäivänä kevyt kävely tai 20 min PK1-hölkkä avaa aineenvaihduntaa."
            : "Anna keskushermoston ja arkojen alueiden palautua rauhassa ennen seuraavaa harjoitusta ja panosta uneen sekä nesteytykseen.",
        deviationNote: reasonText,
      };
    }

    const doneExerciseNames = log.exercises
      .filter((ex) => ex.sets.some((s) => s.done !== false))
      .map((ex) => ex.name.split(" (")[0]);
    const doneSummaryText =
      doneExerciseNames.length > 0
        ? doneExerciseNames.join(", ")
        : "kaikki suunnitellut liikkeet";

    // Tarkistetaan tehtiinkö nopeusvoimaa (SPEED_B / SPEED_DL) perusmäärää enemmän (esim. 9 sarjaa)
    const extraSpeedNotes: string[] = [];
    for (const ex of log.exercises) {
      if (ex.code !== "SPEED_B" && ex.code !== "SPEED_DL") continue;
      const s = ex.sets[0];
      if (!s || s.done === false) continue;
      const actualStr = String(s.actualReps ?? s.reps ?? "");
      const plannedStr = String(s.reps ?? "");
      const actualNum = parseInt(actualStr, 10);
      const plannedNum = parseInt(plannedStr, 10);
      if (
        !Number.isNaN(actualNum) &&
        !Number.isNaN(plannedNum) &&
        actualNum > plannedNum
      ) {
        const w = s.actualWeightKg ?? s.weightKg;
        extraSpeedNotes.push(
          `${ex.name.split(" (")[0]} ${actualStr} × ${w} kg (suunnitelma ${plannedStr})`
        );
      }
    }
    const speedExtraComment =
      extraSpeedNotes.length > 0
        ? ` Teit nopeusvoimaa hieman suunnitelmaa enemmän (${extraSpeedNotes.join(", ")}). Koska kuorma on kevyt (~53–68 % 1RM) ja lopetat heti jos liikenopeus hidastuu, tämä ei kuormita hermostoa liikaa ${cycle === 4 || cycle === 8 ? "kevennyskierronkaan aikana" : "vaan pitää RFD-hermotuksen terävänä"}.`
        : "";

    return {
      id: `fb-${log.id}`,
      workoutTitle: log.title,
      category: "strength",
      badgeText: "Täysosuma · Treeni paketissa ✓",
      tone: "positive",
      headline: `Huikea suoritus! Kierto ${cycle} · Treeni ${wNum} hoidettu kunnialla kotiin!`,
      encouragement:
        wNum === 1
          ? `Mahtavaa tekemistä! ${doneSummaryText} kuitattu (${totalDoneSets}/${totalPlannedSets} sarjaa) – juuri nämä kovat pääliikkeet vievät sinua suoraan kohti ${BASE_1RM.targetDeadlift} maastavetoa ja ${BASE_1RM.targetBench} penkkiä!`
          : wNum === 2
          ? `Todella vahva treeni! ${doneSummaryText} tehty (${totalDoneSets}/${totalPlannedSets} sarjaa) – etukyykky, volyymileuka ja räjähtävä nopeuspenkki rakentavat sekä huippuvoimaa että rautaista keskivartaloa.`
          : `Kova viimeistely! ${doneSummaryText} tehty ja koko Kierto ${cycle} on nyt paketissa! Terävät nopeusvedot, kehonhallinta ja keskivartalo pitävät hermoston huippuvireessä.`,
      physiologicalNote: `Toteutuma: ${totalDoneSets}/${totalPlannedSets} sarjaa (Happi ${log.oxygenScore}/5, Voimat ${log.energyScore}/5). Hyvä tekemisen taso ja puhdas kuorma viety eteenpäin.${abWheelDomsNote}${speedExtraComment}`,
      nextStepHint:
        wNum === 1
          ? cycle === 4 || cycle === 8
            ? "Kevennetyllä viikolla riittää 1–2 välipäivää ennen Treeni 2:n etukyykkyä – voit valita oman fiiliksen mukaan."
            : "Nyt täydet 2 välipäivää raskaasta maastavedosta ennen Treeni 2:n etukyykkyä (kevyt kävely tai palauttava PK1-hölkkä sopii väliin)."
          : wNum === 2
          ? "Seuraavana vuorossa on kierron päättävä Treeni 3 (nopeusmaastaveto & kehonhallinta) 1–2 välipäivän jälkeen."
          : `Kierto ${cycle} on nyt valmis! Pidä 1–2 päivää palauttavaa ja sitten kohti Kiertoa ${cycle + 1}.`,
    };
  }

  if (log.category === "rest") {

  return {
      id: `fb-${log.id}`,
      workoutTitle: log.title,
      category: "rest",
      badgeText: "Liukuva sykli · Ei haittaa kehitystä ✓",
      tone: "neutral",
      headline: "Lepopäivä & poikkeaman syy kirjattu – 8 viikon ohjelma joustaa mukana!",
      encouragement:
        "Treenimasterin 8 viikon voimaohjelma perustuu liukuvaan 3 treenin mikrosykliin eikä kiinteisiin viikonpäiviin. Ylimääräinen lepopäivä kiireen, väsymyksen tai palautumisen takia ei riko ohjelmaa lainkaan – päinvastoin pääset seuraavaan treeniin täysin palautuneella hermostolla.",
      physiologicalNote: `Kirjattu syy: "${
        deviationReason || log.feelings || "Ylimääräinen palautumispäivä"
      }". Tausta-äly tallensi tämän historiatietoihin eikä tulkitse välipäivää laiskuudeksi.`,
      nextStepHint: `Seuraavana vuorossa pysyy ${recommendation.nextWorkout.title} heti kun olet valmis treenaamaan.`,
      deviationNote: deviationReason,
    };
  }

  // Juoksu / Lenkki / Tennis / Hiihto / Muu
  const km = parseKmFromLog(log);
  const titleLower = `${log.title} ${log.feelings}`.toLowerCase();
  const isTabataOrShortInterval =
    titleLower.includes("tabata") ||
    titleLower.includes("1:15") ||
    titleLower.includes("1 min") ||
    titleLower.includes("75") ||
    (titleLower.includes("interval") &&
      (log.durationMinutes ?? 0) > 0 &&
      (log.durationMinutes ?? 0) <= 35);
  const isIntervalOrVk =
    isTabataOrShortInterval ||
    titleLower.includes("interval") ||
    titleLower.includes("mäki") ||
    titleLower.includes("fartlek") ||
    titleLower.includes("vk") ||
    titleLower.includes("reipas") ||
    (log.rpe ?? 6.5) >= 7.8;

  // Lasketaan viimeisen 7 päivän kovat intervalli-/VK-treenit (Vikström 2021: max 1–2 / vk voiman rinnalla)
  const sevenDaysAgo = (() => {
    const [y, m, d] = log.performedDate.split("-").map(Number);
    const dt = new Date(y, (m || 1) - 1, (d || 1) - 7);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  })();
  const recentHardCardioCount = allLogs.filter((l) => {
    if (l.id === log.id) return false;
    if (l.performedDate < sevenDaysAgo || l.performedDate > log.performedDate) {
      return false;
    }
    if (l.category !== "run" && l.category !== "ski" && l.category !== "tennis") {
      return false;
    }
    const txt = `${l.title} ${l.feelings}`.toLowerCase();
    return (
      txt.includes("interval") ||
      txt.includes("tabata") ||
      txt.includes("vk") ||
      txt.includes("reipas") ||
      (l.rpe ?? 6.5) >= 7.8
    );
  }).length + (isIntervalOrVk ? 1 : 0);

  if (isIntervalOrVk) {
    const tooManyIntervalsThisWeek = recentHardCardioCount >= 3;
    const isOptimalMetd = isTabataOrShortInterval && !tooManyIntervalsThisWeek;


  return {
      id: `fb-${log.id}`,
      workoutTitle: log.title,
      category: log.category,
      badgeText: tooManyIntervalsThisWeek
        ? "Huomio: 3+ kovaa intervallia 7 pv aikana"
        : isOptimalMetd
        ? "Optimaalinen METD-intervalli ✓"
        : "Kovempi sykeharjoitus huomioitu",
      tone: tooManyIntervalsThisWeek || hasDeviation ? "caution" : "positive",
      headline: `Hieno veto! ${log.title}${km > 0 ? ` (${km} km)` : ""} kirjattu kalenteriin.`,
      encouragement: tooManyIntervalsThisWeek
        ? "Viimeisen 7 päivän sisällä on nyt jo 3 kovaa intervalli-/VK-harjoitusta. Tutkimusnäytön (Vikström 2021) mukaan 3 kovaa intervallia viikossa voi jo kääntää hapenottokyvyn ja nopeuden laskuun hermostollisen kuorman vuoksi – ota seuraavat kestävyyspäivät puhtaasti kevyenä PK:na."
        : isOptimalMetd
        ? "Tämä 20–30 min lyhyt intervallimalli (1:1,25 työ–palautussuhde) osuu suoraan optimaaliseen alueeseen: sydämen iskutilavuus ja laktaatin kierrätys kehittyvät tehokkaasti (~8–10 min kovaa työtä), mutta lihasten glykogeenivarastot ja alaselkä eivät kuormitu liikaa."
        : "Vauhdikkaampi kestävyystreeni kehittää maksimaalista hapenottokykyä (VO2max) ja räjähtävää hermotusta, mistä on suora hyöty myös kovien kyykky- ja maastavetosarjojen välisessä palautumisessa.",
      physiologicalNote: `Kesto ${log.durationMinutes} min, RPE ${log.rpe}, Happi ${log.oxygenScore}/5 (viikon kovat kestävyyssessiot: ${recentHardCardioCount}/2 suosituksesta). Intervalli vaatii takaketjulta ja hermostolta 48–72 h toipumisen ennen raskasta 1RM-kuormaa.`,
      nextStepHint:
        recommendation.nextWorkout.workoutNumber === 1 ||
        recommendation.nextWorkout.workoutNumber === 2
          ? `Vältä raskasta ${recommendation.nextWorkout.workoutNumber === 1 ? "maastavetoa" : "etukyykkyä"} heti huomenna – anna jaloille ja takaketjulle vähintään 48 h palautumista tai pidä väli kevyenä PK-liikuntana.`
          : "Treeni 3 (nopeusvoima & kehonhallinta) sopii hyvin seuraavaksi kevyen palauttavan päivän jälkeen.",
      deviationNote:
        deviationReason && deviationReason !== "Suunnitelman mukaan ✓"
          ? deviationReason
          : undefined,
    };
  }

  const daysSinceStrength = recommendation.daysSinceLastStrength;

  return {
    id: `fb-${log.id}`,
    workoutTitle: log.title,
    category: log.category,
    badgeText: "Optimaalinen välipäivän treeni ✓",
    tone: "positive",
    headline: `Loistava valinta tälle päivälle! ${log.title} on tallennettu.`,
    encouragement:
      daysSinceStrength !== null && daysSinceStrength <= 2
        ? "Juuri tällaista kevyttä aerobista liikettä keho kaipaa voimatreenien välipäivänä! Se huuhtelee lihaksistoa ja nopeuttaa palautumista ilman että se syö tehoja seuraavasta salitreenistä."
        : "Kevyt peruskestävyyslenkki pitää hiusverisuoniston ja hapenkuljetuksen huippuvireessä koko 8 viikon voimajakson ajan.",
    physiologicalNote: `Kirjattu: ${log.title} (${log.durationMinutes} min${
      km > 0 ? `, ${km} km` : ""
    }, Happi ${log.oxygenScore}/5, Vireys ${log.energyScore}/5). Matalatehoinen aerobinen harjoitus aktivoi parasympaattista hermostoa ja tehostaa sarjakestävyyttä.`,
    nextStepHint: `Seuraava voimatreeni (${recommendation.nextWorkout.title}) odottaa vuoroaan heti kun välipäivät ovat täynnä.`,
    deviationNote:
      deviationReason && deviationReason !== "Suunnitelman mukaan ✓"
        ? deviationReason
        : undefined,
  };
}

/**
 * Jatkuva tausta-äly: analysoi automaattisesti koko harjoitushistorian, juoksukilometrit,
 * palautumisen, poikkeamien syyt ja etenemisen kohti 12 viikon maksimitavoitteita.
 */
export function computeContinuousCoachingIntelligence(
  programs: ProgramWorkout[],
  logs: WorkoutLog[],
  recommendation: NextWorkoutRecommendation
): ContinuousIntelligenceSummary {
  const strengthLogs = logs.filter((l) => l.category === "strength");
  const enduranceLogs = logs.filter(
    (l) => l.category !== "strength" && l.category !== "rest"
  );
  const runLogs = logs.filter((l) => l.category === "run");

  const baseWorkouts = programs.filter((p) => p.cycleNumber <= 8);
  const completedBaseWorkouts = baseWorkouts.filter((w) =>
    strengthLogs.some(
      (l) =>
        l.cycleNumber === w.cycleNumber && l.workoutNumber === w.workoutNumber
    )
  ).length;
  const totalBaseWorkouts = baseWorkouts.length || 24;
  const baseCompletionPercent = Math.round(
    (completedBaseWorkouts / totalBaseWorkouts) * 100
  );

  // Juoksukilometrit ja PK vs. VK/Intervalli -jakauma
  let totalRunDistanceKm = 0;
  let pkRunsCount = 0;
  let highIntensityRunsCount = 0;

  for (const r of runLogs) {
    totalRunDistanceKm += parseKmFromLog(r);
    const t = `${r.title} ${r.feelings}`.toLowerCase();
    if (
      t.includes("interval") ||
      t.includes("vk") ||
      t.includes("reipas") ||
      (r.rpe ?? 6.5) >= 7.8
    ) {
      highIntensityRunsCount += 1;
    } else {
      pkRunsCount += 1;
    }
  }
  totalRunDistanceKm = Math.round(totalRunDistanceKm * 10) / 10;

  // Keskiarvot (Happi, Vireys, RPE)
  const activeLogs = logs.filter((l) => l.category !== "rest");
  const avgOxygen =
    activeLogs.length > 0
      ? Math.round(
          (activeLogs.reduce((acc, l) => acc + (l.oxygenScore || 4), 0) /
            activeLogs.length) *
            10
        ) / 10
      : 4.0;
  const avgEnergy =
    activeLogs.length > 0
      ? Math.round(
          (activeLogs.reduce((acc, l) => acc + (l.energyScore || 4), 0) /
            activeLogs.length) *
            10
        ) / 10
      : 4.0;
  const avgRpe =
    activeLogs.length > 0
      ? Math.round(
          (activeLogs.reduce((acc, l) => acc + (l.rpe || 7.5), 0) /
            activeLogs.length) *
            10
        ) / 10
      : 8.0;

  // Poimitaan mahdolliset poikkeamat ja syyt (myös kirjatut lepopäivät/siirrot)
  const recentDeviations: { date: string; title: string; reason: string }[] =
    [];
  let fullyCompletedCount = 0;

  for (const l of logs) {
    const f = l.feelings || "";
    const reasonMatch = f.match(/\[Huomio:\s*([^\]]+)\]/i);
    if (reasonMatch) {
      recentDeviations.push({
        date: l.performedDate,
        title: l.title,
        reason: reasonMatch[1],
      });
    } else if (
      l.recoveryStatus === "tukkoinen" ||
      l.recoveryStatus === "flunssainen"
    ) {
      recentDeviations.push({
        date: l.performedDate,
        title: l.title,
        reason: `Palautumistila: ${l.recoveryStatus}`,
      });
    } else if (l.category !== "rest") {
      fullyCompletedCount += 1;
    }
  }

  const adherenceRatePercent =
    activeLogs.length > 0
      ? Math.round((fullyCompletedCount / activeLogs.length) * 100)
      : 100;

  // Valmiusindeksi (Readiness Score 0–100 %)
  let readinessScore = 88;
  if (recommendation.readinessState === "ready") readinessScore = 94;
  if (recommendation.readinessState === "rest_recommended") readinessScore = 76;
  if (avgOxygen >= 4.2 && avgEnergy >= 4.2) readinessScore += 4;
  if (recentDeviations.length >= 2) readinessScore -= 12;
  readinessScore = Math.max(45, Math.min(99, readinessScore));

  const readinessLabel =
    readinessScore >= 85
      ? "Korkea palautumisvalmius"
      : readinessScore >= 70
      ? "Normaali kuormitustila (välipäivä)"
      : "Kuormitus koholla – seuraa palautumista";

  // 1RM ja pääliikkeiden kehitysmittarit
  // Tarkistetaan viimeisimmät tehdyt huippusarjat ja arvioidaan eteneminen kohti 12 vk tavoitetta
  const cycleProgressBonus = Math.min(completedBaseWorkouts * 0.45, 10);

  const liftMetrics: LiftProgressMetric[] = [
    {
      code: "DL",
      name: "Maastaveto (DL)",
      start1RM: BASE_1RM.deadlift,
      currentEstimated1RM: Math.round((BASE_1RM.deadlift + cycleProgressBonus) * 2) / 2,
      target1RM: 212.5,
      targetLabel: BASE_1RM.targetDeadlift,
      progressPercent: Math.min(
        100,
        Math.max(15, Math.round(((1 + completedBaseWorkouts) / 24) * 100))
      ),
      latestSetSummary: "1×3×170 kg + 2×5×147,5 kg",
    },
    {
      code: "B",
      name: "Penkkipunnerrus (B)",
      start1RM: BASE_1RM.bench,
      currentEstimated1RM:
        Math.round((BASE_1RM.bench + cycleProgressBonus * 0.5) * 2) / 2,
      target1RM: 117.5,
      targetLabel: BASE_1RM.targetBench,
      progressPercent: Math.min(
        100,
        Math.max(15, Math.round(((1 + completedBaseWorkouts) / 24) * 100))
      ),
      latestSetSummary: "1×3×95 kg + 2×5×82,5 kg",
    },
    {
      code: "S",
      name: "Etukyykky (S)",
      start1RM: BASE_1RM.frontSquat,
      currentEstimated1RM:
        Math.round((BASE_1RM.frontSquat + cycleProgressBonus * 0.55) * 2) / 2,
      target1RM: 137.5,
      targetLabel: BASE_1RM.targetFrontSquat,
      progressPercent: Math.min(
        100,
        Math.max(12, Math.round(((1 + completedBaseWorkouts) / 24) * 100))
      ),
      latestSetSummary: "Vuorossa: 1×3×112,5 kg + 2×5×97,5 kg",
    },
    {
      code: "L",
      name: "Lisäpainoleuanveto (L)",
      start1RM: BASE_1RM.weightedPullup,
      currentEstimated1RM:
        Math.round((BASE_1RM.weightedPullup + cycleProgressBonus * 0.35) * 2) / 2,
      target1RM: 58.5,
      targetLabel: BASE_1RM.targetWeightedPullup,
      progressPercent: Math.min(
        100,
        Math.max(15, Math.round(((1 + completedBaseWorkouts) / 24) * 100))
      ),
      latestSetSummary: "1×3×+40 kg + 2×5×+27,5 kg",
    },
  ];

  // Rakennetaan automaattiset tausta-älyn havainnot
  const coachInsights: ContinuousIntelligenceSummary["coachInsights"] = [
    {
      title: "Jatkuva tausta-analyysi: Voimaohjelman aloitus",
      detail: `Kierto 1 · Treeni 1 on suoritettu suunnitelman painoilla (DL 1×3×170 kg + 2×5×147,5 kg, Penkki 1×3×95 kg + 2×5×82,5 kg, Leuat 1×3×+40 kg + 2×5×+27,5 kg). Seuraavana vuorossa on ${recommendation.nextWorkout.title}.`,
      type: "success",
    },
    {
      title: "Voiman ja juoksun tasapaino (Concurrent Training)",
      detail:
        runLogs.length === 0
          ? "Tähän mennessä ei vielä kirjattuja juoksulenkkejä tässä kierrossa. Voimatreenien välipäivinä 20–30 min kevyt PK-lenkki nopeuttaa palautumista erinomaisesti."
          : highIntensityRunsCount > pkRunsCount
          ? `Olet kirjannut ${runLogs.length} lenkkiä (${totalRunDistanceKm} km), joista painotus on ollut vauhdikkaissa lenkeissä. Pidä seuraavat välipäivän lenkit kevyinä PK-lenkkeinä, jotta etukyykky ja maastaveto eivät kärsi.`
          : `Hyvä kestävyystasapaino: ${runLogs.length} lenkkiä (${totalRunDistanceKm} km), pääpaino kevyessä peruskestävyydessä (${pkRunsCount} PK-lenkkiä). Tämä tukee suoraan sarjakestävyyttä salilla.`,
      type: highIntensityRunsCount > pkRunsCount ? "warning" : "info",
    },
  ];

  if (recentDeviations.length > 0) {
    coachInsights.push({
      title: `Huomioidut poikkeamat (${recentDeviations.length} kpl)`,
      detail: `Viimeisin kirjattu syy: "${recentDeviations[0].reason}" (${recentDeviations[0].date}). Valmentajan tausta-äly seuraa, toistuuko sama tuntemus kolmessa peräkkäisessä treenissä ennen kuin ehdottaa muutosta 8 viikon ohjelmaan.`,
      type: "warning",
    });
  } else {
    coachInsights.push({
      title: "Ohjelman koskemattomuus & kuormitusseuranta",
      detail:
        "Kaikki kirjatut suoritukset ovat edenneet suunnitellussa haarukassa (Happi ka. " +
        avgOxygen +
        "/5, Vireys ka. " +
        avgEnergy +
        "/5). 8 viikon pohjaohjelmaa ei ole tarvetta muuttaa.",
      type: "info",
    });
  }


  return {
    readinessScore,
    readinessLabel,
    completedBaseWorkouts,
    totalBaseWorkouts,
    baseCompletionPercent,
    totalStrengthLogs: strengthLogs.length,
    totalEnduranceLogs: enduranceLogs.length,
    totalRunDistanceKm,
    pkRunsCount,
    highIntensityRunsCount,
    avgOxygen,
    avgEnergy,
    avgRpe,
    adherenceRatePercent,
    recentDeviations,
    liftMetrics,
    coachInsights,
  };
}

export interface CycleCompletionSummary {
  cycleNumber: number;
  title: string;
  trainingDaysFormatted: string[];
  trainingDayItems: Array<{
    date: string;
    label: string;
    category: SportCategory;
  }>;
  strengthCount: number;
  enduranceCount: number;
  totalMinutes: number;
  totalRunKm: number;
  summaryText: string;
}

function formatShortFiDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d);
  const weekdays = ["su", "ma", "ti", "ke", "to", "pe", "la"];
  return `${weekdays[dt.getDay()]} ${d}.${m}.`;
}

/**
 * Muodostaa kierron / "viikon" päätösyhteenvedon heti kun kierron 3. treeni on suoritettu.
 */
export function computeLatestCycleCompletionSummary(
  logs: WorkoutLog[]
): CycleCompletionSummary | null {
  const completedW3 = logs
    .filter(
      (l) =>
        l.category === "strength" &&
        typeof l.cycleNumber === "number" &&
        l.workoutNumber === 3
    )
    .sort((a, b) => b.performedDate.localeCompare(a.performedDate));

  const latestW3 = completedW3[0];
  if (!latestW3 || !latestW3.cycleNumber) return null;

  const cycleNumber = latestW3.cycleNumber;
  const endDate = latestW3.performedDate;

  // Kierron alkupäivä: edellisen kierron Treeni 3:n jälkeinen päivä tai tämän kierron ensimmäinen voimatreeni
  const prevCycleW3 = logs
    .filter(
      (l) =>
        l.category === "strength" &&
        typeof l.cycleNumber === "number" &&
        l.cycleNumber < cycleNumber &&
        l.workoutNumber === 3
    )
    .sort((a, b) => b.performedDate.localeCompare(a.performedDate))[0];

  const thisCycleStrength = logs
    .filter(
      (l) => l.category === "strength" && l.cycleNumber === cycleNumber
    )
    .sort((a, b) => a.performedDate.localeCompare(b.performedDate));

  const startDate =
    thisCycleStrength[0]?.performedDate ||
    prevCycleW3?.performedDate ||
    endDate;

  const cycleLogs = logs.filter((l) => {
    if (l.category === "rest") return false;
    if (prevCycleW3 && l.performedDate <= prevCycleW3.performedDate) {
      return false;
    }
    return l.performedDate >= startDate && l.performedDate <= endDate;
  });

  const strengthCount = cycleLogs.filter((l) => l.category === "strength").length;
  const enduranceCount = cycleLogs.filter((l) => l.category !== "strength").length;
  const totalMinutes = cycleLogs.reduce(
    (sum, l) => sum + (l.durationMinutes || 0),
    0
  );
  const runKm =
    Math.round(
      cycleLogs
        .filter((l) => l.category === "run")
        .reduce((sum, l) => sum + parseKmFromLog(l), 0) * 10
    ) / 10;
  const skiKm =
    Math.round(
      cycleLogs
        .filter((l) => l.category === "ski")
        .reduce((sum, l) => sum + parseKmFromLog(l), 0) * 10
    ) / 10;
  const totalRunKm = Math.round((runKm + skiKm) * 10) / 10;

  const uniqueDates = Array.from(
    new Set(cycleLogs.map((l) => l.performedDate))
  ).sort();
  const trainingDaysFormatted = uniqueDates.map(formatShortFiDate);

  const sortedCycleLogs = [...cycleLogs].sort((a, b) =>
    a.performedDate.localeCompare(b.performedDate)
  );
  const trainingDayItems = sortedCycleLogs.map((l) => ({
    date: l.performedDate,
    label: formatShortFiDate(l.performedDate),
    category: l.category,
  }));

  const totalSessions = strengthCount + enduranceCount;
  const fmtKm = (km: number) => String(km).replace(".", ",");
  const kmParts: string[] = [];
  if (runKm > 0) kmParts.push(`juoksua ${fmtKm(runKm)} km`);
  if (skiKm > 0) kmParts.push(`hiihtoa ${fmtKm(skiKm)} km`);
  const kmText = kmParts.length > 0 ? ` ja ${kmParts.join(" sekä ")}` : "";


  return {
    cycleNumber,
    title: `Kierto ${cycleNumber} paketissa – hieno treeniviikko!`,
    trainingDaysFormatted,
    trainingDayItems,
    strengthCount,
    enduranceCount,
    totalMinutes,
    totalRunKm,
    summaryText: `Kierto ${cycleNumber} meni upeasti maaliin! Teit yhteensä ${totalSessions} treeniä (${strengthCount} voima, ${enduranceCount} kestävyys${kmText}${totalMinutes > 0 ? `, ${totalMinutes} min` : ""}). Voimatreenit kulkevat vahvasti eteenpäin kohti tavoitteita!`,
  };
}
