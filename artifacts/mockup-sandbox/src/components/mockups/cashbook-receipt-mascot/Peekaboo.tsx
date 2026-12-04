import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, ScanLine } from "lucide-react";
import "./_group.css";
import "./peekaboo.css";

function ReceiptBuddy({ shy, size = "scan" }: { shy: boolean; size?: "scan" | "hero" }) {
  const gradientPrefix = useId().replace(/:/g, "");
  const bodyGradient = `${gradientPrefix}-body`;
  const bellyGradient = `${gradientPrefix}-belly`;
  const irisGradient = `${gradientPrefix}-iris`;
  const dimensions = size === "hero" ? { width: 178, height: 206 } : { width: 84, height: 97 };
  return (
    <svg
      className={`receipt-buddy receipt-buddy--${size}${shy ? " is-shy" : ""}`}
      width={dimensions.width}
      height={dimensions.height}
      viewBox="0 0 64 76"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={bodyGradient} x1="14" y1="7" x2="51" y2="66" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFF35C" />
          <stop offset=".52" stopColor="#FFDF36" />
          <stop offset="1" stopColor="#FFC72D" />
        </linearGradient>
        <linearGradient id={bellyGradient} x1="20" y1="42" x2="44" y2="55" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFF8C7" />
          <stop offset="1" stopColor="#FFEAA0" />
        </linearGradient>
        <radialGradient id={irisGradient} cx="35%" cy="27%" r="76%">
          <stop offset="0" stopColor="#BDF8FF" />
          <stop offset=".3" stopColor="#53D4DB" />
          <stop offset=".58" stopColor="#8174E8" />
          <stop offset="1" stopColor="#352459" />
        </radialGradient>
      </defs>
      <g className="receipt-buddy__sparkles" fill="#FFFDF1">
        <path d="m6 19 1.4 3.7L11 24l-3.6 1.4L6 29l-1.4-3.6L1 24l3.6-1.3L6 19Z" />
        <path d="m58 31 .9 2.2 2.1.8-2.1.9L58 36l-.8-2.1-2.2-.9 2.2-.8.8-2.2Z" />
      </g>
      <ellipse cx="32" cy="70" rx="20" ry="3" fill="#68441B" opacity=".13" />
      <g className="receipt-buddy__pose">
        <g className="receipt-buddy__arms-rest">
          <path d="M14 34C7 34 4 40 7 46c2 5 7 5 13 1" fill={`url(#${bodyGradient})`} stroke="#A85E17" strokeWidth="1.5" />
          <path d="M50 34c7 0 10 6 7 12-2 5-7 5-13 1" fill={`url(#${bodyGradient})`} stroke="#A85E17" strokeWidth="1.5" />
        </g>
        <path
          className="receipt-buddy__body"
          d="M32 6C16 6 5 17 5 32c0 9.5 4.5 16.8 13 22.4v2.3c0 5.3 3.2 8.2 7.8 8.2 3 0 5-1.3 6.2-4.3 1.2 3 3.3 4.3 6.2 4.3 4.6 0 7.8-2.9 7.8-8.2v-2.3c8.5-5.6 13-12.9 13-22.4C59 17 48 6 32 6Z"
          fill={`url(#${bodyGradient})`}
          stroke="#9B5818"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <ellipse cx="32" cy="48" rx="17.5" ry="8.5" fill={`url(#${bellyGradient})`} />
        <g className="receipt-buddy__eyes">
          <ellipse cx="23.2" cy="29" rx="8.5" ry="10" fill="#FFFEFF" stroke="#583A55" strokeWidth="1.35" />
          <ellipse cx="40.8" cy="29" rx="8.5" ry="10" fill="#FFFEFF" stroke="#583A55" strokeWidth="1.35" />
          <g className="receipt-buddy__pupils">
            <g>
              <ellipse cx="23.7" cy="30" rx="5.8" ry="7.2" fill={`url(#${irisGradient})`} />
              <ellipse cx="41.3" cy="30" rx="5.8" ry="7.2" fill={`url(#${irisGradient})`} />
              <ellipse cx="24.1" cy="31" rx="3.4" ry="4.5" fill="#211B3C" />
              <ellipse cx="41.7" cy="31" rx="3.4" ry="4.5" fill="#211B3C" />
              <circle cx="21.8" cy="26.2" r="2.1" fill="white" />
              <circle cx="39.4" cy="26.2" r="2.1" fill="white" />
              <circle cx="27.1" cy="29.7" r="1" fill="white" />
              <circle cx="44.7" cy="29.7" r="1" fill="white" />
              <ellipse cx="26.4" cy="34.3" rx="1.7" ry=".9" fill="#9AF5F0" opacity=".95" />
              <ellipse cx="44" cy="34.3" rx="1.7" ry=".9" fill="#9AF5F0" opacity=".95" />
            </g>
          </g>
          <g className="receipt-buddy__lashes" stroke="#583A37" strokeWidth="1.3" strokeLinecap="round">
            <path d="m16.8 22-1.8-2" />
            <path d="m19.3 20-.6-2.4" />
            <path d="m47.2 22 1.8-2" />
            <path d="m44.7 20 .6-2.4" />
          </g>
        </g>
        <g className="receipt-buddy__arms-shy" fill={`url(#${bodyGradient})`} stroke="#A85E17" strokeWidth="1.5" strokeLinecap="round">
          <path d="M14.5 42c1.2-7.3 3.6-12.1 8.2-13.7" />
          <path d="M49.5 42c-1.2-7.3-3.6-12.1-8.2-13.7" />
          <ellipse cx="23.4" cy="28.7" rx="3" ry="3.5" />
          <ellipse cx="40.6" cy="28.7" rx="3" ry="3.5" />
        </g>
        <ellipse cx="14.4" cy="39.1" rx="3.2" ry="2.1" fill="#F28D9A" opacity=".78" />
        <ellipse cx="49.6" cy="39.1" rx="3.2" ry="2.1" fill="#F28D9A" opacity=".78" />
        <circle cx="13.5" cy="38.4" r=".7" fill="#FFD9D8" />
        <circle cx="48.7" cy="38.4" r=".7" fill="#FFD9D8" />
        <path className="receipt-buddy__smile" d="M22 40c2.2 10 17.8 10 20 0-2.3 6-17.7 6-20 0Z" fill="#63362E" />
        <path className="receipt-buddy__tongue" d="M28 46c2.1 2.2 5.9 2.2 8 0" stroke="#F18B9A" strokeWidth="2" strokeLinecap="round" />
        <ellipse className="receipt-buddy__surprise" cx="32" cy="43" rx="2.7" ry="3.8" fill="#63362E" />
        <g className="receipt-buddy__bow" stroke="#5879B4" strokeWidth="1.1" strokeLinejoin="round">
          <path d="M43 10c-2.7-4.2-7.2-4-7.4-.8-.2 2.6 3.8 3.7 7.4 2.6 3.6 1.1 7.6 0 7.4-2.6-.2-3.2-4.7-3.4-7.4.8Z" fill="#83D3FF" />
          <circle cx="43" cy="10.2" r="1.8" fill="#FFD65A" />
        </g>
        <g className="receipt-buddy__feet" stroke="#A85E17" strokeWidth="1.4" strokeLinejoin="round">
          <path d="M25.2 63v3.1c-3 .1-4.6 1-4.4 2.4.2 1.1 3.4 1.3 7.5.5l2-.4v-5.3" fill="#F5A1A7" />
          <path d="M38.8 63v3.1c3 .1 4.6 1 4.4 2.4-.2 1.1-3.4 1.3-7.5.5l-2-.4v-5.3" fill="#F5A1A7" />
        </g>
      </g>
    </svg>
  );
}

export function Peekaboo() {
  const [shy, setShy] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  const startScan = () => {
    setShy(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setShy(false);
      timer.current = null;
    }, 1000);
  };

  return (
    <main className="min-h-screen bg-background text-foreground flex items-center justify-center p-4">
      <div className="w-full max-w-[660px] space-y-3">
        <section className="dashboard-buddy-panel flex flex-col-reverse items-center justify-between gap-5 border border-[#E9C54B] bg-[#FFF2B3] px-5 py-5 text-[#39290B] sm:flex-row sm:px-8 sm:py-7">
          <div className="w-full max-w-[390px]">
            <p className="font-sans text-[10px] font-bold uppercase tracking-[0.16em] text-[#876000]">Quick receipt entry</p>
            <h1 className="mt-2 font-sans text-xl font-bold tracking-tight sm:text-2xl">Meet your receipt buddy</h1>
            <p className="mt-2 max-w-sm font-sans text-xs leading-relaxed text-[#5E4B1D]">Snap a bill, review the details it finds, and save the entry when it looks right.</p>
            <button type="button" onClick={startScan} className="mt-4 inline-flex items-center gap-2 bg-[#39290B] px-3.5 py-2.5 font-sans text-xs font-semibold text-white">
              Open receipt scanner <ArrowRight size={14} />
            </button>
          </div>
          <div className="dashboard-buddy-art">
            <button type="button" onClick={startScan} aria-label="Tap the buddy to watch it fold shyly" title="Tap to see the shy fold">
              <ReceiptBuddy size="hero" shy={shy} />
            </button>
          </div>
        </section>
        <section className="border border-border bg-card p-3">
          <p className="mb-2 font-sans text-[10px] uppercase tracking-widest text-muted-foreground">Bill / Receipt Photo (optional)</p>
          <div className="flex items-center gap-3">
            <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center border border-dashed border-border bg-background">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-muted-foreground">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
              <span className="mt-1 font-sans text-[8px] text-muted-foreground">No Photo</span>
            </div>
            <div className="flex flex-col gap-2">
              <button type="button" className="border border-primary bg-card px-4 py-2 font-sans text-xs">Attach Photo</button>
              <div className="flex items-center gap-2">
                <button type="button" onClick={startScan} className="inline-flex items-center gap-2 border border-border bg-card px-4 py-2 font-sans text-xs">
                  <ScanLine size={14} /> Scan Receipt
                </button>
                <ReceiptBuddy shy={shy} />
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
