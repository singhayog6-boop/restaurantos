import React, { useEffect, useState } from 'react';

/**
 * Destructive-action confirmation that replaces `window.prompt`.
 *
 * The operator types an exact phrase (e.g. `DELETE tenant-slug`) before the confirm
 * button unlocks — the same safety rail as the old native prompt, but rendered in the
 * app's own design system with proper focus, escape-to-close and busy states.
 */
export interface PhraseConfirmConfig {
  title: string;
  description: React.ReactNode;
  phrase: string;
  confirmLabel?: string;
  /** Optional extra JSX rendered below the description (e.g. selection checklist). */
  extra?: React.ReactNode;
  /** Runs the destructive action with the typed phrase; resolves when finished. */
  run: (phrase: string) => Promise<void> | void;
}

interface PhraseConfirmModalProps {
  config: PhraseConfirmConfig | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (config: PhraseConfirmConfig, phrase: string) => void;
}

export function PhraseConfirmModal({ config, busy = false, onCancel, onConfirm }: PhraseConfirmModalProps) {
  const [typed, setTyped] = useState('');

  useEffect(() => {
    if (config) setTyped('');
  }, [config]);

  useEffect(() => {
    if (!config) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [config, busy, onCancel]);

  if (!config) return null;
  const matches = typed.trim() === config.phrase;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="phrase-confirm-title"
        className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="phrase-confirm-title" className="font-bold text-sm text-neutral-900">{config.title}</h3>
            <div className="text-xs text-neutral-500 mt-1 leading-relaxed">{config.description}</div>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={() => { if (!busy) onCancel(); }}
            className="text-neutral-400 hover:text-neutral-800 text-lg leading-none cursor-pointer"
          >
            ×
          </button>
        </div>

        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 leading-relaxed">
          This cannot be undone. Type <strong className="font-mono select-all">{config.phrase}</strong> exactly to confirm.
        </div>

        {config.extra && <div className="mt-4">{config.extra}</div>}

        <input
          autoFocus
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          disabled={busy}
          spellCheck={false}
          autoComplete="off"
          aria-label="Confirmation phrase"
          placeholder={config.phrase}
          className="w-full px-3.5 py-2.5 rounded-lg border border-neutral-300 bg-white font-mono text-sm text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-rose-600/30 focus:border-rose-500 transition disabled:opacity-60"
        />

        <div className="flex gap-2 justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="px-4 py-2 min-h-9 rounded-lg border border-neutral-300 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(config, typed.trim())}
            disabled={!matches || busy}
            className="px-4 py-2 min-h-9 rounded-lg text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {busy ? 'Working…' : config.confirmLabel || 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default PhraseConfirmModal;
