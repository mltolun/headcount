import { useState } from 'react';
import { post } from '../api';
import { decisionMessage, friendlyError, type DecisionResponse } from '../utils';
import { useToast } from './ui';

/** Approve or reject a request. `busy` is "<id>:<decision>" while one is being sent. */
export function useDecision(onDecided: (approvalId: string) => unknown) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function decide(approvalId: string, decision: 'approved' | 'rejected', note: string) {
    setBusy(`${approvalId}:${decision}`);
    try {
      const res = await post<DecisionResponse>(`/api/approvals/${approvalId}/decide`, {
        decision,
        note: note.trim() || null,
      });
      toast.success(decisionMessage(res));
      await onDecided(approvalId);
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(null);
    }
  }

  return { busy, decide };
}
