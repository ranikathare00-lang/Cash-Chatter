import "./_group.css";
import { ScanLine } from "lucide-react";

export function Current() {
  return (
    <main className="min-h-screen bg-background text-foreground flex items-center justify-center p-5">
      <section className="w-full max-w-[380px] border border-border bg-card p-3">
        <p className="block mb-2 font-sans text-[10px] uppercase tracking-widest text-muted-foreground">
          Bill / Receipt Photo (optional)
        </p>
        <div className="flex items-center gap-3">
          <div className="w-16 h-16 shrink-0 border border-dashed border-border bg-background flex flex-col items-center justify-center">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-muted-foreground">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
            <span className="mt-1 font-sans text-[8px] text-muted-foreground">No Photo</span>
          </div>
          <div className="flex flex-col gap-2">
            <button type="button" className="border border-primary bg-card px-4 py-2 font-sans text-xs">
              Attach Photo
            </button>
            <div className="flex items-center gap-2">
              <button type="button" className="inline-flex items-center gap-2 border border-border bg-card px-4 py-2 font-sans text-xs">
                <ScanLine size={14} /> Scan Receipt
              </button>
              <svg
                className="current-receipt-mascot shrink-0"
                width="28"
                height="30"
                viewBox="0 0 28 30"
                fill="none"
                aria-hidden="true"
                focusable="false"
              >
                <g>
                  <path d="M5 3.5h18v20l-3 2-3-2-3 2-3-2-3 2-3-2V3.5Z" fill="#F5D98B" stroke="#9A7432" strokeWidth="1.3" strokeLinejoin="round" />
                  <path d="M9 8h10M9 11h6" stroke="#C4A65E" strokeWidth="1" strokeLinecap="round" />
                  <g className="current-receipt-mascot-eyes" fill="#433B2C">
                    <ellipse cx="11" cy="16" rx="1.05" ry="1.35" />
                    <ellipse cx="17" cy="16" rx="1.05" ry="1.35" />
                  </g>
                  <path className="current-receipt-mascot-mouth" d="M12.2 19.1c.9.7 2.7.7 3.6 0" stroke="#72562C" strokeWidth="1" strokeLinecap="round" />
                  <ellipse className="current-receipt-mascot-surprise" cx="14" cy="19" rx="1.1" ry="1.5" fill="#72562C" />
                </g>
              </svg>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
