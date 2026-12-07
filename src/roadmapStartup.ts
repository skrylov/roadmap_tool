import { createExampleRoadmap } from './exampleRoadmap';
import { loadRoadmap, saveRoadmap, type RoadmapSnapshot } from './persistence';
import { whenEditable, type RoadmapAccess } from './roadmapAccess';

export type RoadmapStartup = {
  initial: RoadmapSnapshot;
  snapshot?: RoadmapSnapshot;
  warning?: string;
  revision?: string;
  persist?: typeof saveRoadmap;
};

export function initializeRoadmap(access: RoadmapAccess, load = loadRoadmap): RoadmapStartup {
  const { snapshot, revision, warning } = whenEditable(access, load) ?? {};
  const initial: RoadmapSnapshot = snapshot ?? (warning ? {
    items: [],
    markers: [],
    includeWeekends: false, boardMode: 'Detailed', view: 'Timeline',
  } : createExampleRoadmap(new Date()));
  return { initial, snapshot, revision, warning, persist: whenEditable(access, () => saveRoadmap) };
}
