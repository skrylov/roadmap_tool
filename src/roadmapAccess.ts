export type RoadmapAccess = 'editable' | 'read-only';

export function whenEditable<T>(access: RoadmapAccess, action: () => T): T | undefined {
  if (access === 'editable') return action();
}
