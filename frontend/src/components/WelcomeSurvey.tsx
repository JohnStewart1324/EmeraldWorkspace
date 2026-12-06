import { useEffect, useState } from "react";
import { ArrowLeft, Check } from "lucide-react";
import { fetchOnboarding, saveOnboarding } from "../lib/api";
import { ONBOARDING_QUESTIONS } from "../lib/onboardingQuestions";
import { EmeraldMark } from "./EmeraldMark";

// Remembers in this tab that the questions were answered or skipped, so a
// failed save never shows them again before the next sign-in.
const DONE_KEY = "emerald:welcome-questions-done";

/**
 * A few welcome questions, one per screen, shown once to a signed-in user who
 * hasn't answered or skipped them. Answers are fixed choices stored on the
 * server for the admin summary. A failed status check never shows the screen.
 */
export function WelcomeSurvey() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (sessionStorage.getItem(DONE_KEY)) return;
    let cancelled = false;
    fetchOnboarding()
      .then((current) => { if (!cancelled && current.status === null) setOpen(true); })
      .catch(() => { /* Never interrupt the workspace because of a failed status check. */ });
    return () => { cancelled = true; };
  }, []);

  if (!open) return null;

  const question = ONBOARDING_QUESTIONS[step];
  const chosen = answers[question.id] ?? [];
  const last = step === ONBOARDING_QUESTIONS.length - 1;

  const finish = async (status: "completed" | "skipped") => {
    setSaving(true);
    sessionStorage.setItem(DONE_KEY, "1");
    try {
      await saveOnboarding(status, status === "completed" ? answers : {});
    } catch {
      /* The answers are optional; never hold anyone up if saving fails. */
    }
    setOpen(false);
  };

  const toggle = (optionId: string) => {
    setAnswers((current) => {
      const previous = current[question.id] ?? [];
      const next = question.multiple
        ? previous.includes(optionId) ? previous.filter((id) => id !== optionId) : [...previous, optionId]
        : [optionId];
      return { ...current, [question.id]: next };
    });
  };

  const next = () => (last ? void finish("completed") : setStep(step + 1));

  return (
    <div className="welcome-survey-backdrop" role="presentation">
      <section className="welcome-survey" role="dialog" aria-modal="true" aria-labelledby="welcome-survey-title">
        <div className="welcome-survey-top">
          {step > 0 ? (
            <button type="button" className="welcome-survey-back" onClick={() => setStep(step - 1)} aria-label="Previous question">
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
          ) : <EmeraldMark compact />}
          <button type="button" className="welcome-survey-skip" disabled={saving} onClick={() => void finish("skipped")}>Skip</button>
        </div>
        <div className="welcome-survey-progress" aria-hidden="true">
          {ONBOARDING_QUESTIONS.map((q, index) => <span key={q.id} className={index <= step ? "is-done" : ""} />)}
        </div>
        <p className="welcome-survey-eyebrow">{step === 0 ? "Welcome to Emerald" : `Question ${step + 1} of ${ONBOARDING_QUESTIONS.length}`}</p>
        <h2 id="welcome-survey-title">{question.title}</h2>
        <p className="welcome-survey-hint">{question.hint}</p>
        <div className="welcome-survey-options" role={question.multiple ? "group" : "radiogroup"} aria-labelledby="welcome-survey-title">
          {question.options.map((option) => {
            const selected = chosen.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                role={question.multiple ? "checkbox" : "radio"}
                aria-checked={selected}
                className={`welcome-survey-option${selected ? " is-selected" : ""}`}
                onClick={() => toggle(option.id)}
              >
                <span>{option.label}</span>
                <span className="welcome-survey-tick" aria-hidden="true">{selected ? <Check size={14} /> : null}</span>
              </button>
            );
          })}
        </div>
        <button type="button" className="welcome-survey-next" disabled={saving} onClick={next}>
          {saving ? "Saving…" : last ? "Finish" : chosen.length ? "Continue" : "Not sure, continue"}
        </button>
        <p className="welcome-survey-note">Your answers help us improve Emerald. We never share them.</p>
      </section>
    </div>
  );
}
