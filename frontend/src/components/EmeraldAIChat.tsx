import { type FormEvent, useState } from "react";
import { LockKeyhole, MessageCircle, Send, Sparkles, X } from "lucide-react";
import { chatWithEmeraldAI, getErrorMessage } from "../lib/api";

type Props = { accountId: string | null; disabled?: boolean };
type Visual = {
  kind: "summary" | "metric" | "bar" | "warning" | "tip";
  title: string;
  body: string;
  value: string | null;
  percent: number | null;
  items: Array<{ label: string; value: string; percent: number | null }>;
};
type ChatMessage = { role: "user" | "assistant"; content: string; visuals?: Visual[]; disclaimer?: string };

export function EmeraldAIChat({ accountId, disabled = false }: Props) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [remaining, setRemaining] = useState(3);
  const [loading, setLoading] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = message.trim();
    if (!text || loading || disabled || locked) return;
    setMessage("");
    setError(null);
    setMessages((current) => [...current, { role: "user", content: text }]);
    setLoading(true);
    try {
      const response = await chatWithEmeraldAI(accountId, text);
      setMessages((current) => [...current, { role: "assistant", content: response.reply, visuals: response.visuals, disclaimer: response.disclaimer }]);
      setRemaining(response.free_chat_prompts_remaining);
    } catch (requestError) {
      if ((requestError as { response?: { status?: number } })?.response?.status === 402) {
        setLocked(true);
        setError("Your 3 free prompts are used. Upgrade your plan to continue chatting.");
      } else {
        setError(getErrorMessage(requestError));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {open ? (
        <section className="emerald-chat-panel surface" aria-label="Emerald AI chat">
          <header className="emerald-chat-header">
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
            {messages.length === 0 ? <p className="emerald-chat-empty">Ask about diversification, concentration, cash exposure, gains, or your imported data.</p> : null}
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
                {item.disclaimer ? <p className="emerald-chat-disclaimer">{item.disclaimer}</p> : null}
              </div>
            ))}
            {loading ? <div className="emerald-chat-message emerald-chat-message-assistant">Emerald AI is reviewing your portfolio…</div> : null}
          </div>
          {error ? <p className="emerald-chat-error">{error}</p> : null}
          <div className="emerald-chat-disclosure">
            <strong>Educational information only — not investment advice.</strong>
            <span>Emerald AI does not recommend buying, selling, or holding securities. Verify information and consult a qualified professional before making decisions.</span>
          </div>
          <div className="emerald-chat-footer">
            <span className="emerald-chat-quota">{locked ? <LockKeyhole size={13} /> : null}{locked ? "Upgrade required" : `${remaining} free prompt${remaining === 1 ? "" : "s"} remaining`}</span>
            <form className="emerald-chat-composer" onSubmit={submit}>
              <input value={message} onChange={(event) => setMessage(event.target.value)} disabled={disabled || loading || locked} maxLength={1200} placeholder={disabled ? "Import portfolio data first" : "Ask Emerald AI…"} aria-label="Message Emerald AI" />
              <button className="command-button" type="submit" disabled={disabled || loading || locked || !message.trim()} aria-label="Send message"><Send size={16} /></button>
            </form>
          </div>
        </section>
      ) : null}
      <button className="emerald-chat-launcher command-button" type="button" onClick={() => setOpen((current) => !current)} aria-label="Chat with Emerald AI" title="Chat with Emerald AI"><MessageCircle size={20} /><span className="sr-only">Chat with Emerald AI</span></button>
    </>
  );
}
