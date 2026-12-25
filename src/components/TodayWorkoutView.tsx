"use client";

import {
  computeLatestCycleCompletionSummary,
  generateInstantWorkoutFeedback,
  InstantCoachFeedback,
} from "@/lib/coachIntelligence";
import { NextWorkoutRecommendation } from "@/lib/storage";
import { SPORT_CATEGORIES } from "@/lib/programData";
import {
  applyDistanceKmToTitleAndFeelings,
  cleanSpokenToSelkosuomi,
  extractDistanceKmFromLog,
  parseSpokenFeelingsToSelkosuomi,
} from "@/lib/workoutParser";
import {
  ExercisePlan,
  ProgramWorkout,
  RecoveryStatus,
  SportCategory,
  WorkoutLog,
} from "@/lib/types";
import {
  Activity,
  Award,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Dumbbell,
  Edit3,
  Footprints,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { SportCharacterAvatar } from "./SportCharacterAvatar";
import { VoiceInputButton } from "./VoiceInputButton";
import { WorkoutLogEditor } from "./WorkoutLogEditor";

const TODAY_DRAFT_STORAGE_KEY = "treenimaster_today_draft_v1";

interface TodayWorkoutDraft {
  dateISO: string;
  workoutId: string;
  sessionExercises: ExercisePlan[];
  feelings: string;
  oxygenScore: number | null;
  energyScore: number | null;
  recoveryStatus: RecoveryStatus;
  durationMinutes: string;
  deviationReason: string;
}

const STRENGTH_DEVIATION_CHIPS = [
  "Suunnitelman mukaan ✓",
  "Yksi sarja jäi vajaaksi / hilkulla",
  "Painoi / hieman tukkoinen",
  "Alaselkä / nivelet varovasti",
  "Aikapula – tiivistetty treeni",
  "Huonot unet / palautuminen vajaa",
];

const SKIP_DAY_REASONS = [
  "Työkiireet / aikapula",
  "Väsymys / huonot unet",
  "Alaselkä tai jalat vielä palautumassa",
  "Flunssainen olo / nuha",
  "Suunniteltu lepopäivä",
];

interface TodayWorkoutViewProps {
  todayISO: string;
  logs: WorkoutLog[];
  recommendation: NextWorkoutRecommendation;
  programs: ProgramWorkout[];
  activeWorkoutId: string;
  instantFeedback: InstantCoachFeedback | null;
  onDismissFeedback: () => void;
  onSelectWorkoutId: (id: string) => void;
  onSaveStrengthLog: (
    log: WorkoutLog,
    askCoachAfter: boolean,
    deviationReason?: string
  ) => void;
  onDeleteLog?: (logId: string) => void;
  onOpenOtherWorkoutModal: () => void;
  onNavigateToProgram: () => void;
}

function formatFinnishShortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const weekday = new Intl.DateTimeFormat("fi-FI", {
    weekday: "long",
  }).format(dt);
  const capitalized = weekday.charAt(0).toUpperCase() + weekday.slice(1);
  return `${capitalized} ${d}.${m}.`;
}

export function TodayWorkoutView({
  todayISO,
  logs,
  recommendation,
  programs,
  activeWorkoutId,
  instantFeedback,
  onDismissFeedback,
  onSelectWorkoutId,
  onSaveStrengthLog,
  onDeleteLog,
  onOpenOtherWorkoutModal,
  onNavigateToProgram,
}: TodayWorkoutViewProps) {
  const baseWorkout =
    programs.find((p) => p.id === activeWorkoutId) ||
    recommendation.nextWorkout;

  const todaysLogs = logs.filter((l) => l.performedDate === todayISO);

  const [sessionExercises, setSessionExercises] = useState<ExercisePlan[]>([]);
  const sessionExercisesRef = useRef<ExercisePlan[]>(sessionExercises);
  sessionExercisesRef.current = sessionExercises;
  const [editingExerciseId, setEditingExerciseId] = useState<string | null>(
    null
  );
  const [feelings, setFeelings] = useState("");
  const feelingsRef = useRef(feelings);
  feelingsRef.current = feelings;
  const [savingWorkout, setSavingWorkout] = useState(false);
  const [deviationReason, setDeviationReason] = useState<string>("");
  const [oxygenScore, setOxygenScore] = useState<number | null>(null);
  const [energyScore, setEnergyScore] = useState<number | null>(null);
  const [recoveryStatus, setRecoveryStatus] =
    useState<RecoveryStatus>("normaali");
  const [durationMinutes, setDurationMinutes] = useState<string>("");
  const [justSavedToast, setJustSavedToast] = useState<string | null>(null);
  const [showSkipReasonBox, setShowSkipReasonBox] = useState<boolean>(false);
  const [skipReasonText, setSkipReasonText] = useState<string>(
    "Työkiireet / aikapula"
  );
  const [selkosuomiPolishing, setSelkosuomiPolishing] =
    useState<boolean>(false);
  const [selkosuomiBadge, setSelkosuomiBadge] = useState<string | null>(null);
  const [adjustingPlanVoice, setAdjustingPlanVoice] = useState<boolean>(false);
  const [voicePlanNotice, setVoicePlanNotice] = useState<string | null>(null);
  const [voicePlanUndoSnapshot, setVoicePlanUndoSnapshot] = useState<{
    exercises: ExercisePlan[];
    feelings: string;
  } | null>(null);
  const [confirmResetDraft, setConfirmResetDraft] = useState<boolean>(false);
  const draftHydratedForRef = useRef<string | null>(null);

  // Päivän kirjatun suorituksen muokkaustila
  const [editingLoggedId, setEditingLoggedId] = useState<string | null>(null);
  const [inspectingFeedback, setInspectingFeedback] =
    useState<InstantCoachFeedback | null>(null);
  const displayedFeedback = instantFeedback ?? inspectingFeedback;
  const [showWorkoutDetails, setShowWorkoutDetails] = useState<boolean>(false);
  const [showUpcomingWorkout, setShowUpcomingWorkout] =
    useState<boolean>(false);
  const [dismissedCycles, setDismissedCycles] = useState<number[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem(
        "treenimaster_dismissed_cycle_summaries_v1"
      );
      return raw ? (JSON.parse(raw) as number[]) : [];
    } catch {
      return [];
    }
  });

  const [dismissedIncompleteIds, setDismissedIncompleteIds] = useState<
    string[]
  >(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem(
        "treenimaster_dismissed_incomplete_logs_v1"
      );
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [completingLogId, setCompletingLogId] = useState<string | null>(null);
  const [incompleteEdits, setIncompleteEdits] = useState<
    Record<string, { reps: string; weightKg: string; useRings?: boolean }>
  >({});
  const [skiDistanceInputs, setSkiDistanceInputs] = useState<
    Record<string, string>
  >({});

  // Etsi hiihtotreenit, joilta puuttuu todellinen GPS-matka (pysyy päänäytöllä kunnes käyttäjä antaa matkan)
  const pendingSkiDistanceLogs = useMemo(() => {
    const [y, m, d] = todayISO.split("-").map(Number);
    const cutoff = new Date(y, (m || 1) - 1, (d || 1) - 14);
    const cutoffISO = `${cutoff.getFullYear()}-${String(
      cutoff.getMonth() + 1
    ).padStart(2, "0")}-${String(cutoff.getDate()).padStart(2, "0")}`;

    return [...logs]
      .filter(
        (l) =>
          l.category === "ski" &&
          l.performedDate >= cutoffISO &&
          l.performedDate <= todayISO &&
          extractDistanceKmFromLog(l) === null
      )
      .sort((a, b) => b.performedDate.localeCompare(a.performedDate));
  }, [logs, todayISO]);

  const handleSaveSkiDistance = (log: WorkoutLog) => {
    const raw = (skiDistanceInputs[log.id] || "").trim().replace(",", ".");
    const num = Number.parseFloat(raw);
    if (!Number.isFinite(num) || num <= 0 || num > 300) {
      return;
    }
    const formattedKm = String(Math.round(num * 100) / 100).replace(".", ",");
    const updated = applyDistanceKmToTitleAndFeelings(
      log.title,
      log.feelings || "",
      formattedKm
    );
    const updatedLog: WorkoutLog = {
      ...log,
      title: updated.title,
      feelings: updated.feelings,
    };
    onSaveStrengthLog(updatedLog, false);
    setSkiDistanceInputs((prev) => {
      const next = { ...prev };
      delete next[log.id];
      return next;
    });
    setJustSavedToast(
      `Hiihtomatka tallennettu (${formattedKm} km · ${formatFinnishShortDate(
        log.performedDate
      )})!`
    );
    window.setTimeout(() => setJustSavedToast(null), 4500);
  };

  const dismissIncompleteLog = (logId: string) => {
    setDismissedIncompleteIds((prev) => {
      const next = prev.includes(logId) ? prev : [...prev, logId];
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(
            "treenimaster_dismissed_incomplete_logs_v1",
            JSON.stringify(next)
          );
        } catch {
          // ignore
        }
      }
      return next;
    });
    if (completingLogId === logId) {
      setCompletingLogId(null);
      setIncompleteEdits({});
    }
  };

  // Etsi tuorein voimatreeni (7 pv sisällä), jossa on vielä tekemättömiä ei-valinnaisia sarjoja
  const pendingIncompleteLog = useMemo(() => {
    const [y, m, d] = todayISO.split("-").map(Number);
    const cutoff = new Date(y, (m || 1) - 1, (d || 1) - 7);
    const cutoffISO = `${cutoff.getFullYear()}-${String(
      cutoff.getMonth() + 1
    ).padStart(2, "0")}-${String(cutoff.getDate()).padStart(2, "0")}`;

    const sorted = [...logs]
      .filter(
        (l) =>
          l.category === "strength" &&
          l.performedDate >= cutoffISO &&
          l.performedDate <= todayISO &&
          !dismissedIncompleteIds.includes(l.id)
      )
      .sort((a, b) => b.performedDate.localeCompare(a.performedDate));

    return (
      sorted.find((l) =>
        l.exercises.some(
          (ex) =>
            !ex.id.includes("human-flag") &&
            ex.sets.some(
              (s) =>
                s.done === false && (s.actualReps || s.reps) !== "Valinnainen"
            )
        )
      ) || null
    );
  }, [logs, todayISO, dismissedIncompleteIds]);

  const handleCompletePendingSets = (log: WorkoutLog) => {
    const completedNames: string[] = [];
    const updatedExercises = log.exercises.map((ex) => {
      if (ex.id.includes("human-flag")) return ex;
      const isPullUp =
        ex.code === "L" || ex.code === "VOL_L" || /leuanveto/i.test(ex.name);
      let exHadUndone = false;
      let exUsedRings = false;
      const nextSets = ex.sets.map((s) => {
        if (s.done !== false || (s.actualReps || s.reps) === "Valinnainen") {
          return s;
        }
        exHadUndone = true;
        const edit = incompleteEdits[s.id];
        const nextReps = edit?.reps?.trim() || s.actualReps || s.reps;
        const nextWeight =
          edit?.weightKg?.trim() || s.actualWeightKg || s.weightKg;
        const useRings = isPullUp ? edit?.useRings ?? true : false;
        if (useRings) exUsedRings = true;
        const existingNotes = (s.notes || "")
          .replace(/\s*·?\s*renkailla\s*/gi, "")
          .trim();
        const nextNotes = useRings
          ? existingNotes
            ? `${existingNotes} · Renkailla`
            : "Renkailla"
          : existingNotes || undefined;
        return {
          ...s,
          done: true,
          actualReps: nextReps,
          actualWeightKg: nextWeight,
          notes: nextNotes,
        };
      });
      if (exHadUndone) {
        const baseName = ex.name.split(" (")[0];
        completedNames.push(exUsedRings ? `${baseName} (renkailla)` : baseName);
      }
      return { ...ex, sets: nextSets };
    });

    const isLaterDay = log.performedDate !== todayISO;
    const [, mm, dd] = todayISO.split("-").map(Number);
    const completionNote =
      completedNames.length > 0
        ? isLaterDay
          ? `[Täydennetty ${dd}.${mm}.: ${completedNames.join(", ")}]`
          : `[Täydennetty samana päivänä: ${completedNames.join(", ")}]`
        : "";

    const updatedLog: WorkoutLog = {
      ...log,
      exercises: updatedExercises,
      feelings: completionNote
        ? log.feelings?.trim()
          ? `${log.feelings.trim()} ${completionNote}`
          : completionNote
        : log.feelings,
    };

    onSaveStrengthLog(updatedLog, false);
    setCompletingLogId(null);
    setIncompleteEdits({});
    setJustSavedToast(
      `Täydennys tallennettu treeniin ${log.title} (${completedNames.join(", ")})!`
    );
    window.setTimeout(() => setJustSavedToast(null), 5000);
  };

  const cycleSummary = useMemo(
    () => computeLatestCycleCompletionSummary(logs),
    [logs]
  );

  const dismissCycleSummary = (cycleNumber: number) => {
    setDismissedCycles((prev) => {
      const next = prev.includes(cycleNumber) ? prev : [...prev, cycleNumber];
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(
            "treenimaster_dismissed_cycle_summaries_v1",
            JSON.stringify(next)
          );
        } catch {
          // ignore
        }
      }
      return next;
    });
  };
  const feedbackSectionRef = useRef<HTMLElement | null>(null);
  const exercisesSectionRef = useRef<HTMLElement | null>(null);
  const upcomingCardRef = useRef<HTMLElement | null>(null);
  // Alustetaan nykyisellä ID:llä, jotta sovelluksen avaus alkaa aina sivun yläosasta
  const lastScrolledFeedbackIdRef = useRef<string | null>(
    instantFeedback?.id ?? null
  );

  useEffect(() => {
    if (
      instantFeedback?.id &&
      instantFeedback.id !== lastScrolledFeedbackIdRef.current
    ) {
      lastScrolledFeedbackIdRef.current = instantFeedback.id;
      const timer = window.setTimeout(() => {
        feedbackSectionRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [instantFeedback?.id]);

  const handleVoiceFeelingsDictation = (rawSpeech: string) => {
    const currentText = feelingsRef.current.trim();
    const combinedRaw = currentText ? `${currentText} ${rawSpeech}` : rawSpeech;
    const localParsed = parseSpokenFeelingsToSelkosuomi(
      combinedRaw,
      "strength"
    );

    // Päivitetään heti selkosuomeksi
    feelingsRef.current = localParsed.selkosuomiText;
    setFeelings(localParsed.selkosuomiText);
    if (localParsed.recoveryStatus !== "normaali") {
      setRecoveryStatus(localParsed.recoveryStatus);
    }
    if (localParsed.suggestedDeviationChip !== "Suunnitelman mukaan ✓") {
      setDeviationReason(localParsed.suggestedDeviationChip);
    }
    setSelkosuomiBadge("Muotoiltu selkosuomeksi ✓");

    // Viimeistellään vielä taustalla tekoälyllä oikeinkirjoitus & yhdyssanat kuntoon
    setSelkosuomiPolishing(true);
    void fetch("/api/selkosuomi", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: combinedRaw, mode: "strength" }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.selkosuomiText) {
          feelingsRef.current = data.selkosuomiText;
          setFeelings(data.selkosuomiText);
          if (typeof data.oxygenScore === "number") {
            setOxygenScore(data.oxygenScore);
          }
          if (typeof data.energyScore === "number") {
            setEnergyScore(data.energyScore);
          }
        }
      })
      .catch(() => {
        // Pidetään välitön selkosuomi-muunnos
      })
      .finally(() => {
        setSelkosuomiPolishing(false);
      });
  };

  const handleVoiceSkipReasonDictation = (rawSpeech: string) => {
    const localParsed = parseSpokenFeelingsToSelkosuomi(rawSpeech, "skip");
    setSkipReasonText(localParsed.selkosuomiText);
  };

  const handleVoicePlanAdjustment = async (rawSpeech: string) => {
    const trimmed = rawSpeech.trim();
    if (!trimmed) return;

    const currentExercises = sessionExercisesRef.current;
    const currentFeelings = feelingsRef.current;
    setVoicePlanUndoSnapshot({
      exercises: currentExercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => ({ ...s })),
      })),
      feelings: currentFeelings,
    });
    setAdjustingPlanVoice(true);
    setVoicePlanNotice(null);

    try {
      const res = await fetch("/api/workout-plan-voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: trimmed,
          exercises: currentExercises.map((ex) => ({
            id: ex.id,
            name: ex.name,
            code: ex.code,
            setsCount: ex.sets.length,
            reps: ex.sets[0]?.actualReps ?? ex.sets[0]?.reps ?? "",
            weightKg:
              ex.sets[0]?.actualWeightKg ?? ex.sets[0]?.weightKg ?? "",
          })),
        }),
      });

      if (!res.ok) {
        // Fallback: tallennetaan ainakin muistiinpanoluonnokseen
        const nextFeelings = currentFeelings.trim()
          ? `${currentFeelings.trim()} ${trimmed}`
          : trimmed;
        feelingsRef.current = nextFeelings;
        setFeelings(nextFeelings);
        setVoicePlanNotice("Lisätty treenimuistiinpanoon.");
        return;
      }

      const data = await res.json();
      const noteText = String(data?.noteText || "").trim();
      const summary = String(data?.summary || "").trim();
      const adjustments = Array.isArray(data?.adjustments)
        ? (data.adjustments as Array<{
            exerciseId: string;
            exerciseName: string;
            newSetsCount?: number | null;
            newWeightKg?: string | null;
            newReps?: string | null;
            skipExercise?: boolean | null;
          }>)
        : [];

      if (noteText) {
        const nextFeelings = currentFeelings.trim()
          ? `${currentFeelings.trim()} ${noteText}`
          : noteText;
        feelingsRef.current = nextFeelings;
        setFeelings(nextFeelings);
      }

      if (adjustments.length > 0) {
        setSessionExercises((prev) =>
          prev
            .filter((ex) => {
              const adj = adjustments.find((a) => a.exerciseId === ex.id);
              if (adj?.skipExercise && ex.sets.every((s) => !s.done)) {
                return false;
              }
              return true;
            })
            .map((ex) => {
              const adj = adjustments.find((a) => a.exerciseId === ex.id);
              if (!adj || adj.skipExercise) return ex;

              let updatedSets = ex.sets.map((s) =>
                s.done
                  ? s
                  : {
                      ...s,
                      actualWeightKg:
                        adj.newWeightKg && adj.newWeightKg.trim()
                          ? adj.newWeightKg.trim()
                          : s.actualWeightKg,
                      actualReps:
                        adj.newReps && adj.newReps.trim()
                          ? adj.newReps.trim()
                          : s.actualReps,
                    }
              );

              if (
                typeof adj.newSetsCount === "number" &&
                adj.newSetsCount >= 1 &&
                adj.newSetsCount <= 12
              ) {
                const doneSets = updatedSets.filter((s) => s.done);
                const undoneSets = updatedSets.filter((s) => !s.done);
                const targetTotal = Math.max(doneSets.length, adj.newSetsCount);
                if (targetTotal < updatedSets.length) {
                  const keepUndone = Math.max(0, targetTotal - doneSets.length);
                  updatedSets = [
                    ...doneSets,
                    ...undoneSets.slice(0, keepUndone),
                  ];
                } else if (targetTotal > updatedSets.length) {
                  const template =
                    updatedSets[updatedSets.length - 1] ?? {
                      id: `${ex.id}-s`,
                      setNumber: 1,
                      reps: adj.newReps?.trim() || "5",
                      weightKg: adj.newWeightKg?.trim() || "0",
                    };
                  const extraCount = targetTotal - updatedSets.length;
                  const extras = Array.from(
                    { length: extraCount },
                    (_, idx) => ({
                      ...template,
                      id: `${ex.id}-voice-${Date.now()}-${idx}`,
                      setNumber: updatedSets.length + idx + 1,
                      done: false,
                      actualWeightKg:
                        adj.newWeightKg?.trim() ||
                        template.actualWeightKg ||
                        template.weightKg,
                      actualReps:
                        adj.newReps?.trim() ||
                        template.actualReps ||
                        template.reps,
                    })
                  );
                  updatedSets = [...updatedSets, ...extras];
                }
              }

              return { ...ex, sets: updatedSets };
            })
        );
      }

      const noticeParts: string[] = [];
      if (summary) noticeParts.push(`Muokattu: ${summary}`);
      if (noteText) noticeParts.push("Lisätty muistiinpano");
      setVoicePlanNotice(
        noticeParts.join(" · ") || "Sanelu tallennettu luonnokseen."
      );
    } catch {
      const nextFeelings = currentFeelings.trim()
        ? `${currentFeelings.trim()} ${trimmed}`
        : trimmed;
      feelingsRef.current = nextFeelings;
      setFeelings(nextFeelings);
      setVoicePlanNotice("Lisätty treenimuistiinpanoon.");
    } finally {
      setAdjustingPlanVoice(false);
    }
  };

  // Alusta päivän muokattava kopio (tai palauta keskeneräinen luonnos selaimen välimuistista)
  useEffect(() => {
    const draftKey = `${todayISO}::${baseWorkout.id}`;
    if (typeof window !== "undefined") {
      try {
        const raw = window.localStorage.getItem(TODAY_DRAFT_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as TodayWorkoutDraft;
          const hasUserDraftProgress =
            Array.isArray(parsed.sessionExercises) &&
            (parsed.sessionExercises.some((ex) =>
              ex.sets.some(
                (s) =>
                  s.done ||
                  (s.actualReps && s.actualReps !== s.reps) ||
                  (s.actualWeightKg && s.actualWeightKg !== s.weightKg)
              )
            ) ||
              Boolean(parsed.feelings?.trim()) ||
              typeof parsed.oxygenScore === "number" ||
              typeof parsed.energyScore === "number" ||
              Boolean(parsed.durationMinutes) ||
              Boolean(parsed.deviationReason));

          if (
            hasUserDraftProgress &&
            parsed.dateISO === todayISO &&
            parsed.workoutId === baseWorkout.id &&
            parsed.sessionExercises.length > 0
          ) {
            setSessionExercises(parsed.sessionExercises);
            setFeelings(parsed.feelings || "");
            feelingsRef.current = parsed.feelings || "";
            setOxygenScore(
              typeof parsed.oxygenScore === "number" ? parsed.oxygenScore : null
            );
            setEnergyScore(
              typeof parsed.energyScore === "number" ? parsed.energyScore : null
            );
            setRecoveryStatus(parsed.recoveryStatus || "normaali");
            setDurationMinutes(parsed.durationMinutes || "");
            setDeviationReason(parsed.deviationReason || "");
            draftHydratedForRef.current = draftKey;
            return;
          }
        }
      } catch {
        // ignore invalid draft
      }
    }

    const cloned: ExercisePlan[] = baseWorkout.exercises.map((ex) => ({
      ...ex,
      sets: ex.sets.map((s) => ({
        ...s,
        done: false,
        actualReps: s.reps,
        actualWeightKg: s.weightKg,
      })),
    }));
    setSessionExercises(cloned);
    setDurationMinutes("");
    draftHydratedForRef.current = draftKey;
  }, [baseWorkout, todayISO]);

  // Tallenna keskeneräiset ruksit, painot ja tuntemukset automaattisesti selaimen välimuistiin
  useEffect(() => {
    const draftKey = `${todayISO}::${baseWorkout.id}`;
    if (
      typeof window === "undefined" ||
      draftHydratedForRef.current !== draftKey ||
      sessionExercises.length === 0
    ) {
      return;
    }
    try {
      const hasAnyProgress =
        sessionExercises.some((ex) =>
          ex.sets.some(
            (s) =>
              s.done ||
              (s.actualReps && s.actualReps !== s.reps) ||
              (s.actualWeightKg && s.actualWeightKg !== s.weightKg)
          )
        ) ||
        feelings.trim().length > 0 ||
        oxygenScore !== null ||
        energyScore !== null ||
        Boolean(durationMinutes) ||
        Boolean(deviationReason);

      if (!hasAnyProgress) {
        window.localStorage.removeItem(TODAY_DRAFT_STORAGE_KEY);
        return;
      }

      const draft: TodayWorkoutDraft = {
        dateISO: todayISO,
        workoutId: baseWorkout.id,
        sessionExercises,
        feelings,
        oxygenScore,
        energyScore,
        recoveryStatus,
        durationMinutes,
        deviationReason,
      };
      window.localStorage.setItem(
        TODAY_DRAFT_STORAGE_KEY,
        JSON.stringify(draft)
      );
    } catch {
      // ignore storage quota errors
    }
  }, [
    todayISO,
    baseWorkout.id,
    sessionExercises,
    feelings,
    oxygenScore,
    energyScore,
    recoveryStatus,
    durationMinutes,
    deviationReason,
  ]);

  const totalSetsCount = sessionExercises.reduce(
    (acc, ex) => acc + ex.sets.length,
    0
  );
  const completedSetsCount = sessionExercises.reduce(
    (acc, ex) => acc + ex.sets.filter((s) => s.done).length,
    0
  );
  const progressPercent =
    totalSetsCount > 0
      ? Math.round((completedSetsCount / totalSetsCount) * 100)
      : 0;

  const toggleSetDone = (exerciseId: string, setId: string) => {
    setSessionExercises((prev) =>
      prev.map((ex) =>
        ex.id !== exerciseId
          ? ex
          : {
            ...ex,
            sets: ex.sets.map((s) =>
              s.id !== setId ? s : { ...s, done: !s.done }
            ),
          }
      )
    );
  };

  const toggleAllExerciseSets = (exerciseId: string) => {
    setSessionExercises((prev) =>
      prev.map((ex) => {
        if (ex.id !== exerciseId) return ex;
        const allDone = ex.sets.every((s) => s.done);
        return {
          ...ex,
          sets: ex.sets.map((s) => ({ ...s, done: !allDone })),
        };
      })
    );
  };

  const markEntireWorkoutDone = () => {
    const allDone = sessionExercises.every((ex) =>
      ex.sets.every((s) => s.done)
    );
    setSessionExercises((prev) =>
      prev.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => ({ ...s, done: !allDone })),
      }))
    );
  };

  const updateSetField = (
    exerciseId: string,
    setId: string,
    field: "actualReps" | "actualWeightKg",
    value: string
  ) => {
    setSessionExercises((prev) =>
      prev.map((ex) =>
        ex.id !== exerciseId
          ? ex
          : {
            ...ex,
            sets: ex.sets.map((s) =>
              s.id !== setId ? s : { ...s, [field]: value }
            ),
          }
      )
    );
  };

  const updateExerciseName = (exerciseId: string, newName: string) => {
    setSessionExercises((prev) =>
      prev.map((ex) => (ex.id === exerciseId ? { ...ex, name: newName } : ex))
    );
  };

  const selectAbExerciseVariant = (
    exerciseId: string,
    variant: "leg_raise" | "ab_wheel",
    setsCount?: "2" | "3"
  ) => {
    setSessionExercises((prev) =>
      prev.map((ex) => {
        if (ex.id !== exerciseId) return ex;
        const isAbWheel = variant === "ab_wheel";
        const count = isAbWheel ? "2" : setsCount || "2";
        const repsLabel = `${count} sarjaa`;
        return {
          ...ex,
          name: isAbWheel
            ? "Voimapyörä (2 krs), boksihypyt, käsilläseisonnat ja putkirullaukset"
            : "Jalannostot, boksihypyt, käsilläseisonnat ja putkirullaukset",
          sets: ex.sets.map((s, idx) =>
            idx === 0
              ? {
                  ...s,
                  reps: count,
                  actualReps: count,
                }
              : idx === 1
              ? {
                  ...s,
                  label: isAbWheel
                    ? "Voimapyörä / vatsarullaus (2 sarjaa)"
                    : "Vatsaliike: Jalkojen nosto",
                  reps: repsLabel,
                  actualReps: repsLabel,
                }
              : s
          ),
        };
      })
    );
  };

  const resetToPlanned = () => {
    const cloned: ExercisePlan[] = baseWorkout.exercises.map((ex) => ({
      ...ex,
      sets: ex.sets.map((s) => ({
        ...s,
        done: false,
        actualReps: s.reps,
        actualWeightKg: s.weightKg,
      })),
    }));
    setSessionExercises(cloned);
  };

  const resetAllDraftFields = () => {
    resetToPlanned();
    setFeelings("");
    feelingsRef.current = "";
    setOxygenScore(null);
    setEnergyScore(null);
    setRecoveryStatus("normaali");
    setDurationMinutes("");
    setDeviationReason("");
    setSelkosuomiBadge(null);
    setConfirmResetDraft(false);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(TODAY_DRAFT_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  };

  const handleCompleteWorkout = async (askCoachAfter: boolean) => {
    if (savingWorkout) return;
    setSavingWorkout(true);

    try {
      // Jos käyttäjä painaa tallenna ilman että ruksasi sarjoja, merkitään kaikki suunnitellut sarjat tehdyiksi
      const normalizedExercises: ExercisePlan[] = sessionExercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map((s) => ({
          ...s,
          done: completedSetsCount === 0 ? true : Boolean(s.done),
          actualReps: s.actualReps || s.reps,
          actualWeightKg: s.actualWeightKg || s.weightKg,
        })),
      }));

      const dur = parseInt(durationMinutes, 10);
      const hasReasonNote =
        deviationReason && deviationReason !== "Suunnitelman mukaan ✓";
      let cleanedFeelings = cleanSpokenToSelkosuomi(feelings).trim();

      // Viimeistellään kirjoitettu tai iPhonen näppäimistöllä saneltu teksti selkosuomeksi ennen tallennusta
      if (feelings.trim()) {
        try {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 2500);
          const resp = await fetch("/api/selkosuomi", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rawText: feelings.trim(), mode: "strength" }),
            signal: controller.signal,
          });
          window.clearTimeout(timer);
          if (resp.ok) {
            const polished = await resp.json();
            if (polished?.selkosuomiText) {
              cleanedFeelings = String(polished.selkosuomiText).trim();
            }
          }
        } catch {
          // Pidetään paikallinen siivous
        }
      }

    // Muotoillaan valitut happi- ja voima-arvosanat siistiksi sanalliseksi lauseeksi keksimättä mitään ylimääräistä
    const scoreParts: string[] = [];
    if (oxygenScore !== null) {
      const oxAdj =
        oxygenScore === 5
          ? "erinomaisesti"
          : oxygenScore === 4
            ? "hyvin"
            : oxygenScore === 3
              ? "kohtalaisesti"
              : "raskaammin";
      scoreParts.push(`Happi kulki ${oxAdj} (${oxygenScore}/5)`);
    }
    if (energyScore !== null) {
      const enAdj =
        energyScore === 5
          ? "terävät"
          : energyScore === 4
            ? "hyvät"
            : energyScore === 3
              ? "normaalit"
              : "raskaat";
      scoreParts.push(`voimat ja tangon nopeus olivat ${enAdj} (${energyScore}/5)`);
    }
    const scoreSentence =
      scoreParts.length > 0
        ? `${scoreParts.join(" ja ").replace(/^voimat/, "Voimat")}.`
        : "";

    const bodyText = [cleanedFeelings, scoreSentence].filter(Boolean).join(" ");
    const finalFeelings = bodyText
      ? hasReasonNote
        ? `[Huomio: ${deviationReason}] ${bodyText}`
        : bodyText
      : hasReasonNote
        ? `[Huomio: ${deviationReason}]`
        : "";

    const newLog: WorkoutLog = {
      id: `log-strength-${Date.now()}`,
      performedDate: todayISO,
      category: "strength",
      title: `${baseWorkout.title} (${baseWorkout.structureLabel})`,
      cycleNumber: baseWorkout.cycleNumber,
      workoutNumber: baseWorkout.workoutNumber,
      programId: baseWorkout.id,
      durationMinutes: Number.isNaN(dur) ? 0 : dur,
      rpe: baseWorkout.cycleNumber === 4 || baseWorkout.cycleNumber === 8 ? 6.0 : 8.5,
      exercises: normalizedExercises,
      feelings: finalFeelings,
      oxygenScore,
      energyScore,
      recoveryStatus,
      source: "workout_view",
      createdAt: new Date().toISOString(),
    };

    onSaveStrengthLog(
      newLog,
      askCoachAfter,
      deviationReason || "Suunnitelman mukaan ✓"
    );
    setJustSavedToast(
      `${baseWorkout.title} tallennettu Supabaseen ja kalenteriin!`
    );
    setFeelings("");
    feelingsRef.current = "";
    setOxygenScore(null);
    setEnergyScore(null);
    setDeviationReason("");
    setDurationMinutes("");
    setRecoveryStatus("normaali");
    setSelkosuomiBadge(null);
    setConfirmResetDraft(false);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(TODAY_DRAFT_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    setTimeout(() => setJustSavedToast(null), 5000);
    } finally {
      setSavingWorkout(false);
    }
  };

  const isRecommendedWorkout =
    baseWorkout.id === recommendation.nextWorkout.id;
  const isStrengthWorkoutDay = recommendation.readinessState === "ready";
  const isWorkoutExpanded =
    isStrengthWorkoutDay ||
    showUpcomingWorkout ||
    completedSetsCount > 0 ||
    feelings.trim().length > 0;

  const toggleUpcomingWorkout = () => {
    const next = !showUpcomingWorkout;
    if (next) {
      setShowUpcomingWorkout(true);
      window.setTimeout(() => {
        upcomingCardRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }, 80);
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
      setShowUpcomingWorkout(false);
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      {/* Päivän selkeä otsikko kortin yläpuolella */}
      <div className="px-1">
        <h2 className="apple-display text-white">Tänään</h2>
      </div>

      {/* KORTTI 1: TÄNÄÄN – Päivän tilanne, mahdolliset tänään tehdyt treenit/lenkit & lepopäivän kirjaus */}
      <section
        className={`min-w-0 overflow-hidden rounded-3xl p-4 sm:p-5 backdrop-blur-2xl border transition-all ${
          recommendation.readinessState === "completed_today"
            ? "border-[#30D158]/45 bg-gradient-to-br from-[#30D158]/[0.12] via-[#0F2418]/70 to-[#0B1117]/85 shadow-[0_0_28px_rgba(48,209,88,0.16),inset_0_1px_0_rgba(48,209,88,0.22)]"
            : "apple-glass border-white/12"
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <span
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl text-sm sm:text-base font-bold border whitespace-normal leading-snug max-w-full backdrop-blur-xl ${
                recommendation.readinessState === "ready"
                  ? "bg-[#34C759]/15 text-[#30D158] border-[#34C759]/35"
                  : recommendation.readinessState === "completed_today"
                    ? "bg-gradient-to-r from-[#30D158]/24 to-[#34C759]/14 text-[#30D158] border-[#30D158]/55 shadow-[0_0_20px_rgba(48,209,88,0.22),inset_0_1px_0_rgba(255,255,255,0.18)]"
                    : "bg-[#FF9F0A]/15 text-[#FFD60A] border-[#FF9F0A]/35"
              }`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>{recommendation.readinessHeadline}</span>
            </span>
          </div>

          {recommendation.readinessState === "ready" && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {recommendation.suggestDeloadAfterBreak &&
                recommendation.deloadWorkoutId &&
                activeWorkoutId !== recommendation.deloadWorkoutId && (
                  <button
                    type="button"
                    onClick={() =>
                      onSelectWorkoutId(recommendation.deloadWorkoutId!)
                    }
                    className="apple-press inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FF9F0A]/20 hover:bg-[#FF9F0A]/30 border border-[#FF9F0A]/45 text-xs font-semibold text-[#FFD60A] transition"
                  >
                    <span>Ota kevennetty herättely (Kierto 4)</span>
                  </button>
                )}
              <button
                type="button"
                onClick={() => setShowSkipReasonBox((v) => !v)}
                className="apple-press inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-zinc-300 hover:text-white transition"
              >
                <span>☕ Passaan tänään</span>
              </button>
            </div>
          )}
        </div>

        {/* Pikapaneeli: Miksi en treenannut tänään / miksi siirrän treeniä? */}
        {showSkipReasonBox && (
          <div className="mt-3 rounded-2xl bg-black/45 border border-[#FF9F0A]/35 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#FFD60A]">
                Vapaapäivä tekee hyvää! Nappaa halutessasi syy talteen:
              </span>
              <button
                type="button"
                onClick={() => setShowSkipReasonBox(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {SKIP_DAY_REASONS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => setSkipReasonText(reason)}
                  className={`apple-press px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition ${skipReasonText === reason
                    ? "bg-[#FF9F0A]/25 border-[#FF9F0A] text-[#FFD60A]"
                    : "bg-white/[0.04] border-white/10 text-zinc-300"
                    }`}
                >
                  {reason}
                </button>
              ))}
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                value={skipReasonText}
                onChange={(e) => setSkipReasonText(e.target.value)}
                placeholder="Sanele tai kirjoita syy..."
                className="flex-1 rounded-xl bg-black/50 border border-white/15 px-3 py-2 text-xs text-white focus:border-[#0A84FF] focus:outline-none"
              />
              <VoiceInputButton
                onTranscript={handleVoiceSkipReasonDictation}
                label="Sanele syy"
              />
              <button
                type="button"
                onClick={() => {
                  const cleanSkipReason =
                    cleanSpokenToSelkosuomi(skipReasonText) || skipReasonText;
                  const restLog: WorkoutLog = {
                    id: `log-rest-${Date.now()}`,
                    performedDate: todayISO,
                    category: "rest",
                    title: `Lepopäivä / siirto · ${cleanSkipReason}`,
                    cycleNumber: null,
                    workoutNumber: null,
                    programId: null,
                    durationMinutes: 0,
                    rpe: 1,
                    exercises: [],
                    feelings: `[Huomio: ${cleanSkipReason}] Treeni siirretty tai pidetty palautumispäivä.`,
                    oxygenScore: null,
                    energyScore: null,
                    recoveryStatus: cleanSkipReason
                      .toLowerCase()
                      .includes("flunssa")
                      ? "flunssainen"
                      : cleanSkipReason.toLowerCase().includes("väsymys") ||
                        cleanSkipReason.toLowerCase().includes("alaselkä")
                        ? "tukkoinen"
                        : "normaali",
                    source: "workout_view",
                    createdAt: new Date().toISOString(),
                  };
                  onSaveStrengthLog(restLog, false, cleanSkipReason);
                  setShowSkipReasonBox(false);
                }}
                className="apple-press px-4 py-2 rounded-xl bg-[#34C759] text-black text-xs font-bold shrink-0"
              >
                Tallenna syy & lepopäivä
              </button>
            </div>
          </div>
        )}

        {/* VÄLIPÄIVÄN ÄLYKÄS SUOSITUS: Jos tänään ei suositella punttisarjoja, kerrotaan selkeästi mitä tänään kannattaa tehdä! */}
        {recommendation.readinessState === "rest_recommended" &&
          todaysLogs.length === 0 && (
            <div className="mt-3.5 rounded-2xl border border-[#34C759]/40 bg-gradient-to-r from-[#34C759]/12 via-[#32ADE6]/10 to-transparent p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1.5 text-sm">
                <div className="font-bold text-[#30D158] flex items-center gap-1.5">
                  <Footprints className="w-4 h-4 shrink-0" />
                  <span>
                    Ei punttisarjoja tänään – välipäivän suositus (välipäivä{" "}
                    {(recommendation.daysSinceLastStrength ?? 0) + 1}/
                    {recommendation.restDaysRequiredMin ===
                    recommendation.restDaysRequiredMax
                      ? recommendation.restDaysRequiredMin
                      : `${recommendation.restDaysRequiredMin}–${recommendation.restDaysRequiredMax}`}
                    )
                  </span>
                </div>
                <p className="text-zinc-200 leading-relaxed text-sm">
                  Keskushermosto ja alaselkä palautuvat nyt edellisestä
                  voimatreenistä ({recommendation.lastStrengthLog?.title}).{" "}
                  <strong className="text-white">
                    Tänään sopii erinomaisesti 20–30 min kevyt PK-lenkki,
                    palauttava kävely tai lepo.
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenOtherWorkoutModal}
                className="apple-press shrink-0 self-start sm:self-center px-4 py-2.5 rounded-xl bg-[#34C759] text-black text-sm font-bold shadow-sm"
              >
                Kirjaa päivän lenkki / lepo
              </button>
            </div>
          )}

        {/* Jos tänään on jo tehty ja kirjattu treeni tai lenkki, näytetään se heti tässä ensimmäisenä kuvahahmolla ja muokkausmahdollisuudella! */}
        {todaysLogs.length > 0 && (
          <div className="mt-4 pt-3.5 border-t border-white/10 space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-[#30D158] flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              <span>Tänään kirjattu suoritus ({todaysLogs.length} kpl)</span>
            </div>
            {todaysLogs.map((tLog) => {
              const cat = SPORT_CATEGORIES[tLog.category];
              const isEditingThisLog = editingLoggedId === tLog.id;
              const kmVal = extractDistanceKmFromLog(tLog);

              return (
                <div
                  key={tLog.id}
                  className="rounded-2xl border border-[#34C759]/40 bg-gradient-to-r from-[#34C759]/12 via-white/[0.03] to-transparent p-3.5 sm:p-4 transition-all"
                >
                  <div className="flex items-start gap-3.5">
                    {/* Hauska lajikuvahahmo */}
                    <SportCharacterAvatar
                      category={tLog.category}
                      title={tLog.title}
                      feelings={tLog.feelings}
                      size="lg"
                    />

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
                            style={cat.badgeStyle}
                          >
                            {cat.shortLabel}
                          </span>
                          <span className="text-sm sm:text-base font-bold text-white">
                            {tLog.title}
                          </span>
                          {kmVal !== null ? (
                            <span className="px-2.5 py-0.5 rounded-lg bg-[#34C759]/25 border border-[#34C759]/50 text-xs font-extrabold text-[#30D158]">
                              {String(kmVal).replace(".", ",")} km
                            </span>
                          ) : tLog.category === "run" || tLog.category === "ski" ? (
                            <button
                              type="button"
                              onClick={() => setEditingLoggedId(tLog.id)}
                              className="apple-press px-2.5 py-0.5 rounded-lg bg-[#34C759]/15 hover:bg-[#34C759]/25 border border-dashed border-[#34C759]/50 text-xs font-semibold text-[#30D158]"
                            >
                              + Lisää km (esim. Withings)
                            </button>
                          ) : null}
                          {tLog.durationMinutes ? (
                            <span className="px-2 py-0.5 rounded-lg bg-white/10 text-xs font-semibold text-zinc-200">
                              {tLog.durationMinutes} min
                            </span>
                          ) : null}
                        </div>

                        {/* Palaute / Muokkaa / Poista -painikkeet */}
                        {!isEditingThisLog && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                const fb = generateInstantWorkoutFeedback(
                                  tLog,
                                  logs,
                                  recommendation
                                );
                                setInspectingFeedback(fb);
                                window.setTimeout(() => {
                                  feedbackSectionRef.current?.scrollIntoView({
                                    behavior: "smooth",
                                    block: "center",
                                  });
                                }, 80);
                              }}
                              className="apple-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#0A84FF]/18 hover:bg-[#0A84FF]/28 border border-[#64D2FF]/40 text-xs font-semibold text-[#64D2FF]"
                            >
                              <Award className="w-3.5 h-3.5" />
                              <span>Palaute</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingLoggedId(tLog.id)}
                              className="apple-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-[#64D2FF]" />
                              <span>Muokkaa</span>
                            </button>
                            {onDeleteLog && (
                              <button
                                type="button"
                                onClick={() => onDeleteLog(tLog.id)}
                                title="Poista suoritus"
                                className="apple-press p-1.5 rounded-xl bg-white/6 hover:bg-[#FF453A]/20 border border-white/10 text-zinc-400 hover:text-[#FF6961]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {!isEditingThisLog && tLog.feelings && (
                        <p className="text-xs sm:text-sm text-zinc-200 leading-relaxed">
                          {tLog.feelings}
                        </p>
                      )}
                    </div>
                  </div>

                  {isEditingThisLog && (
                    <WorkoutLogEditor
                      log={tLog}
                      onSave={(updated) => {
                        onSaveStrengthLog(updated, false);
                        setEditingLoggedId(null);
                      }}
                      onCancel={() => setEditingLoggedId(null)}
                      onDelete={
                        onDeleteLog
                          ? (id) => {
                              onDeleteLog(id);
                              setEditingLoggedId(null);
                            }
                          : undefined
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* PUUTTUVA HIIHTOMATKA (pysyy päänäytöllä kunnes käyttäjä antaa todellisen GPS-matkan) */}
      {pendingSkiDistanceLogs.map((skiLog) => {
        const inputVal = skiDistanceInputs[skiLog.id] || "";
        const parsed = Number.parseFloat(inputVal.trim().replace(",", "."));
        const isValid =
          Number.isFinite(parsed) && parsed > 0 && parsed <= 300;
        return (
          <section
            key={`ski-dist-${skiLog.id}`}
            className="rounded-3xl p-4 sm:p-5 border border-[#64D2FF]/50 bg-gradient-to-br from-[#0A84FF]/16 via-[#0D1A26]/90 to-[#0B1117]/90 shadow-[0_0_24px_rgba(10,132,255,0.16)] space-y-3"
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-full bg-[#64D2FF]/20 border border-[#64D2FF]/45 px-2.5 py-0.5 text-[11px] font-bold text-[#64D2FF]">
                  Hiihtomatka puuttuu
                </span>
                <span className="text-xs text-zinc-400">
                  {formatFinnishShortDate(skiLog.performedDate)}
                </span>
              </div>
              <h3 className="text-sm sm:text-base font-bold text-white">
                {skiLog.title}
              </h3>
              <p className="text-xs text-zinc-300 leading-relaxed">
                Withings API ei välitä hiihdon GPS-matkaa — anna oikea matka
                Withings-sovelluksesta. Tämä kortti pysyy tässä kunnes matka on
                tallennettu.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSaveSkiDistance(skiLog);
              }}
              className="flex flex-wrap sm:flex-nowrap items-center gap-2"
            >
              <div className="flex items-center gap-2 flex-1 min-w-[9rem]">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Hiihtomatka kilometreissä"
                  placeholder="esim. 7,3"
                  value={inputVal}
                  onChange={(e) =>
                    setSkiDistanceInputs((prev) => ({
                      ...prev,
                      [skiLog.id]: e.target.value,
                    }))
                  }
                  className="flex-1 min-w-0 rounded-xl bg-black/60 border border-[#64D2FF]/50 px-3 py-2 text-sm font-bold text-white placeholder:text-zinc-500 focus:border-[#64D2FF] focus:outline-none"
                />
                <span className="text-xs font-semibold text-zinc-300 shrink-0">
                  km
                </span>
              </div>
              <button
                type="submit"
                disabled={!isValid}
                className="apple-press shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#64D2FF] hover:brightness-105 disabled:opacity-40 disabled:cursor-not-allowed px-4 py-2 text-xs font-bold text-black transition"
              >
                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Tallenna matka</span>
              </button>
            </form>
          </section>
        );
      })}

      {/* TÄYDENTÄMÄTÖN LIIKE (esim. leuanvedot illalla tai seuraavana päivänä – päivittyy alkuperäiseen treeniin) */}
      {pendingIncompleteLog && (
        <section className="rounded-3xl p-4 sm:p-5 border border-[#FF9F0A]/50 bg-gradient-to-br from-[#FF9F0A]/14 via-[#1D160B]/90 to-[#0B1117]/90 shadow-[0_0_24px_rgba(255,159,10,0.16)] space-y-3">
          {(() => {
            const missingExercises = pendingIncompleteLog.exercises.filter(
              (ex) =>
                !ex.id.includes("human-flag") &&
                ex.sets.some(
                  (s) =>
                    s.done === false &&
                    (s.actualReps || s.reps) !== "Valinnainen"
                )
            );
            const missingNames = missingExercises
              .map((ex) => ex.name.split(" (")[0])
              .join(", ");
            const isOpen = completingLogId === pendingIncompleteLog.id;

            return (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-full bg-[#FF9F0A]/25 border border-[#FF9F0A]/50 px-2.5 py-0.5 text-[11px] font-bold text-[#FFD60A]">
                        Täydentämättä
                      </span>
                      <span className="text-xs text-zinc-400">
                        {formatFinnishShortDate(
                          pendingIncompleteLog.performedDate
                        )}
                      </span>
                    </div>
                    <h3 className="text-sm sm:text-base font-bold text-white">
                      Puuttuvat liikkeet: {missingNames}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {missingExercises.flatMap((ex) =>
                        ex.sets
                          .filter(
                            (s) =>
                              s.done === false &&
                              (s.actualReps || s.reps) !== "Valinnainen"
                          )
                          .map((s) => {
                            const r = s.actualReps ?? s.reps;
                            const w = s.actualWeightKg ?? s.weightKg;
                            const isBw = w === "Kehonpaino";
                            return (
                              <span
                                key={s.id}
                                className="inline-flex items-center rounded-lg bg-[#FF9F0A]/18 border border-[#FF9F0A]/40 px-2.5 py-0.5 text-xs font-semibold text-[#FFD60A]"
                              >
                                {isBw ? r : `${r} × ${w} kg`}
                              </span>
                            );
                          })
                      )}
                      <span className="text-[11px] text-zinc-400">
                        ({pendingIncompleteLog.title.split(" (")[0]})
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setCompletingLogId(
                          isOpen ? null : pendingIncompleteLog.id
                        )
                      }
                      className="apple-press inline-flex items-center gap-1.5 rounded-xl bg-[#FF9F0A] hover:brightness-105 px-3.5 py-2 text-xs font-bold text-black transition"
                    >
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                      <span>{isOpen ? "Sulje" : "Täydennä nyt"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        dismissIncompleteLog(pendingIncompleteLog.id)
                      }
                      className="apple-press inline-flex items-center gap-1 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 px-3 py-2 text-xs font-medium text-zinc-300 transition"
                    >
                      <span>Jätä väliin</span>
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="space-y-3 pt-3 border-t border-white/10">
                    {missingExercises.map((ex) => {
                      const isPullUp =
                        ex.code === "L" ||
                        ex.code === "VOL_L" ||
                        /leuanveto/i.test(ex.name);
                      const undoneSets = ex.sets.filter(
                        (s) =>
                          s.done === false &&
                          (s.actualReps || s.reps) !== "Valinnainen"
                      );
                      return (
                        <div
                          key={ex.id}
                          className="rounded-2xl bg-black/40 border border-white/10 p-3 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs font-bold text-white">
                              {ex.name}
                            </div>
                            {isPullUp && (
                              <div className="inline-flex items-center rounded-lg bg-black/55 border border-white/12 p-0.5 text-[10px] font-semibold">
                                {(() => {
                                  const firstSet = undoneSets[0];
                                  const ringsActive = firstSet
                                    ? incompleteEdits[firstSet.id]?.useRings ??
                                      true
                                    : true;
                                  return (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setIncompleteEdits((prev) => {
                                            const next = { ...prev };
                                            undoneSets.forEach((s) => {
                                              const cur = next[s.id];
                                              next[s.id] = {
                                                reps:
                                                  cur?.reps ??
                                                  s.actualReps ??
                                                  s.reps,
                                                weightKg:
                                                  cur?.weightKg ??
                                                  s.actualWeightKg ??
                                                  s.weightKg,
                                                useRings: false,
                                              };
                                            });
                                            return next;
                                          })
                                        }
                                        className={`apple-press rounded-md px-2 py-0.5 transition ${
                                          !ringsActive
                                            ? "bg-white/15 text-white"
                                            : "text-zinc-400 hover:text-zinc-200"
                                        }`}
                                      >
                                        Tanko
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setIncompleteEdits((prev) => {
                                            const next = { ...prev };
                                            undoneSets.forEach((s) => {
                                              const cur = next[s.id];
                                              next[s.id] = {
                                                reps:
                                                  cur?.reps ??
                                                  s.actualReps ??
                                                  s.reps,
                                                weightKg:
                                                  cur?.weightKg ??
                                                  s.actualWeightKg ??
                                                  s.weightKg,
                                                useRings: true,
                                              };
                                            });
                                            return next;
                                          })
                                        }
                                        className={`apple-press rounded-md px-2 py-0.5 transition ${
                                          ringsActive
                                            ? "bg-[#BF5AF2]/30 border border-[#BF5AF2]/60 text-[#E5B8FF]"
                                            : "text-zinc-400 hover:text-zinc-200"
                                        }`}
                                      >
                                        Renkailla
                                      </button>
                                    </>
                                  );
                                })()}
                              </div>
                            )}
                          </div>
                          {isPullUp && (
                            <p className="text-[11px] text-[#E5B8FF]/85">
                              Erikseen täydennetyt leuanvedot oletuksena
                              renkailla (raskaampi kuin tanko).
                            </p>
                          )}
                          {undoneSets.map((s) => {
                            const editVal = incompleteEdits[s.id];
                            const repsVal =
                              editVal?.reps ?? s.actualReps ?? s.reps;
                            const weightVal =
                              editVal?.weightKg ??
                              s.actualWeightKg ??
                              s.weightKg;
                            const useRings = isPullUp
                              ? editVal?.useRings ?? true
                              : false;
                            return (
                              <div
                                key={s.id}
                                className="flex items-center gap-2 text-xs"
                              >
                                <span className="text-zinc-400 w-20 shrink-0 truncate">
                                  {s.label}
                                </span>
                                <input
                                  type="text"
                                  aria-label="Toistot"
                                  value={repsVal}
                                  onChange={(e) =>
                                    setIncompleteEdits((prev) => ({
                                      ...prev,
                                      [s.id]: {
                                        reps: e.target.value,
                                        weightKg: weightVal,
                                        useRings,
                                      },
                                    }))
                                  }
                                  className="w-16 shrink-0 rounded-lg bg-black/60 border border-white/15 px-2 py-1 text-center font-bold text-white"
                                />
                                <span className="text-zinc-500 shrink-0">×</span>
                                <input
                                  type="text"
                                  aria-label="Paino kg"
                                  value={weightVal}
                                  onChange={(e) =>
                                    setIncompleteEdits((prev) => ({
                                      ...prev,
                                      [s.id]: {
                                        reps: repsVal,
                                        weightKg: e.target.value,
                                        useRings,
                                      },
                                    }))
                                  }
                                  className="flex-1 min-w-[4.5rem] rounded-lg bg-black/60 border border-white/15 px-2 py-1 text-center font-bold text-[#30D158]"
                                />
                                <span className="text-zinc-400 shrink-0">
                                  kg
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() =>
                        handleCompletePendingSets(pendingIncompleteLog)
                      }
                      className="apple-press w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-[#30D158] hover:brightness-105 px-4 py-2.5 text-xs sm:text-sm font-extrabold text-black transition"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Tallenna täydennys alkuperäiseen treeniin</span>
                    </button>
                  </div>
                )}
              </>
            );
          })()}
        </section>
      )}

      {/* VÄLITÖN TSEMPPARI- & FYSIIKKAPALAUTE (Ponnahtaa esiin heti kun lenkki tai voimatreeni on kirjattu tai kun painaa Palaute!) */}
      {displayedFeedback && (
        <section
          ref={feedbackSectionRef}
          role="status"
          className={`apple-glass scroll-mt-24 min-w-0 overflow-hidden rounded-3xl p-4 sm:p-5 border transition-all ${displayedFeedback.tone === "positive"
            ? "border-[#34C759]/60 bg-gradient-to-br from-[#34C759]/18 via-[#0A84FF]/10 to-transparent shadow-[0_0_25px_rgba(52,199,89,0.18)]"
            : "border-[#FF9F0A]/60 bg-gradient-to-br from-[#FF9F0A]/18 via-[#0A84FF]/10 to-transparent"
            }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-xs font-bold ${displayedFeedback.tone === "positive"
                    ? "bg-[#34C759] text-black"
                    : "bg-[#FF9F0A] text-black"
                    }`}
                >
                  <Award className="w-3.5 h-3.5" />
                  <span>{displayedFeedback.badgeText}</span>
                </span>
                <span className="text-xs font-semibold text-[#64D2FF]">
                  Valmentajan välitön palaute & kuormitusanalyysi
                </span>
              </div>

              <h2 className="text-base sm:text-lg font-bold text-white">
                {displayedFeedback.headline}
              </h2>

              <p className="text-xs sm:text-sm text-zinc-100 leading-relaxed">
                {displayedFeedback.encouragement}
              </p>

              <div className="rounded-2xl bg-black/40 border border-white/10 p-3 space-y-1.5 text-xs text-zinc-300">
                <div>
                  <strong className="text-[#64D2FF]">
                    Fysiologinen vaikutus:
                  </strong>{" "}
                  {displayedFeedback.physiologicalNote}
                </div>
                <div>
                  <strong className="text-[#30D158]">Seuraava askel:</strong>{" "}
                  {displayedFeedback.nextStepHint}
                </div>
              </div>

              <div className="flex items-center justify-end pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (instantFeedback) onDismissFeedback();
                    setInspectingFeedback(null);
                  }}
                  className="apple-press inline-flex items-center gap-1.5 rounded-2xl bg-[#30D158] px-4 py-2 text-xs font-bold text-black shadow-sm transition hover:brightness-110"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Kuittaa luetuksi</span>
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                if (instantFeedback) onDismissFeedback();
                setInspectingFeedback(null);
              }}
              aria-label="Sulje palaute"
              className="apple-press p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-zinc-300 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </section>
      )}

      {/* VIHERÄ VIIKKO- / KIERTOPALAUTE (Näkyy etusivulla aina kun kierron 3. treeni on tehty, kunnes käyttäjä sulkee sen) */}
      {cycleSummary && !dismissedCycles.includes(cycleSummary.cycleNumber) && (
        <section
          role="status"
          className="relative overflow-hidden rounded-3xl p-4 sm:p-5 border-2 border-[#30D158]/75 bg-gradient-to-br from-[#30D158]/22 via-[#0F2418]/92 to-[#0B1117]/90 shadow-[0_0_32px_rgba(48,209,88,0.24)] space-y-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#30D158] px-3 py-0.5 text-xs font-extrabold text-black">
                <Award className="h-3.5 w-3.5" />
                <span>Viikkokooste · Kierto {cycleSummary.cycleNumber}</span>
              </span>
              <h2 className="text-base sm:text-lg font-bold text-white">
                {cycleSummary.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => dismissCycleSummary(cycleSummary.cycleNumber)}
              aria-label="Sulje viikkopalaute"
              className="apple-press p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-zinc-200 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs sm:text-sm text-zinc-100 leading-relaxed">
            {cycleSummary.summaryText}
          </p>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {cycleSummary.trainingDayItems.map((item, idx) => {
              const cat = SPORT_CATEGORIES[item.category];
              return (
                <span
                  key={`${item.date}-${item.category}-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 font-semibold"
                  style={cat.badgeStyle}
                >
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ background: cat.hex }}
                  />
                  <span>{item.label}</span>
                </span>
              );
            })}
            {cycleSummary.totalMinutes > 0 && (
              <span className="rounded-xl border border-white/12 bg-black/35 px-2.5 py-1 font-semibold text-zinc-200">
                Yhteensä {cycleSummary.totalMinutes} min
              </span>
            )}
            {cycleSummary.totalRunKm > 0 && (
              <span className="rounded-xl border border-white/12 bg-black/35 px-2.5 py-1 font-semibold text-zinc-200">
                {cycleSummary.totalRunKm} km
              </span>
            )}
          </div>

          <div className="flex justify-end pt-0.5">
            <button
              type="button"
              onClick={() => dismissCycleSummary(cycleSummary.cycleNumber)}
              className="apple-press inline-flex items-center gap-1.5 rounded-2xl bg-[#30D158] px-4 py-2 text-xs font-bold text-black shadow-sm transition hover:brightness-110"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Kuittaa & sulje</span>
            </button>
          </div>
        </section>
      )}

      {/* KORTTI 2: VOIMATREENI (Tänään vuorossa oleva tai seuraavaksi vuorossa oleva napautettava kortti) */}
      <section
        ref={upcomingCardRef}
        className={`scroll-mt-20 min-w-0 overflow-hidden rounded-3xl p-4 sm:p-5 backdrop-blur-2xl transition-all duration-300 ${
          isWorkoutExpanded
            ? "border-2 border-[#409CFF]/55 bg-gradient-to-br from-[#0A84FF]/[0.18] via-[#141E33]/95 to-[#5E5CE6]/[0.14] shadow-[0_12px_36px_rgba(10,132,255,0.2),inset_0_1px_0_rgba(255,255,255,0.22)]"
            : "apple-glass border border-white/15 hover:border-[#64D2FF]/50 cursor-pointer"
        }`}
        onClick={!isStrengthWorkoutDay ? toggleUpcomingWorkout : undefined}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#64D2FF]">
                {isStrengthWorkoutDay
                  ? isRecommendedWorkout
                    ? "Tänään vuorossa"
                    : "Valittu voimatreeni"
                  : isRecommendedWorkout
                    ? "Seuraavana vuorossa oleva voimatreeni"
                    : "Valittu voimatreeni"}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium text-zinc-300">
                <Clock className="w-3 h-3 text-[#64D2FF]" />
                <span>
                  {(() => {
                    const restBeforeMin = isRecommendedWorkout
                      ? recommendation.restDaysRequiredMin
                      : baseWorkout.workoutNumber === 2 &&
                          baseWorkout.cycleNumber !== 4 &&
                          baseWorkout.cycleNumber !== 8
                        ? 2
                        : 1;
                    const restBeforeMax = isRecommendedWorkout
                      ? recommendation.restDaysRequiredMax
                      : baseWorkout.workoutNumber === 2
                        ? 2
                        : 2;
                    return restBeforeMin === restBeforeMax
                      ? `${restBeforeMin} välipäivän jälkeen`
                      : `${restBeforeMin}–${restBeforeMax} välipäivän jälkeen`;
                  })()}
                </span>
              </span>
            </div>
            <h1 className="apple-display text-white mt-0.5">
              {baseWorkout.title}
            </h1>
            {!isStrengthWorkoutDay && !isWorkoutExpanded && (
              <p className="mt-1 text-xs font-medium text-[#64D2FF]/90">
                Napauta korttia avataksesi liikkeet ja sarjat ↓
              </p>
            )}
          </div>

          <div
            className="grid grid-cols-2 gap-2.5 w-full sm:w-auto sm:min-w-[320px] shrink-0 items-stretch"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowWorkoutDetails((v) => !v)}
              aria-expanded={showWorkoutDetails}
              className="apple-press w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-xs sm:text-sm font-medium text-zinc-200 whitespace-nowrap"
            >
              <span>{showWorkoutDetails ? "Piilota tiedot" : "Ohjeet / vaihda"}</span>
              <ChevronRight
                className={`w-4 h-4 shrink-0 transition-transform duration-200 ${showWorkoutDetails ? "rotate-90" : ""
                  }`}
              />
            </button>
            {!isStrengthWorkoutDay && (
              <button
                type="button"
                onClick={toggleUpcomingWorkout}
                aria-expanded={isWorkoutExpanded}
                className={`apple-press col-start-2 row-start-1 row-span-2 h-full w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl border text-sm sm:text-base font-bold whitespace-nowrap transition ${
                  isWorkoutExpanded
                    ? "bg-[#0A84FF]/28 border-[#64D2FF]/65 text-white shadow-[0_0_16px_rgba(10,132,255,0.25)]"
                    : "bg-[#0A84FF]/22 hover:bg-[#0A84FF]/32 border-[#64D2FF]/55 text-[#64D2FF] shadow-[0_0_14px_rgba(10,132,255,0.18)]"
                }`}
              >
                <span>
                  {isWorkoutExpanded ? "Piilota treeni" : "Avaa treeni"}
                </span>
                <ChevronRight
                  className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                    isWorkoutExpanded ? "rotate-90" : ""
                  }`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={onNavigateToProgram}
              className={`apple-press w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-xs sm:text-sm font-medium text-zinc-200 whitespace-nowrap ${
                !isStrengthWorkoutDay ? "col-start-1 row-start-2" : ""
              }`}
            >
              <span>8 vk ohjelma</span>
              <ChevronRight className="w-4 h-4 shrink-0" />
            </button>
          </div>
        </div>

        {showWorkoutDetails && (
          <div className="mt-3.5 space-y-3.5 pt-3.5 border-t border-white/10">
            {/* Valmentajan ydinohje kyseiselle treenille */}
            <div className="rounded-2xl bg-[#007AFF]/10 border border-[#007AFF]/25 p-3.5 flex items-start gap-2.5">
              <Zap className="w-4 h-4 text-[#64D2FF] shrink-0 mt-0.5" />
              <div className="text-sm text-zinc-200 leading-relaxed">
                {baseWorkout.coachNotes}
              </div>
            </div>

            {/* Harjoitusvalitsin + Kuittaa kaikki sarjat */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
              <div className="flex items-center gap-2 min-w-0 w-full sm:w-auto flex-1">
                <label
                  htmlFor="workout-selector"
                  className="text-sm font-medium text-zinc-400 shrink-0"
                >
                  Vaihda:
                </label>
                <select
                  id="workout-selector"
                  value={baseWorkout.id}
                  onChange={(e) => onSelectWorkoutId(e.target.value)}
                  className="w-full sm:w-auto max-w-full min-w-0 truncate rounded-xl bg-black/60 border border-white/15 px-3 py-2 text-sm font-medium text-white focus:border-[#0A84FF] focus:outline-none"
                >
                  {programs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({p.structureLabel})
                      {p.id === recommendation.nextWorkout.id
                        ? " (Vuorossa nyt)"
                        : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={markEntireWorkoutDone}
                  className="apple-press flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#0A84FF]/20 hover:bg-[#0A84FF]/30 border border-[#0A84FF]/40 text-sm font-semibold text-[#64D2FF]"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {completedSetsCount === totalSetsCount && totalSetsCount > 0
                      ? "Poista kuittaukset"
                      : "Kuittaa kaikki sarjat"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={resetToPlanned}
                  title="Palauta oletuspainot ja -toistot"
                  className="apple-press p-2 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 text-zinc-300 shrink-0"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Liikkeet ja sarjat: Näytetään heti treenipäivänä, tai välipäivänä pehmeästi liukuen napauttamalla korttia */}
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${
          isWorkoutExpanded
            ? "grid-rows-[1fr] opacity-100"
            : "grid-rows-[0fr] opacity-0 pointer-events-none"
        }`}
      >
        <div className="overflow-hidden space-y-4">
          <section
            ref={exercisesSectionRef}
            className="space-y-4 scroll-mt-24"
          >
            {/* Lämmittely & lennosta sanelu -palkki (elää luonnoksessa kunnes Tallenna treeni) */}
            <div className="rounded-2xl border border-white/12 bg-white/[0.04] px-3.5 py-2.5 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-xs font-semibold text-zinc-200 block">
                    Lämmittely tai muutos sarjoihin?
                  </span>
                  <span className="text-[11px] text-zinc-400">
                    Sanele vapaasti – päivittää luonnosta, tallentuu kantaan vasta lopuksi
                  </span>
                </div>
                <VoiceInputButton
                  onTranscript={(txt) => void handleVoicePlanAdjustment(txt)}
                  label="Sanele muutos"
                  compact
                />
              </div>

              {(adjustingPlanVoice || voicePlanNotice) && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10">
                  <span className="text-xs font-medium text-[#64D2FF]">
                    {adjustingPlanVoice
                      ? "Päivitetään suunnitelmaa sanelun mukaan…"
                      : voicePlanNotice}
                  </span>
                  {!adjustingPlanVoice && voicePlanUndoSnapshot && (
                    <button
                      type="button"
                      onClick={() => {
                        setSessionExercises(voicePlanUndoSnapshot.exercises);
                        setFeelings(voicePlanUndoSnapshot.feelings);
                        feelingsRef.current = voicePlanUndoSnapshot.feelings;
                        setVoicePlanNotice(null);
                        setVoicePlanUndoSnapshot(null);
                      }}
                      className="apple-press inline-flex items-center gap-1 rounded-full bg-white/10 hover:bg-white/18 border border-white/15 px-2.5 py-1 text-[11px] font-semibold text-white"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Kumoa</span>
                    </button>
                  )}
                </div>
              )}
            </div>

        {sessionExercises.map((exercise, exIndex) => {
          const exDoneCount = exercise.sets.filter((s) => s.done).length;
          const allExDone =
            exercise.sets.length > 0 && exDoneCount === exercise.sets.length;
          const isEditingName = editingExerciseId === exercise.id;
          const isSpeedExercise =
            exercise.code === "SPEED_B" || exercise.code === "SPEED_DL";
          const isSkillCircuit =
            exercise.code === "SKILL" &&
            !exercise.id.includes("human-flag") &&
            !exercise.id.includes("rest");
          const isSingleCheckExercise =
            isSpeedExercise || exercise.code === "SKILL";
          const firstSet = exercise.sets[0];

          return (
            <div
              key={exercise.id}
              className={`relative overflow-hidden rounded-3xl p-4 sm:p-5 backdrop-blur-2xl border-2 transition-all duration-300 ${allExDone
                ? "border-[#30D158]/85 bg-gradient-to-br from-[#30D158]/24 via-[#0F2418]/90 to-[#0B1117]/90 shadow-[0_0_36px_rgba(48,209,88,0.28),inset_0_1px_0_rgba(48,209,88,0.35)]"
                : "border-[#409CFF]/55 bg-gradient-to-br from-[#0A84FF]/[0.18] via-[#141E33]/95 to-[#5E5CE6]/[0.14] shadow-[0_12px_36px_rgba(10,132,255,0.2),inset_0_1px_0_rgba(255,255,255,0.22)] hover:border-[#64D2FF]/75"
                }`}
            >
              {/* Liikkeen otsikko & pikakuittaus */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-white/12">
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span
                      className={`inline-flex items-center justify-center w-7 h-7 rounded-full text-xs font-extrabold transition-all ${allExDone
                        ? "bg-[#30D158] text-black shadow-[0_0_14px_rgba(48,209,88,0.6)]"
                        : "bg-gradient-to-br from-[#64D2FF] to-[#0A84FF] text-black shadow-[0_0_14px_rgba(10,132,255,0.5)]"
                        }`}
                    >
                      {allExDone ? (
                        <Check className="w-4 h-4 stroke-[3]" />
                      ) : (
                        exIndex + 1
                      )}
                    </span>

                    {isEditingName ? (
                      <input
                        type="text"
                        value={exercise.name}
                        onChange={(e) =>
                          updateExerciseName(exercise.id, e.target.value)
                        }
                        onBlur={() => setEditingExerciseId(null)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") setEditingExerciseId(null);
                        }}
                        autoFocus
                        className="rounded-lg bg-black/60 border border-[#0A84FF] px-2.5 py-1 text-base font-semibold text-white focus:outline-none"
                      />
                    ) : (
                      <h2 className="apple-title text-white flex items-center gap-2">
                        <span>{exercise.name}</span>
                        <button
                          type="button"
                          onClick={() => setEditingExerciseId(exercise.id)}
                          title="Vaihda liike tälle päivälle (ei muuta 8 vko pohjaa)"
                          className="apple-press p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </h2>
                    )}

                    <span
                      className={`inline-block max-w-full break-words px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold leading-snug border transition-colors ${allExDone
                        ? "bg-[#30D158]/20 text-[#30D158] border-[#30D158]/50"
                        : "bg-white/8 text-zinc-200 border-white/10"
                        }`}
                    >
                      Suunnitelma: {exercise.summary}
                    </span>
                  </div>

                  <p className="text-sm text-zinc-400 flex items-center gap-3 flex-wrap">
                    <span className="inline-flex items-center gap-1 text-zinc-300">
                      <Clock className="w-3.5 h-3.5 text-[#0A84FF]" />
                      Palautus: {exercise.restMinutes}
                    </span>
                    <span>• {exercise.cue}</span>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => toggleAllExerciseSets(exercise.id)}
                  className={`apple-press inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold border shrink-0 transition-all ${allExDone
                    ? "bg-[#30D158] text-black border-[#30D158] shadow-[0_0_20px_rgba(48,209,88,0.48)]"
                    : "bg-gradient-to-r from-[#0A84FF]/28 to-[#64D2FF]/18 hover:from-[#0A84FF]/40 hover:to-[#64D2FF]/28 text-white border-[#64D2FF]/60 shadow-[0_0_18px_rgba(10,132,255,0.3),inset_0_1px_0_rgba(255,255,255,0.22)]"
                    }`}
                >
                  <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>
                    {isSingleCheckExercise
                      ? allExDone
                        ? "Kuitattu ✓"
                        : "Kuittaa tehdyksi"
                      : allExDone
                        ? `Kaikki tehty (${exDoneCount}/${exercise.sets.length})`
                        : "Kuittaa liikkeen sarjat"}
                  </span>
                </button>
              </div>

              {/* Nopeusvoima (sarjat & paino) tai kehonhallinta-kierrokset (valittava kierrosmäärä) */}
              {isSpeedExercise && firstSet ? (
                <div className="mt-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
                  <span className="text-xs font-medium text-zinc-400">
                    Halutessasi tarkenna määrä & paino:
                  </span>
                  <div className="grid grid-cols-2 gap-2.5 w-full sm:w-auto sm:min-w-[260px]">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor={`${firstSet.id}-speed-reps`}
                        className="text-[11px] font-medium text-zinc-400"
                      >
                        Sarjat
                      </label>
                      <input
                        id={`${firstSet.id}-speed-reps`}
                        type="text"
                        value={firstSet.actualReps ?? firstSet.reps}
                        onChange={(e) =>
                          updateSetField(
                            exercise.id,
                            firstSet.id,
                            "actualReps",
                            e.target.value
                          )
                        }
                        className="w-full rounded-xl border border-white/15 bg-black/50 px-2.5 py-1.5 text-center text-xs font-semibold text-white focus:border-[#0A84FF] focus:outline-none"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor={`${firstSet.id}-speed-weight`}
                        className="text-[11px] font-medium text-zinc-400"
                      >
                        Paino (kg)
                      </label>
                      <input
                        id={`${firstSet.id}-speed-weight`}
                        type="text"
                        value={firstSet.actualWeightKg ?? firstSet.weightKg}
                        onChange={(e) =>
                          updateSetField(
                            exercise.id,
                            firstSet.id,
                            "actualWeightKg",
                            e.target.value
                          )
                        }
                        className="w-full rounded-xl border border-white/15 bg-black/50 px-2.5 py-1.5 text-center text-xs font-semibold text-white focus:border-[#0A84FF] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              ) : isSkillCircuit && firstSet ? (
                <div className="mt-3 space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-300">
                      Vatsaliike:
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(() => {
                        const absSet = exercise.sets[1];
                        const isAbWheelSelected = /(voimapyör|vatsarullaus)/i.test(
                          `${exercise.name} ${absSet?.label || ""}`
                        );
                        return (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                selectAbExerciseVariant(
                                  exercise.id,
                                  "leg_raise"
                                )
                              }
                              className={`apple-press rounded-lg px-2.5 py-1 text-xs font-semibold border transition ${
                                !isAbWheelSelected
                                  ? "bg-[#30D158]/25 border-[#30D158]/60 text-[#30D158]"
                                  : "bg-black/40 border-white/12 text-zinc-300 hover:bg-white/10"
                              }`}
                            >
                              Jalkojen nosto
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                selectAbExerciseVariant(
                                  exercise.id,
                                  "ab_wheel",
                                  "2"
                                )
                              }
                              className={`apple-press rounded-lg px-2.5 py-1 text-xs font-semibold border transition ${
                                isAbWheelSelected
                                  ? "bg-[#30D158]/25 border-[#30D158]/60 text-[#30D158]"
                                  : "bg-black/40 border-white/12 text-zinc-300 hover:bg-white/10"
                              }`}
                            >
                              Voimapyörä (2 krs)
                            </button>
                          </>
                        );
                      })()}
                    </div>
                  </div>

                  {!/(voimapyör|vatsarullaus)/i.test(
                    `${exercise.name} ${exercise.sets[1]?.label || ""}`
                  ) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                      <span className="text-xs font-medium text-zinc-400">
                        Kierrokset / sarjat:
                      </span>
                      <div className="flex items-center gap-1.5">
                        {(["2", "3"] as const).map((cnt) => {
                          const currentRounds = (
                            firstSet.actualReps ??
                            firstSet.reps ??
                            "2"
                          ).trim();
                          const active = currentRounds === cnt;
                          return (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() =>
                                selectAbExerciseVariant(
                                  exercise.id,
                                  "leg_raise",
                                  cnt
                                )
                              }
                              className={`apple-press rounded-lg px-2.5 py-1 text-xs font-semibold border transition ${
                                active
                                  ? "bg-[#30D158]/25 border-[#30D158]/60 text-[#30D158]"
                                  : "bg-black/40 border-white/12 text-zinc-300 hover:bg-white/10"
                              }`}
                            >
                              {cnt} krs
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ) : isSingleCheckExercise ? null : (
                /* Sarjarivit: valintaruutu + muokattavat toistot & kilot */
                <div className="mt-3.5 space-y-2">
                  {exercise.sets.map((set) => {
                    const isTop = set.type === "top";
                    const modified =
                      (set.actualReps && set.actualReps !== set.reps) ||
                      (set.actualWeightKg && set.actualWeightKg !== set.weightKg);

                    return (
                      <div
                        key={set.id}
                        className={`rounded-2xl p-3 border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${set.done
                          ? "bg-[#34C759]/12 border-[#34C759]/40"
                          : isTop
                            ? "bg-gradient-to-r from-[#FF3B30]/12 via-white/[0.03] to-transparent border-[#FF3B30]/30"
                            : "bg-white/[0.03] border-white/8"
                          }`}
                      >
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={Boolean(set.done)}
                            aria-label={`Merkitse ${exercise.name} sarja ${set.setNumber} tehdyksi`}
                            onClick={() => toggleSetDone(exercise.id, set.id)}
                            className={`apple-press w-7 h-7 rounded-xl flex items-center justify-center border transition-all shrink-0 ${set.done
                              ? "bg-[#34C759] border-[#34C759] text-black shadow-[0_0_12px_rgba(52,199,89,0.45)]"
                              : "bg-black/40 border-white/25 text-transparent hover:border-white/50"
                              }`}
                          >
                            <Check className="w-4 h-4 stroke-[3]" />
                          </button>

                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold uppercase tracking-wider text-zinc-300">
                                Sarja {set.setNumber}
                              </span>
                              <span
                                className={`text-xs sm:text-sm font-semibold px-2 py-0.5 rounded-md ${isTop
                                  ? "bg-[#FF3B30]/20 text-[#FF6961] border border-[#FF3B30]/35"
                                  : "bg-white/8 text-zinc-300"
                                  }`}
                              >
                                {set.label}
                              </span>
                              {set.targetRpe && (
                                <span className="text-xs text-zinc-400">
                                  RPE {set.targetRpe}
                                </span>
                              )}
                              {modified && (
                                <span className="text-xs font-medium text-[#FFD60A] bg-[#FF9F0A]/15 px-2 py-0.5 rounded-md">
                                  Muokattu tälle päivälle
                                </span>
                              )}
                            </div>
                            <div className="text-sm text-zinc-400 mt-0.5">
                              Tavoite: {set.reps} × {set.weightKg} kg
                            </div>
                          </div>
                        </div>

                        {/* Muokattavat toistot ja paino (kg) */}
                        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 w-full sm:w-auto pt-1.5 sm:pt-0 border-t border-white/5 sm:border-0">
                          <div className="flex items-center gap-1.5">
                            <label
                              htmlFor={`${set.id}-reps`}
                              className="text-sm text-zinc-400"
                            >
                              Toistot:
                            </label>
                            <input
                              id={`${set.id}-reps`}
                              type="text"
                              value={set.actualReps ?? set.reps}
                              onChange={(e) =>
                                updateSetField(
                                  exercise.id,
                                  set.id,
                                  "actualReps",
                                  e.target.value
                                )
                              }
                              className="w-14 sm:w-16 rounded-xl bg-black/50 border border-white/15 px-2 py-1.5 text-center text-sm font-semibold text-white focus:border-[#0A84FF] focus:outline-none"
                            />
                          </div>

                          <span className="text-zinc-500 font-bold">×</span>

                          <div className="flex items-center gap-1.5">
                            <label
                              htmlFor={`${set.id}-weight`}
                              className="text-sm text-zinc-400"
                            >
                              Kg:
                            </label>
                            <input
                              id={`${set.id}-weight`}
                              type="text"
                              value={set.actualWeightKg ?? set.weightKg}
                              onChange={(e) =>
                                updateSetField(
                                  exercise.id,
                                  set.id,
                                  "actualWeightKg",
                                  e.target.value
                                )
                              }
                              className="w-16 sm:w-20 rounded-xl bg-black/50 border border-white/15 px-2 py-1.5 text-center text-sm font-semibold text-white focus:border-[#0A84FF] focus:outline-none"
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() => toggleSetDone(exercise.id, set.id)}
                            className={`apple-press px-3 py-1.5 rounded-xl text-sm font-semibold border shrink-0 ${set.done
                              ? "bg-[#34C759]/20 border-[#34C759]/50 text-[#30D158]"
                              : "bg-white/6 hover:bg-white/12 border-white/10 text-zinc-300"
                              }`}
                          >
                            {set.done ? "Tehty ✓" : "Tehty"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </section>

      {/* KORTTI: Treenin kuittaus & tuntemukset */}
      <section className="relative overflow-hidden rounded-3xl p-4 sm:p-5 space-y-4 backdrop-blur-2xl border-2 border-[#409CFF]/55 bg-gradient-to-br from-[#0A84FF]/[0.18] via-[#141E33]/95 to-[#5E5CE6]/[0.14] shadow-[0_12px_36px_rgba(10,132,255,0.2),inset_0_1px_0_rgba(255,255,255,0.22)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="apple-title text-white flex items-center gap-2">
              <Activity className="w-5 h-5 text-[#64D2FF]" />
              <span>
                Treenin kuittaus & tuntemukset ({completedSetsCount}/
                {totalSetsCount} sarjaa, {progressPercent} %)
              </span>
            </h2>
            <p className="text-xs sm:text-sm text-zinc-300 mt-0.5">
              Valitse numerot ja halutessasi sanele tuntemukset.
            </p>
          </div>

          <VoiceInputButton
            onTranscript={handleVoiceFeelingsDictation}
            label="Sanele vastaus"
          />
        </div>

        {/* Pikamittarit: Happi, Voimat, Hermosto & Kesto */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <span className="block text-xs font-medium text-zinc-200 mb-1.5">
              Miten happi kulki? (1–5)
            </span>
            <div className="flex gap-1.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setOxygenScore(n)}
                  className={`apple-press flex-1 py-2 rounded-xl text-xs font-bold border transition ${oxygenScore === n
                    ? "bg-[#34C759]/30 border-[#30D158] text-[#30D158] shadow-[0_0_12px_rgba(48,209,88,0.3)]"
                    : "bg-black/40 border-white/15 text-zinc-300 hover:bg-white/10"
                    }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-zinc-200 mb-1.5">
              Tangon nopeus & voimat (1–5)
            </span>
            <div className="flex gap-1.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setEnergyScore(n)}
                  className={`apple-press flex-1 py-2 rounded-xl text-xs font-bold border transition ${energyScore === n
                    ? "bg-[#0A84FF]/30 border-[#64D2FF] text-[#64D2FF] shadow-[0_0_12px_rgba(100,210,255,0.3)]"
                    : "bg-black/40 border-white/15 text-zinc-300 hover:bg-white/10"
                    }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="workout-recovery-select"
              className="block text-xs font-medium text-zinc-200 mb-1.5"
            >
              Alaselän & hermoston tila
            </label>
            <select
              id="workout-recovery-select"
              value={recoveryStatus}
              onChange={(e) =>
                setRecoveryStatus(e.target.value as RecoveryStatus)
              }
              className="w-full rounded-xl bg-black/50 border border-white/15 px-2.5 py-2 text-xs text-white focus:border-[#0A84FF] focus:outline-none"
            >
              <option value="erinomainen">Erinomainen / terävä</option>
              <option value="normaali">Normaali</option>
              <option value="tukkoinen">Tukkoinen / alaselkä väsynyt</option>
              <option value="flunssainen">Flunssainen / nuha</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="workout-duration-input"
              className="block text-xs font-medium text-zinc-200 mb-1.5"
            >
              Treenin kesto (min)
            </label>
            <input
              id="workout-duration-input"
              type="number"
              min={1}
              max={240}
              placeholder="Auto (Withings)"
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(e.target.value)}
              className="w-full rounded-xl bg-black/50 border border-white/15 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-[#0A84FF] focus:outline-none"
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="workout-feelings-textarea"
              className="block text-xs sm:text-sm font-semibold text-white"
            >
              Miten treeni meni, miten happi ja voimat riittivät (valinnainen)?
            </label>
            <div className="flex items-center gap-2">
              <VoiceInputButton
                onTranscript={handleVoiceFeelingsDictation}
                label="Sanele"
                compact
              />
              {feelings.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setFeelings("");
                    feelingsRef.current = "";
                    setSelkosuomiBadge(null);
                  }}
                  title="Tyhjennä sanelu- ja tekstikenttä"
                  className="apple-press inline-flex items-center gap-1 rounded-full bg-white/8 hover:bg-white/14 border border-white/12 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Tyhjennä</span>
                </button>
              )}
            </div>
          </div>

          {(selkosuomiPolishing || selkosuomiBadge) && (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#34C759]/15 border border-[#34C759]/35 px-3 py-1 text-[11px] font-semibold text-[#30D158]">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {selkosuomiPolishing
                  ? "Viimeistellään sanelua selkosuomeksi..."
                  : selkosuomiBadge}
              </span>
            </div>
          )}

          <textarea
            id="workout-feelings-textarea"
            rows={3}
            value={feelings}
            onChange={(e) => {
              setFeelings(e.target.value);
              setSelkosuomiBadge(null);
            }}
            placeholder="Esim. 170 kg kolmonen tuli terävästi, happi kulki hyvin ja voimat riittivät loppuun asti..."
            className="w-full rounded-2xl bg-black/45 border border-white/15 p-3.5 text-sm text-white placeholder:text-zinc-500 focus:border-[#0A84FF] focus:outline-none"
          />
        </div>
      </section>

      {/* ERILLINEN KORTTI: Menikö treeni suunnitelman mukaan? */}
      <section className="relative overflow-hidden rounded-3xl p-4 sm:p-5 space-y-3 backdrop-blur-2xl border-2 border-[#409CFF]/55 bg-gradient-to-br from-[#0A84FF]/[0.18] via-[#141E33]/95 to-[#5E5CE6]/[0.14] shadow-[0_12px_36px_rgba(10,132,255,0.2),inset_0_1px_0_rgba(255,255,255,0.22)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-white">
            Menikö treeni suunnitelman mukaan?
          </h3>
          <span className="text-[11px] text-zinc-300">
            Tausta-äly huomioi syyn palautumis- ja trendianalyysissä
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {STRENGTH_DEVIATION_CHIPS.map((chip) => {
            const active = deviationReason === chip;
            return (
              <button
                key={chip}
                type="button"
                onClick={() => setDeviationReason(chip)}
                className={`apple-press px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${active
                  ? chip === "Suunnitelman mukaan ✓"
                    ? "bg-[#34C759]/25 border-[#30D158] text-[#30D158]"
                    : "bg-[#FF9F0A]/25 border-[#FF9F0A] text-[#FFD60A]"
                  : "bg-black/45 border-white/12 text-zinc-300 hover:bg-white/[0.08]"
                  }`}
              >
                {chip}
              </button>
            );
          })}
        </div>

        {justSavedToast && (
          <div
            role="status"
            className="rounded-2xl bg-[#34C759]/20 border border-[#34C759]/50 px-4 py-3 text-xs sm:text-sm font-semibold text-[#30D158] flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{justSavedToast}</span>
          </div>
        )}

        <div className="pt-1 space-y-2">
          <button
            type="button"
            disabled={savingWorkout}
            onClick={() => void handleCompleteWorkout(false)}
            className="apple-press w-full inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-2xl bg-gradient-to-r from-[#34C759] to-[#30D158] hover:brightness-105 disabled:opacity-70 text-sm sm:text-base font-extrabold text-black shadow-[0_0_24px_rgba(48,209,88,0.35)] transition"
          >
            <CheckCircle2 className="w-5 h-5" />
            <span>{savingWorkout ? "Tallennetaan..." : "Tallenna treeni"}</span>
          </button>

          {(completedSetsCount > 0 ||
            feelings.trim().length > 0 ||
            oxygenScore !== null ||
            energyScore !== null ||
            Boolean(deviationReason) ||
            Boolean(durationMinutes) ||
            recoveryStatus !== "normaali") && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => {
                  if (!confirmResetDraft) {
                    setConfirmResetDraft(true);
                    window.setTimeout(() => setConfirmResetDraft(false), 4000);
                    return;
                  }
                  resetAllDraftFields();
                }}
                className={`apple-press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium border transition ${
                  confirmResetDraft
                    ? "bg-[#FF453A]/20 border-[#FF453A]/60 text-[#FF6961]"
                    : "bg-white/[0.04] hover:bg-white/[0.09] border-white/10 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>
                  {confirmResetDraft
                    ? "Napauta uudelleen nollataksesi kaikki valinnat"
                    : "Nollaa valinnat ja ruksit"}
                </span>
              </button>
            </div>
          )}
        </div>
      </section>
        </div>
      </div>
    </div>
  );
}
