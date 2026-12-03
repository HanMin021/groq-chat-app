import { describe, expect, it } from 'vitest';
import { liveAudience } from './live.js';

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
