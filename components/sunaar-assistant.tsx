"use client";

import { ArrowUpRight, MessageCircle, RotateCcw, Send, X } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { SUNAAR_WHATSAPP_URL } from "@/lib/sunaar-store-data";

type ChatMessage = { id: string; role: "assistant" | "user"; text: string };

const quickQuestions = [
  "Which Sunaar collection suits a wedding?",
  "Where is the nearest Sunaar showroom?",
  "How should I choose a ring size?",
] as const;

type AssistantSuccess = {
  ok: true;
  data: {
    answer: string;
    sessionId: string;
    sessionToken: string;
    whatsappHandoffAvailable: boolean;
  };
};

export function SunaarAssistant() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sessionRef = useRef<{ sessionId: string; sessionToken: string } | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: "welcome", role: "assistant", text: "Hello. I can help with Sunaar collections, jewellery guidance and showroom details." },
  ]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const [lastFailed, setLastFailed] = useState("");

  const open = () => {
    const dialog = dialogRef.current;
    if (!dialog?.open) dialog?.showModal();
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const close = () => dialogRef.current?.close();

  const sendMessage = async (rawMessage: string) => {
    const message = rawMessage.trim();
    if (!message || pending) return;
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: "user", text: message }]);
    setInput("");
    setPending(true);
    setFailure("");

    try {
      const response = await fetch("/api/sunaar/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, ...(sessionRef.current ?? {}) }),
      });
      const payload = await response.json() as AssistantSuccess | { ok: false; error?: { message?: string } };
      if (!response.ok || !payload.ok) {
        throw new Error(!payload.ok ? payload.error?.message : undefined);
      }
      sessionRef.current = {
        sessionId: payload.data.sessionId,
        sessionToken: payload.data.sessionToken,
      };
      setMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), role: "assistant", text: payload.data.answer },
      ]);
      setLastFailed("");
    } catch {
      setFailure("Sunaar's assistant is temporarily unavailable. Retry here or continue on WhatsApp.");
      setLastFailed(message);
    } finally {
      setPending(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage(input);
  };

  return (
    <>
      <button ref={launcherRef} className="sunaar-assistant-launcher" type="button" onClick={open}>
        <MessageCircle aria-hidden="true" size={17} />
        Ask Sunaar
      </button>
      <dialog
        ref={dialogRef}
        className="sunaar-assistant"
        aria-labelledby="sunaar-assistant-title"
        onClose={() => launcherRef.current?.focus()}
      >
        <header>
          <div>
            <p className="eyebrow">Sunaar / Jewellery assistant</p>
            <h2 id="sunaar-assistant-title">How can I help?</h2>
          </div>
          <button type="button" aria-label="Close Sunaar assistant" onClick={close}><X aria-hidden="true" size={18} /></button>
        </header>

        <div className="sunaar-assistant__messages" aria-live="polite" aria-busy={pending || undefined}>
          {messages.map((message) => (
            <p className={`sunaar-assistant__message is-${message.role}`} key={message.id}>
              <span>{message.role === "assistant" ? "Sunaar" : "You"}</span>
              {message.text}
            </p>
          ))}
          {pending && <p className="sunaar-assistant__pending" role="status">Sunaar is considering your question…</p>}
        </div>

        {messages.length === 1 && (
          <div className="sunaar-assistant__quick" aria-label="Suggested questions">
            {quickQuestions.map((question) => (
              <button type="button" key={question} disabled={pending} onClick={() => void sendMessage(question)}>{question}</button>
            ))}
          </div>
        )}

        {failure && (
          <div className="sunaar-assistant__failure" role="alert">
            <p>{failure}</p>
            <div>
              <button type="button" disabled={pending || !lastFailed} onClick={() => void sendMessage(lastFailed)}>
                <RotateCcw aria-hidden="true" size={14} /> Retry
              </button>
              <a href={SUNAAR_WHATSAPP_URL} target="_blank" rel="noreferrer">
                WhatsApp <ArrowUpRight aria-hidden="true" size={13} />
              </a>
            </div>
          </div>
        )}

        <form className="sunaar-assistant__composer" onSubmit={submit}>
          <label className="sr-only" htmlFor="sunaar-assistant-message">Ask a jewellery or showroom question</label>
          <input
            ref={inputRef}
            id="sunaar-assistant-message"
            value={input}
            maxLength={2_000}
            placeholder="Ask about collections, sizing or showrooms"
            disabled={pending}
            onChange={(event) => setInput(event.target.value)}
          />
          <button type="submit" aria-label="Send question" disabled={pending || !input.trim()}><Send aria-hidden="true" size={16} /></button>
        </form>
        <p className="sunaar-assistant__privacy">Please do not share payment details or sensitive personal information. No callback or lead form is used here.</p>
      </dialog>
    </>
  );
}
