import { useState, type FormEvent } from "react";
import { Smile, Frown, Annoyed, Angry, Mail } from "lucide-react";
import { useSendFeedback } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { msg, useI18n } from "@/i18n";

export const SUPPORT_EMAIL = "support.cashchatter@gmail.com";
const moods = [
  { value: "happy", label: msg("Happy"), Icon: Smile },
  { value: "sad", label: msg("Sad"), Icon: Frown },
  { value: "confused", label: msg("Confused"), Icon: Annoyed },
  { value: "angry", label: msg("Angry"), Icon: Angry },
] as const;
type Mood = (typeof moods)[number]["value"];

export function FeedbackForm() {
  const { t } = useI18n();
  const [mood, setMood] = useState<Mood | null>(null);
  const [message, setMessage] = useState("");
  const [replyEmail, setReplyEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [failed, setFailed] = useState(false);
  const send = useSendFeedback({});
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!mood || send.isPending) return;
    setFailed(false); setSent(false);
    const text = message.trim(), email = replyEmail.trim();
    send.mutate({ data: { mood, ...(text ? { message: text } : {}), ...(email ? { replyEmail: email } : {}) } }, {
      onSuccess: () => { setSent(true); setMood(null); setMessage(""); setReplyEmail(""); },
      onError: () => setFailed(true),
    });
  };
  return <form onSubmit={submit} className="space-y-5" data-testid="form-feedback">
    <div role="radiogroup" aria-label={t("How are you feeling about Cash Chatter?")} className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      {moods.map(({ value, label, Icon }) => <button key={value} type="button" role="radio" aria-checked={mood === value} aria-label={t(label)} disabled={send.isPending} data-testid={`button-mood-${value}`} onClick={() => setMood(value)} className={`flex flex-col items-center gap-2 border p-4 text-sm disabled:opacity-50 ${mood === value ? "border-profit bg-profit/10 text-profit font-semibold" : "border-border hover:bg-secondary"}`}><Icon size={26} aria-hidden="true" />{label}</button>)}
    </div>
    <div><label htmlFor="feedback-message" className="block font-sans text-xs uppercase mb-2">{t("Message")} <span className="normal-case text-muted-foreground">{t("(optional)")}</span></label>
      <textarea id="feedback-message" data-testid="input-feedback-message" maxLength={3000} rows={5} disabled={send.isPending} value={message} onChange={e => setMessage(e.target.value)} placeholder={t("What happened, what were you trying to do, or what would make Cash Chatter better?")} className="w-full border border-border bg-card px-3 py-2 text-sm outline-none focus:border-primary disabled:opacity-50" />
      <p className="text-xs text-muted-foreground mt-1 numeric">{message.length}/3000</p></div>
    <div><label htmlFor="feedback-email" className="block font-sans text-xs uppercase mb-2">{t("Reply email")} <span className="normal-case text-muted-foreground">{t("(optional)")}</span></label>
      <Input id="feedback-email" data-testid="input-feedback-email" type="email" maxLength={254} disabled={send.isPending} value={replyEmail} onChange={e => setReplyEmail(e.target.value)} placeholder={t("you@example.com")} /></div>
    {sent && <p role="status" data-testid="status-feedback-success" className="bg-profit/10 text-profit p-3 text-sm">{t("Thank you. Your feedback has been sent to {email}.", { email: SUPPORT_EMAIL })}</p>}
    {failed && <p role="alert" data-testid="status-feedback-error" className="bg-destructive/10 text-destructive p-3 text-sm">{t("Delivery failed — we could not confirm your feedback was received. Your draft is kept. You can try again or email us directly at")} <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>}
    <Button type="submit" data-testid="button-send-feedback" disabled={!mood || send.isPending} className="w-full h-11 gap-2"><Mail size={16} />{send.isPending ? t("Sending…") : t("Send feedback")}</Button>
    {!mood && <p className="text-xs text-muted-foreground">{t("Pick a reaction to send.")}</p>}
  </form>;
}
