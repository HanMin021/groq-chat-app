import { describe, expect, it } from 'vitest';
import { liveAudience, typingAudience } from './live.js';

describe('liveAudience', () => {
  const screens = [
    { userId: 3, isAgent: true }, // agent
    { userId: 5, isAgent: true }, // another agent
    { userId: 4, isAgent: false }, // the case's customer
    { userId: 9, isAgent: false }, // a different customer
  ];

  it('tells every agent and only the customer who owns the case', () => {
    expect(liveAudience(screens, 4).map((s) => s.userId)).toEqual([3, 5, 4]);
  });

  it('tells only agents when the case is not found', () => {
    expect(liveAudience(screens, null).map((s) => s.userId)).toEqual([3, 5]);
  });

  it('includes every open tab of the same customer', () => {
    const tabs = [...screens, { userId: 4, isAgent: false }];
    expect(liveAudience(tabs, 4).filter((s) => s.userId === 4)).toHaveLength(2);
  });
});

describe('typingAudience', () => {
  const screens = [
    { userId: 3, isAgent: true }, // the agent typing
    { userId: 5, isAgent: true }, // another agent
    { userId: 4, isAgent: false }, // the case's customer
    { userId: 9, isAgent: false }, // a different customer
  ];
  const ids = (list: { userId: number }[]) => list.map((s) => s.userId);

  it('shows an agent typing to the customer and other agents, not to themselves', () => {
    expect(ids(typingAudience(screens, 4, 3, true))).toEqual([5, 4]);
  });

  it('shows a customer typing to agents only', () => {
    expect(ids(typingAudience(screens, 4, 4, false))).toEqual([3, 5]);
  });

  it('never tells a different customer', () => {
    expect(ids(typingAudience(screens, 4, 3, true))).not.toContain(9);
    expect(ids(typingAudience(screens, 4, 4, false))).not.toContain(9);
  });
});
