// "Someone else is viewing this case": which agents have a case open right now.
// Each open case screen says "I'm here" every few seconds; an agent who stops
// saying it (closed the tab, lost the connection) drops off after VIEWING_TTL_MS.
// Kept in memory, so it is per server: fine for one server process.

export const VIEWING_TTL_MS = 40 * 1000;

type Viewer = { email: string; seenAt: number };

export class CasePresence {
  private cases = new Map<number, Map<number, Viewer>>();

  // The agent has the case open. Returns true if they were not shown before
  // (so the other agents should be told).
  see(caseId: number, userId: number, email: string, now: number): boolean {
    let viewers = this.cases.get(caseId);
    if (!viewers) {
      viewers = new Map();
      this.cases.set(caseId, viewers);
    }
    const before = viewers.get(userId);
    const isNew = !before || now - before.seenAt > VIEWING_TTL_MS;
    viewers.set(userId, { email, seenAt: now });
    return isNew;
  }

  // The agent closed the case. Returns true if they were shown before.
  leave(caseId: number, userId: number): boolean {
    const viewers = this.cases.get(caseId);
    if (!viewers?.delete(userId)) return false;
    if (viewers.size === 0) this.cases.delete(caseId);
    return true;
  }

  // Who has the case open right now, by email, in the order they arrived.
  viewers(caseId: number, now: number): { userId: number; email: string }[] {
    const viewers = this.cases.get(caseId);
    if (!viewers) return [];
    return [...viewers]
      .filter(([, v]) => now - v.seenAt <= VIEWING_TTL_MS)
      .map(([userId, v]) => ({ userId, email: v.email }));
  }

  // Forgets agents who stopped checking in. Returns the cases whose list of
  // viewers changed.
  expire(now: number): number[] {
    const changed: number[] = [];
    for (const [caseId, viewers] of this.cases) {
      let removed = false;
      for (const [userId, v] of viewers) {
        if (now - v.seenAt > VIEWING_TTL_MS) {
          viewers.delete(userId);
          removed = true;
        }
      }
      if (viewers.size === 0) this.cases.delete(caseId);
      if (removed) changed.push(caseId);
    }
    return changed;
  }
}
