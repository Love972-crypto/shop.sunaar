"use client";

import { ArrowRight, Sparkles } from "lucide-react";

export function StyleQuizTeaserButton() {
  return (
    <button
      type="button"
      data-style-quiz-open
      onClick={() => document.dispatchEvent(new CustomEvent("sunaar:style-quiz-open"))}
    >
      <Sparkles aria-hidden="true" size={15} strokeWidth={1.5} />
      Reveal my jewellery edit
      <ArrowRight aria-hidden="true" size={15} />
    </button>
  );
}
