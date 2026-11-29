import { useEffect, useState } from 'react';
import type { AgentDraftResult, DispatchAction } from '../types';
import { Button, Sticker, Window } from './ui';

interface CommsDraftModalProps {
  action: DispatchAction;
  initialDraft?: AgentDraftResult | null;
  onGenerateDraft: (actionId: string, lang: 'en' | 'hi' | 'mr') => Promise<AgentDraftResult | null>;
  onMarkSent: (action: DispatchAction, lang: 'en' | 'hi' | 'mr', draft: AgentDraftResult) => void;
  onClose: () => void;
}

const LANGS: { id: 'en' | 'hi' | 'mr'; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'hi', label: 'हिंदी' },
  { id: 'mr', label: 'मराठी' },
];

export function CommsDraftModal({
  action,
  initialDraft,
  onGenerateDraft,
  onMarkSent,
  onClose,
}: CommsDraftModalProps) {
  const [lang, setLang] = useState<'en' | 'hi' | 'mr'>('en');
  const [draft, setDraft] = useState<AgentDraftResult | null>(initialDraft ?? null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    let alive = true;
    if (lang === 'en' && initialDraft) {
      setDraft(initialDraft);
      return;
    }
    setLoading(true);
    setSent(false);
    onGenerateDraft(action.action_id, lang).then((res) => {
      if (!alive) return;
      if (res) setDraft(res);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [action.action_id, initialDraft, lang, onGenerateDraft]);

  const copyAll = () => {
    if (!draft) return;
    const text = [
      `DRIVER (${lang.toUpperCase()}): ${draft.driver_message}`,
      ...draft.customer_notices.map((c) => `CUSTOMER (${c.stop_id}): ${c.message}`),
      `OPS LOG: ${draft.ops_log}`,
    ].join('\n\n');
    navigator.clipboard?.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-night/55 p-4">
      <Window
        title={`COMMS_DRAFTS // ${action.primary_vehicle_id} (${action.action_id})`}
        headerTone="ink"
        collapsible={false}
        onClose={onClose}
        badge={
          draft && (
            <span className="rounded-[5px] border border-paper/40 bg-paper/15 px-1.5 py-0.5 font-mono text-[9px] font-bold">
              {draft.model_chip}
            </span>
          )
        }
        className="w-full max-w-[540px]"
        bodyClassName="p-4 space-y-3 bg-paper max-h-[80vh] overflow-y-auto no-scrollbar"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-bold uppercase text-muted">
            Driver Message Language
          </span>
          <div className="flex gap-1">
            {LANGS.map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setLang(l.id)}
                className={`rounded-[7px] border-2 border-ink px-2.5 py-1 font-mono text-[10px] font-bold cursor-pointer ${
                  lang === l.id ? 'bg-chartreuse text-ink' : 'bg-stone text-ink hover:bg-paper'
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>

        {loading || !draft ? (
          <div className="rounded-[10px] border-2 border-ink bg-stone p-4 font-mono text-[11px] text-muted">
            Drafting grounded driver &amp; customer comms…
          </div>
        ) : (
          <>
            <div className="rounded-[10px] border-2 border-ink bg-stone p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[9px] font-bold uppercase text-muted">
                  Driver Dispatch Note
                </span>
                <Sticker tone="sage" tilt={0} className="text-[8px]">
                  SANDBOX ONLY
                </Sticker>
              </div>
              <p className="text-[13px] font-semibold leading-snug text-ink">{draft.driver_message}</p>
            </div>

            <div className="space-y-1.5">
              <span className="font-mono text-[9px] font-bold uppercase text-muted">
                Customer Delay / Handoff Notices ({draft.customer_notices.length})
              </span>
              {draft.customer_notices.map((c, idx) => (
                <div key={idx} className="rounded-[9px] border border-ink bg-paper p-2.5 text-[12px]">
                  <span className="font-mono text-[9px] font-bold uppercase text-muted mr-2">
                    [{c.stop_id}]
                  </span>
                  <span>{c.message}</span>
                </div>
              ))}
            </div>

            <div className="rounded-[8px] border border-ink bg-ink text-paper px-3 py-2 font-mono text-[10px]">
              <span className="text-chartreuse font-bold mr-1.5">OPS LOG:</span>
              <span>{draft.ops_log}</span>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-ink/20 pt-2.5">
              <Button variant="stone" size="sm" onClick={copyAll}>
                <span>{copied ? 'COPIED ✓' : 'COPY ALL'}</span>
              </Button>
              <Button
                variant={sent ? 'paper' : 'primary'}
                size="sm"
                disabled={sent}
                onClick={() => {
                  setSent(true);
                  onMarkSent(action, lang, draft);
                }}
              >
                <span>{sent ? 'SENT (SANDBOX LOGGED) ✓' : 'SEND SIMULATED'}</span>
              </Button>
            </div>
          </>
        )}
      </Window>
    </div>
  );
}
