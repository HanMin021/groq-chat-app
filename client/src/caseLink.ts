// Links in emails open a case with …/?case=12. These read and clear it.

// The case number in the address, e.g. 12 for …/?case=12, or null.
export function caseFromAddress(): number | null {
  const value = Number(new URLSearchParams(window.location.search).get('case'));
  return Number.isInteger(value) && value > 0 ? value : null;
}

// Take ?case=… out of the address once it has been used, so a refresh
// later does not jump back to it.
export function clearCaseFromAddress(): void {
  const url = new URL(window.location.href);
  if (url.searchParams.has('case')) {
    url.searchParams.delete('case');
    window.history.replaceState(null, '', url);
  }
}
