import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AgentAutopilotState,
  AgentBriefing,
  AgentDraftResult,
  AgentEvidence,
  AgentHealth,
  AgentTraceEntry,
} from '../types';

const AGENT_BASE = import.meta.env.VITE_AGENT_URL || 'http://localhost:8002';

export interface AskTurn {
  id: string;
  question: string;
  toolTrace: string[];
  answer: string;
  evidence: AgentEvidence[];
  modelChip: string;
  streaming: boolean;
}

export function useIonAgent() {
  const [health, setHealth] = useState<AgentHealth | null>(null);
  const [briefing, setBriefing] = useState<AgentBriefing | null>(null);
  const [briefingBusy, setBriefingBusy] = useState(false);
  const [autopilot, setAutopilot] = useState<AgentAutopilotState>({
    enabled: false,
    decisions: {},
    pre_drafts: {},
    activity: [],
  });
  const [trace, setTrace] = useState<AgentTraceEntry[]>([]);
  const [askHistory, setAskHistory] = useState<AskTurn[]>([]);
  const askAbortRef = useRef<AbortController | null>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const [hRes, aRes, tRes] = await Promise.all([
        fetch(`${AGENT_BASE}/agent/health`),
        fetch(`${AGENT_BASE}/agent/autopilot`),
        fetch(`${AGENT_BASE}/agent/trace`),
      ]);
      if (hRes.ok) setHealth(await hRes.json());
      if (aRes.ok) setAutopilot(await aRes.json());
      if (tRes.ok) {
        const td = await tRes.json();
        setTrace(td.trace || []);
      }
    } catch {
      /* agent offline — rules fallback handles UI */
    }
  }, []);

  useEffect(() => {
    fetchStatus();
    const id = window.setInterval(fetchStatus, 5000);
    return () => window.clearInterval(id);
  }, [fetchStatus]);

  useEffect(() => {
    let alive = true;
    let es: EventSource | null = null;
    let retryId: number | null = null;

    const connect = () => {
      if (!alive) return;
      es = new EventSource(`${AGENT_BASE}/agent/briefing/stream`);
      es.onmessage = (ev) => {
        if (!alive) return;
        try {
          const data: AgentBriefing = JSON.parse(ev.data);
          setBriefing(data);
        } catch {
          /* ignore */
        }
      };
      es.onerror = () => {
        es?.close();
        if (alive) retryId = window.setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      alive = false;
      if (retryId) window.clearTimeout(retryId);
      es?.close();
    };
  }, []);

  const refreshBriefing = useCallback(async () => {
    setBriefingBusy(true);
    try {
      const r = await fetch(`${AGENT_BASE}/agent/briefing?refresh=true`);
      if (r.ok) {
        setBriefing(await r.json());
        fetchStatus();
      }
    } finally {
      setBriefingBusy(false);
    }
  }, [fetchStatus]);

  const askIon = useCallback(async (question: string) => {
    const q = question.trim();
    if (!q) return;
    askAbortRef.current?.abort();
    const ctrl = new AbortController();
    askAbortRef.current = ctrl;

    const turnId = `ask_${Date.now()}`;
    setAskHistory((prev) => [
      ...prev.slice(-5),
      {
        id: turnId,
        question: q,
        toolTrace: [],
        answer: '',
        evidence: [],
        modelChip: '...',
        streaming: true,
      },
    ]);

    try {
      const res = await fetch(`${AGENT_BASE}/agent/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error('Ask failed');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let curEvent = 'message';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trimEnd();
          if (!line) {
            curEvent = 'message';
            continue;
          }
          if (line.startsWith('event:')) {
            curEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            const payload = JSON.parse(line.slice(5).trim());
            if (curEvent === 'trace') {
              setAskHistory((prev) =>
                prev.map((t) =>
                  t.id === turnId
                    ? { ...t, toolTrace: payload.steps || [], modelChip: payload.model_chip || t.modelChip }
                    : t,
                ),
              );
            } else if (curEvent === 'chunk') {
              setAskHistory((prev) =>
                prev.map((t) => (t.id === turnId ? { ...t, answer: t.answer + (payload.text || '') } : t)),
              );
            } else if (curEvent === 'done') {
              setAskHistory((prev) =>
                prev.map((t) =>
                  t.id === turnId
                    ? {
                        ...t,
                        answer: payload.answer || t.answer,
                        evidence: payload.evidence || [],
                        modelChip: payload.model_chip || t.modelChip,
                        toolTrace: payload.tool_trace || t.toolTrace,
                        streaming: false,
                      }
                    : t,
                ),
              );
            }
          }
        }
      }
      fetchStatus();
    } catch (err) {
      // A new question aborts the previous turn. That is not a service failure:
      // drop the superseded turn instead of reporting the agent as offline.
      if (err instanceof DOMException && err.name === 'AbortError') {
        setAskHistory((prev) => prev.filter((t) => t.id !== turnId));
        return;
      }
      setAskHistory((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                answer: `ION Agent service unreachable at ${AGENT_BASE}. Start services/agent/main.py to query live fleet state.`,
                modelChip: 'RULES · LLM offline',
                streaming: false,
              }
            : t,
        ),
      );
    }
  }, [fetchStatus]);

  const draftComms = useCallback(async (actionId: string, language: 'en' | 'hi' | 'mr'): Promise<AgentDraftResult | null> => {
    try {
      const r = await fetch(`${AGENT_BASE}/agent/draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action_id: actionId, language }),
      });
      if (!r.ok) return null;
      const data: AgentDraftResult = await r.json();
      fetchStatus();
      return data;
    } catch {
      return null;
    }
  }, [fetchStatus]);

  const toggleAutopilot = useCallback(async (enabled: boolean) => {
    try {
      const r = await fetch(`${AGENT_BASE}/agent/autopilot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (r.ok) setAutopilot(await r.json());
    } catch {
      /* ignore */
    }
  }, []);

  const logActivity = useCallback(
    async (payload: { kind: string; action_id?: string; vehicle_id?: string; message: string }) => {
      try {
        await fetch(`${AGENT_BASE}/agent/activity`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        fetchStatus();
      } catch {
        /* ignore */
      }
    },
    [fetchStatus],
  );

  const toggleForceFail = useCallback(async (enabled: boolean) => {
    try {
      const r = await fetch(`${AGENT_BASE}/agent/debug/force-fail`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (r.ok) setHealth(await r.json());
    } catch {
      /* ignore */
    }
  }, []);

  return {
    health,
    briefing,
    briefingBusy,
    refreshBriefing,
    askHistory,
    askIon,
    draftComms,
    autopilot,
    toggleAutopilot,
    logActivity,
    trace,
    toggleForceFail,
  };
}
