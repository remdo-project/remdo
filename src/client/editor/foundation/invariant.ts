import { useSyncExternalStore } from 'react';

interface InvariantPayload {
  message: string;
  context?: Record<string, unknown>;
}

interface InvariantStatusSnapshot {
  hasWarning: boolean;
}

const invariantListeners = new Set<() => void>();
let invariantStatus: InvariantStatusSnapshot = { hasWarning: false };

function notifyInvariantListeners() {
  for (const listener of invariantListeners) {
    listener();
  }
}

function subscribeInvariantStatus(listener: () => void) {
  invariantListeners.add(listener);
  return () => invariantListeners.delete(listener);
}

function getInvariantStatusSnapshot(): InvariantStatusSnapshot {
  return invariantStatus;
}

function useInvariantStatus(): InvariantStatusSnapshot {
  return useSyncExternalStore(
    subscribeInvariantStatus,
    getInvariantStatusSnapshot,
    getInvariantStatusSnapshot
  );
}

export function reportInvariant(payload: InvariantPayload): void {
  const label = `runtime.invariant ${payload.message}`.trim();
  console.error(label);

  if (!invariantStatus.hasWarning) {
    invariantStatus = { hasWarning: true };
    notifyInvariantListeners();
  }
}

export function useInvariantWarning(): boolean {
  return useInvariantStatus().hasWarning;
}
