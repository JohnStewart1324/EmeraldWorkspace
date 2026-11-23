import { type FormEvent, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { LockKeyhole, MessageCircle, Send, Sparkles, X } from "lucide-react";
import { chatWithEmeraldAI, fetchBillingSubscription, getErrorMessage } from "../lib/api";
import type { BudgetAIContext } from "./BudgetingPanel";

type Props = {
  accountId: string | null;
  disabled?: boolean;
  plan?: "basic" | "plus" | "pro";
  budgetProvider?: () => BudgetAIContext;
  /** The public demo shows the chat but keeps it switched off. */
  demo?: boolean;
};
type Visual = {
  kind: "summary" | "metric" | "bar" | "warning" | "tip";
  title: string;
  body: string;
  value: string | null;
  percent: number | null;
  items: Array<{ label: string; value: string; percent: number | null }>;
};
type ChatMessage = { role: "user" | "assistant"; content: string; visuals?: Visual[]; disclaimer?: string };
const CHAT_MIN_WIDTH = 320;
const CHAT_MIN_HEIGHT = 360;
const CHAT_MAX_WIDTH = 760;
const CHAT_MAX_HEIGHT = 820;
type ChatSize = { width: number; height: number };

function getInitialChatSize(): ChatSize {
  if (typeof window === "undefined") return { width: 400, height: 560 };
  return {
    width: Math.min(400, Math.max(CHAT_MIN_WIDTH, window.innerWidth - 32)),
    height: Math.min(560, Math.max(CHAT_MIN_HEIGHT, window.innerHeight - 120)),
  };
}

function clampChatSize(size: ChatSize): ChatSize {
  if (typeof window === "undefined") return size;
  return {
    width: Math.min(CHAT_MAX_WIDTH, Math.max(CHAT_MIN_WIDTH, Math.min(size.width, window.innerWidth - 32))),
    height: Math.min(CHAT_MAX_HEIGHT, Math.max(CHAT_MIN_HEIGHT, Math.min(size.height, window.innerHeight - 120))),
  };
}

/** Daily Emerald AI prompts on paid plans; Basic has a few free prompts in total. */
const DAILY_PROMPTS: Record<string, number> = { plus: 20, pro: 100 };
const FREE_PROMPTS = 3;

export function EmeraldAIChat({ accountId, disabled: disabledProp = false, plan = "basic", budgetProvider, demo = false }: Props) {
  const disabled = disabledProp || demo;
  const dailyLimit = DAILY_PROMPTS[plan] ?? null;
  const paid = dailyLimit !== null;
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [remaining, setRemaining] = useState(dailyLimit ?? FREE_PROMPTS);
  const [loading, setLoading] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chatSize, setChatSize] = useState<ChatSize>(getInitialChatSize);
  const [resizing, setResizing] = useState(false);
  const resizeStart = useRef<{ x: number; y: number; size: ChatSize } | null>(null);
  const [showDisclosure, setShowDisclosure] = useState(true);

  useEffect(() => {
    setRemaining(dailyLimit ?? FREE_PROMPTS);
    setLocked(false);
    setError(null);
  }, [plan]);

  // Show the real count from the server whenever the chat opens.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void fetchBillingSubscription()
      .then((subscription) => {
        const usage = subscription.usage?.chat_prompts;
        if (cancelled || !usage || usage.limit === null) return;
        const left = Math.max(0, usage.limit - usage.used);
        setRemaining(left);
        setLocked(left === 0);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [open, plan]);

  function startResize(event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    resizeStart.current = { x: event.clientX, y: event.clientY, size: chatSize };
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizing(true);
  }

  function resizeChat(event: ReactPointerEvent<HTMLButtonElement>) {
    const start = resizeStart.current;
    if (!start) return;
    setChatSize(clampChatSize({
      width: start.size.width + start.x - event.clientX,
      height: start.size.height + start.y - event.clientY,
    }));
  }

  function endResize(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    resizeStart.current = null;
    setResizing(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = message.trim();
    if (!text || loading || disabled || locked) return;
    setMessage("");
    setError(null);
    setMessages((current) => [...current, { role: "user", content: text }]);
    setLoading(true);
    // Sending uses one prompt; the reply does not use another.
    setRemaining((current) => Math.max(0, current - 1));
    try {
      const response = await chatWithEmeraldAI(accountId, text, budgetProvider?.());
      setMessages((current) => [...current, { role: "assistant", content: response.reply, visuals: response.visuals, disclaimer: response.disclaimer }]);
      setRemaining(paid
        ? response.chat_prompts_remaining_today ?? 0
        : response.free_chat_prompts_remaining);
    } catch (requestError) {
      const responseStatus = (requestError as { response?: { status?: number } })?.response?.status;
      if (responseStatus === 429 && paid) {
        setLocked(true);
        setError(`Your plan includes ${dailyLimit} Emerald AI prompts per day. Try again tomorrow.`);
      } else if (responseStatus === 402) {
        setLocked(true);
        setError("Your 3 free prompts are used. Upgrade your plan to continue chatting.");
      } else {
        // The prompt failed, so it was not counted: give it back.
        setRemaining((current) => current + 1);
        setError(getErrorMessage(requestError));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {open ? (
        <section
          className={`emerald-chat-panel surface${resizing ? " is-resizing" : ""}`}
          style={{ width: `${chatSize.width}px`, height: `${chatSize.height}px` }}
          aria-label="Emerald AI chat"
        >
          <header className="emerald-chat-header">
            <button
              type="button"
              className="emerald-chat-resize-handle"
              onPointerDown={startResize}
              onPointerMove={resizeChat}
              onPointerUp={endResize}
              onPointerCancel={endResize}
              aria-label="Resize Emerald AI chat"
              title="Drag to resize"
            >
            </button>
            <div className="flex min-w-0 items-center gap-3">
              <span className="emerald-chat-icon"><Sparkles size={17} /></span>
              <div className="min-w-0">
                <p className="m-0 font-semibold text-emerald-50">Emerald AI</p>
                <p className="m-0 text-xs text-emerald-200/65">Ask about your imported portfolio</p>
              </div>
            </div>
            <button className="icon-button" type="button" onClick={() => setOpen(false)} aria-label="Close Emerald AI"><X size={17} /></button>
          </header>
          <div className="emerald-chat-messages" aria-live="polite">
            {demo ? (
              <div className="emerald-chat-demo-note">
                <LockKeyhole size={16} aria-hidden="true" />
                <p><strong>Emerald AI is turned off in the demo.</strong> With a free account it answers questions about your own imported portfolio, such as diversification, concentration, cash exposure and gains.</p>
                <a href="/sign-up">Create a free account</a>
              </div>
            ) : messages.length === 0 ? <p className="emerald-chat-empty">Ask about diversification, concentration, cash exposure, gains, or your imported data.</p> : null}
            {messages.map((item, index) => (
              <div className={`emerald-chat-message emerald-chat-message-${item.role}`} key={`${item.role}-${index}`}>
                <p className="emerald-chat-message-copy">{item.content}</p>
                {item.visuals?.length ? <div className="emerald-ai-visuals">
                  {item.visuals.map((visual, visualIndex) => (
                    <article className={`emerald-ai-visual emerald-ai-visual-${visual.kind}`} key={`${visual.title}-${visualIndex}`}>
                      <div className="emerald-ai-visual-heading"><span>{visual.title}</span>{visual.value ? <strong>{visual.value}</strong> : null}</div>
                      {visual.body ? <p>{visual.body}</p> : null}
                      {visual.items?.length ? <div className="emerald-ai-bars">{visual.items.map((bar) => <div key={bar.label} className="emerald-ai-bar-row"><div className="emerald-ai-bar-label"><span>{bar.label}</span><span>{bar.value}</span></div>{bar.percent !== null ? <div className="emerald-ai-bar-track"><span style={{ width: `${Math.min(100, Math.max(0, bar.percent))}%` }} /></div> : null}</div>)}</div> : null}
                    </article>
                  ))}
                </div> : null}
              </div>
            ))}
            {loading ? <div className="emerald-chat-message emerald-chat-message-assistant">Emerald AI is reviewing your portfolio…</div> : null}
          </div>
          {error ? <p className="emerald-chat-error">{error}</p> : null}
          {showDisclosure ? (
            <div className="emerald-chat-disclosure">
              <button
                type="button"
                className="emerald-chat-disclosure-dismiss"
                onClick={() => setShowDisclosure(false)}
                aria-label="Dismiss Emerald AI disclosure"
                title="Dismiss disclosure"
              >
                <X size={13} aria-hidden="true" />
              </button>
              <strong>Educational information only — not investment advice.</strong>
              <span className="emerald-chat-disclosure-detail">
                To answer you, Emerald AI sends your question, a summary of your portfolio, and your last 12
                months of activity to OpenAI. OpenAI does not keep this information for later use or use it to
                train its models.
              </span>
            </div>
          ) : null}
          <div className="emerald-chat-footer">
            <span className="emerald-chat-quota">{demo ? <><LockKeyhole size={13} />Off in the demo</> : <>{locked ? <LockKeyhole size={13} /> : null}{locked ? (paid ? "Daily limit reached" : "Upgrade required") : paid ? `${remaining} Emerald AI prompt${remaining === 1 ? "" : "s"} remaining today` : `${remaining} free prompt${remaining === 1 ? "" : "s"} remaining`}</>}</span>
            <form className="emerald-chat-composer" onSubmit={submit}>
              <input data-keep-caret value={message} onChange={(event) => setMessage(event.target.value)} disabled={disabled || loading || locked} maxLength={1200} placeholder={demo ? "Emerald AI is off in the demo" : disabled ? "Import portfolio data first" : "Ask Emerald AI…"} aria-label="Message Emerald AI" />
              <button className="command-button" type="submit" disabled={disabled || loading || locked || !message.trim()} aria-label="Send message"><Send size={16} /></button>
            </form>
          </div>
        </section>
      ) : null}
      <button className="emerald-chat-launcher command-button" type="button" onClick={() => setOpen((current) => { if (!current) setShowDisclosure(true); return !current; })} aria-label="Chat with Emerald AI" title="Chat with Emerald AI"><MessageCircle size={20} /><span className="sr-only">Chat with Emerald AI</span></button>
    </>
  );
}
