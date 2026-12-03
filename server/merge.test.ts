import { describe, expect, it } from 'vitest';
import { mergeNote, mergeProblem, rankCandidates, type MergeCase } from './merge.js';

const dup: MergeCase = { id: 18, user_id: 4, status: 'open', merged_into: null };
const main: MergeCase = { id: 17, user_id: 4, status: 'in_progress', merged_into: null };

describe('mergeProblem', () => {
  it('allows two cases of the same customer', () => {
    expect(mergeProblem(dup, main)).toBeNull();
  });

  it('allows merging into a closed case', () => {
    expect(mergeProblem(dup, { ...main, status: 'closed' })).toBeNull();
  });

  it('refuses a missing case', () => {
    expect(mergeProblem(null, main)).toBe('Case not found');
    expect(mergeProblem(dup, null)).toMatch(/no case with that number/);
  });

  it('refuses merging a case into itself', () => {
    expect(mergeProblem(dup, dup)).toMatch(/into itself/);
  });

  it('refuses cases of different customers', () => {
    expect(mergeProblem(dup, { ...main, user_id: 2 })).toMatch(/same customer/);
  });

  it('refuses a case that was already merged', () => {
    expect(mergeProblem({ ...dup, merged_into: 17 }, main)).toMatch(/already merged into case #17/);
  });

  it('refuses merging into a merged case and names the case to use', () => {
    expect(mergeProblem(dup, { ...main, merged_into: 9 })).toMatch(/Merge into that case instead/);
    expect(mergeProblem(dup, { ...main, merged_into: 9 })).toMatch(/#9/);
  });
});

describe('mergeNote', () => {
  it('keeps the duplicate title and description', () => {
    const note = mergeNote({ id: 18, title: 'No audio', description: 'Callers cannot hear us' });
    expect(note).toContain('Merged from case #18: No audio');
    expect(note).toContain('Callers cannot hear us');
  });

  it('fits in an internal note', () => {
    expect(mergeNote({ id: 1, title: 't', description: 'x'.repeat(9000) }).length).toBe(5000);
  });
});

describe('rankCandidates', () => {
  const current = { id: 18, title: 'One-way audio on calls', description: 'Callers cannot hear agents' };
  const others = [
    { id: 20, title: 'Report is empty', description: 'Daily report shows no data', status: 'open', created_at: new Date('2026-12-02') },
    { id: 17, title: 'Calls have one-way audio', description: 'Agents hear callers, callers hear nothing', status: 'open', created_at: new Date('2026-11-30') },
    { id: 18, title: 'One-way audio on calls', description: 'Callers cannot hear agents', status: 'open', created_at: new Date('2026-12-03') },
  ];

  it('puts likely duplicates first, then the newest', () => {
    const ranked = rankCandidates(current, others);
    expect(ranked.map((c) => c.id)).toEqual([17, 20]);
    expect(ranked[0]!.likely_duplicate).toBe(true);
    expect(ranked[1]!.likely_duplicate).toBe(false);
  });

  it('never offers the case itself and hides descriptions', () => {
    const ranked = rankCandidates(current, others);
    expect(ranked.some((c) => c.id === 18)).toBe(false);
    expect(ranked[0]).not.toHaveProperty('description');
  });
});
