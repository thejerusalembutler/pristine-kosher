// Parse a job's free-text work_scope into an explicit, per-line done/not-done
// checklist, and freeze a durable snapshot at file time. Pure (no I/O) so the
// actual logic is unit-testable.
//
// DESIGN RULES (all enforced + tested):
//  * One checklist line per non-blank line of work_scope, in order.
//  * DUPLICATES PRESERVED: two identical lines ("1 sink" / "1 sink") are two
//    distinct, independently checkable entries. The stable key is the LINE INDEX,
//    never the text — text-keying would collapse duplicates.
//  * EXPLICIT done/not-done: an entry is done only if the worker checked it.
//    Unchecked = NOT done. Nothing is auto-done; nothing is invented.
//  * Independent of the catalog/pricing checklist (items_done) — scope ticks live
//    in scope_snapshot and never touch items_done or pricing.
//  * Legacy jobs: empty/absent work_scope => empty checklist => no scope section.
//
// ⚠ The STALE-SNAPSHOT guard (rejecting a file when the office edited work_scope
// after the worker loaded it) must be ATOMIC with filing, in the blocked
// file_job_tx RPC. This module computes scopeHash so that guard can compare, but
// the atomic check itself is NOT active locally. Rollout stays blocked until that
// check is implemented and tested on real PostgreSQL. See the design doc.

export interface ScopeEntry {
  idx: number;      // stable position in the original work_scope (0-based)
  text: string;     // the exact line text (trimmed)
  done: boolean;    // explicit; false = not done
}

// Split work_scope into ordered, duplicate-preserving entries (all not-done).
export function parseScope(workScope: string | null | undefined): ScopeEntry[] {
  if (!workScope) return [];
  const out: ScopeEntry[] = [];
  const lines = String(workScope).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].trim();
    if (!text) continue;           // skip blank lines, but DO NOT renumber kept lines...
    out.push({ idx: i, text, done: false }); // ...idx is the ORIGINAL line position (stable)
  }
  return out;
}

// Apply the worker's checked indices (from page state) to the parsed entries.
// doneIdx is the set of original line indices the worker ticked.
export function applyChecks(entries: ScopeEntry[], doneIdx: Iterable<number>): ScopeEntry[] {
  const set = new Set<number>();
  for (const n of doneIdx) set.add(n);
  return entries.map((e) => ({ ...e, done: set.has(e.idx) }));
}

// A stable hash of the EXACT work_scope the worker saw, for the atomic stale
// check. Must match the DB side (md5 of the raw work_scope string, '' if none).
// (md5 is used only as a change-detector here, not for security.)
export function scopeHashInput(workScope: string | null | undefined): string {
  return workScope == null ? "" : String(workScope);
}

// Freeze the snapshot to persist at file time. Records the lines + their done
// state + the hash of the scope they were taken against + when. Completion is
// defined by THIS, never by a later-edited work_scope.
export interface ScopeSnapshot {
  lines: { idx: number; text: string; done: boolean }[];
  scope_hash_input: string;   // the raw work_scope string this snapshot was taken against
  submitted_at: string;       // ISO
}

export function freezeSnapshot(
  workScope: string | null | undefined,
  doneIdx: Iterable<number>,
  nowIso: string,
): ScopeSnapshot {
  const entries = applyChecks(parseScope(workScope), doneIdx);
  return {
    lines: entries.map((e) => ({ idx: e.idx, text: e.text, done: e.done })),
    scope_hash_input: scopeHashInput(workScope),
    submitted_at: nowIso,
  };
}

// Does the scope the worker saw still match what's in the DB now? The edge/RPC
// uses this to decide whether to re-confirm before filing. (The authoritative,
// race-free version is the md5 condition inside file_job_tx; this is the
// client-side pre-check mirror.)
export function scopeUnchanged(seenWorkScope: string | null | undefined, currentWorkScope: string | null | undefined): boolean {
  return scopeHashInput(seenWorkScope) === scopeHashInput(currentWorkScope);
}
