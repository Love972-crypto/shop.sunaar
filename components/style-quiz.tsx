"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Sparkles, X } from "lucide-react";
import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from "react";

type ProfileId = "quiet" | "radiant" | "after-dark" | "unbound";

type QuizOption = {
  label: string;
  note: string;
  profile: ProfileId;
};

const questions: Array<{ eyebrow: string; title: string; options: QuizOption[] }> = [
  {
    eyebrow: "01 / Your vibe",
    title: "What kind of jewellery mood do you want?",
    options: [
      { label: "Quiet gold", note: "Clean, elegant and easy", profile: "quiet" },
      { label: "Festive radiance", note: "Wedding-ready warmth", profile: "radiant" },
      { label: "Diamond drama", note: "A confident evening light", profile: "after-dark" },
      { label: "Everyday shine", note: "Fine pieces for every day", profile: "unbound" },
    ],
  },
  {
    eyebrow: "02 / Your plan",
    title: "Where will you wear it?",
    options: [
      { label: "Work or day out", note: "Easy and considered", profile: "quiet" },
      { label: "Wedding or festival", note: "Dressy and traditional", profile: "radiant" },
      { label: "Dinner or celebration", note: "Evening brilliance", profile: "after-dark" },
      { label: "Gift or everyday", note: "Personal and effortless", profile: "unbound" },
    ],
  },
  {
    eyebrow: "03 / Your form",
    title: "Which jewellery form draws you in?",
    options: [
      { label: "Delicate rings & bracelets", note: "Fine scale, easy presence", profile: "quiet" },
      { label: "Layered necklaces & bangles", note: "Ceremonial proportion", profile: "radiant" },
      { label: "Statement diamonds & earrings", note: "A defined point of light", profile: "after-dark" },
      { label: "Easy pendants & stacks", note: "Modern, personal combinations", profile: "unbound" },
    ],
  },
  {
    eyebrow: "04 / Your material",
    title: "Pick your preferred material mood.",
    options: [
      { label: "Warm yellow gold", note: "Quiet, enduring warmth", profile: "quiet" },
      { label: "Kundan & rich colour", note: "Ceremonial jewel tones", profile: "radiant" },
      { label: "Diamond & white light", note: "Precise evening brilliance", profile: "after-dark" },
      { label: "Mixed modern accents", note: "Fresh, personal combinations", profile: "unbound" },
    ],
  },
];

const profiles: Record<ProfileId, {
  name: string;
  eyebrow: string;
  description: string;
  href: string;
  palette: string[];
}> = {
  quiet: {
    name: "The Quiet Gold Collector",
    eyebrow: "Your Sunaar edit / Quiet gold",
    description: "You choose restraint with intent: fine rings, easy bracelets and warm yellow gold that rewards a closer look.",
    href: "/search?occasion=Everyday&metal=yellow-gold&sort=featured",
    palette: ["#f7f2e9", "#d0a0a8", "#b9975b"],
  },
  radiant: {
    name: "The Ceremonial Radiance",
    eyebrow: "Your Sunaar edit / Wedding radiance",
    description: "You choose jewellery for movement and memory: rich colour, luminous settings and scale made for celebration.",
    href: "/search?occasion=Wedding&sort=featured",
    palette: ["#b9975b", "#6b2f45", "#d0a0a8"],
  },
  "after-dark": {
    name: "The Diamond Auteur",
    eyebrow: "Your Sunaar edit / Diamond after dark",
    description: "You prefer a cinematic entrance: sculpted diamond lines that hold the light after sunset.",
    href: "/collections/diamond-love",
    palette: ["#21171d", "#6b2f45", "#b9975b"],
  },
  unbound: {
    name: "The Everyday Individualist",
    eyebrow: "Your Sunaar edit / Everyday light",
    description: "You mix fine pieces by instinct: easy rings, bracelets and pendants that make daily light personal.",
    href: "/collections/daily-bling",
    palette: ["#27384d", "#f7f2e9", "#d0a0a8"],
  },
};

export function resolveStyleProfile(answers: ProfileId[]) {
  const order: ProfileId[] = ["quiet", "radiant", "after-dark", "unbound"];
  const score = new Map(order.map((profile) => [profile, 0]));
  answers.forEach((profile) => score.set(profile, (score.get(profile) ?? 0) + 1));
  return order.reduce((winner, profile) => {
    const winnerScore = score.get(winner) ?? 0;
    const profileScore = score.get(profile) ?? 0;
    if (profileScore > winnerScore) return profile;
    if (profileScore === winnerScore && answers.indexOf(profile) < answers.indexOf(winner)) {
      return profile;
    }
    return winner;
  }, answers[0] ?? "quiet");
}

export function StyleQuiz() {
  const pathname = usePathname();
  const dialogTitleId = useId();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<ProfileId[]>([]);
  const [resultId, setResultId] = useState<ProfileId | null>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const current = questions[step];
  const result = useMemo(() => resultId ? profiles[resultId] : null, [resultId]);
  const hiddenForJourney = pathname.startsWith("/checkout") || pathname.startsWith("/order/");

  useEffect(() => {
    const openFromEditorial = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const trigger = event.target.closest<HTMLElement>("[data-style-quiz-open]");
      if (!trigger) return;
      event.preventDefault();
      setOpen(true);
    };
    document.addEventListener("click", openFromEditorial);
    return () => document.removeEventListener("click", openFromEditorial);
  }, []);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const opener = launcherRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const selector = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    const focusable = () =>
      Array.from(dialog?.querySelectorAll<HTMLElement>(selector) ?? []).filter(
        (element) => element.getClientRects().length > 0,
      );
    window.requestAnimationFrame(() => focusable()[0]?.focus());

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) return;
      const currentIndex = items.indexOf(document.activeElement as HTMLElement);
      const nextIndex = event.shiftKey
        ? currentIndex <= 0 ? items.length - 1 : currentIndex - 1
        : currentIndex < 0 || currentIndex === items.length - 1 ? 0 : currentIndex + 1;
      event.preventDefault();
      items[nextIndex]?.focus();
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      opener?.focus();
    };
  }, [open]);

  const choose = (profile: ProfileId) => {
    const nextAnswers = [...answers.slice(0, step), profile];
    setAnswers(nextAnswers);
    if (step === questions.length - 1) {
      setResultId(resolveStyleProfile(nextAnswers));
      return;
    }
    setStep((currentStep) => currentStep + 1);
  };

  const restart = () => {
    setAnswers([]);
    setStep(0);
    setResultId(null);
  };

  return (
    <>
      {!hiddenForJourney && (
        <button
          ref={launcherRef}
          className="style-quiz-launcher"
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <Sparkles aria-hidden="true" size={15} strokeWidth={1.5} />
          <span>Find your jewellery</span>
        </button>
      )}
      {open && (
        <div className="style-quiz-layer">
          <button
            className="style-quiz-backdrop"
            type="button"
            aria-label="Close jewellery finder"
            onClick={() => setOpen(false)}
          />
          <section
            ref={dialogRef}
            className="style-quiz-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={dialogTitleId}
          >
            <div className="style-quiz-dialog__beam" aria-hidden="true" />
            <header className="style-quiz-dialog__topline">
              <span>SUNAAR / Jewellery finder</span>
              <button type="button" aria-label="Close jewellery finder" onClick={() => setOpen(false)}>
                <X aria-hidden="true" size={20} strokeWidth={1.35} />
              </button>
            </header>

            {result ? (
              <div className="style-quiz-result">
                <div className="style-quiz-result__index" aria-hidden="true">YOU</div>
                <p className="eyebrow">{result.eyebrow}</p>
                <h2 id={dialogTitleId}>{result.name}</h2>
                <p>{result.description}</p>
                <div className="style-quiz-result__palette" aria-label="Your jewellery palette">
                  {result.palette.map((colour) => (
                    <i key={colour} style={{ backgroundColor: colour }} />
                  ))}
                </div>
                <div className="style-quiz-result__actions">
                  <Link href={result.href} onClick={() => setOpen(false)}>
                    Explore your edit <ArrowRight aria-hidden="true" size={15} />
                  </Link>
                  <button type="button" onClick={restart}>Retake the quiz</button>
                </div>
              </div>
            ) : (
              <div className="style-quiz-question">
                <div className="style-quiz-progress" aria-label={`Question ${step + 1} of ${questions.length}`}>
                  <span>{String(step + 1).padStart(2, "0")} / {String(questions.length).padStart(2, "0")}</span>
                  <i style={{ "--quiz-progress": `${((step + 1) / questions.length) * 100}%` } as CSSProperties} />
                </div>
                <p className="eyebrow">{current.eyebrow}</p>
                <h2 id={dialogTitleId}>{current.title}</h2>
                <div className="style-quiz-options" role="group" aria-label={current.title}>
                  {current.options.map((option, index) => (
                    <button
                      key={option.label}
                      type="button"
                      aria-pressed={answers[step] === option.profile}
                      onClick={() => choose(option.profile)}
                    >
                      <span>{String(index + 1).padStart(2, "0")}</span>
                      <b>{option.label}</b>
                      <small>{option.note}</small>
                      {answers[step] === option.profile && <Check aria-hidden="true" size={16} />}
                    </button>
                  ))}
                </div>
                {step > 0 && (
                  <button
                    className="style-quiz-back"
                    type="button"
                    onClick={() => {
                      setStep((currentStep) => currentStep - 1);
                      setAnswers((currentAnswers) => currentAnswers.slice(0, -1));
                    }}
                  >
                    <ArrowLeft aria-hidden="true" size={14} /> Previous question
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
