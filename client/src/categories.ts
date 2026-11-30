// What a case is about. The same list is on the server (cases.ts) and in
// database/schema.sql.
export const CATEGORIES = [
  'login',
  'audio',
  'routing',
  'reports',
  'upgrades',
  'licences',
  'other',
] as const;

export type CaseCategory = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<CaseCategory, string> = {
  login: 'Login & accounts',
  audio: 'Audio & call quality',
  routing: 'Routing & queues',
  reports: 'Reports & dashboards',
  upgrades: 'Upgrades & patches',
  licences: 'Licences & contracts',
  other: 'Other',
};

export function categoryLabel(category: string | null | undefined): string {
  return CATEGORY_LABELS[category as CaseCategory] ?? 'Other';
}
