import { createExampleRoadmap } from './exampleRoadmap';
import { loadRoadmap, saveRoadmap, type RoadmapSnapshot } from './persistence';
import { whenEditable, type RoadmapAccess } from './roadmapAccess';

export function initializeRoadmap(access: RoadmapAccess, load = loadRoadmap) {
  const { snapshot, warning } = whenEditable(access, load) ?? {};
  const initial: RoadmapSnapshot = snapshot ?? (warning ? {
    items: [],
    markers: [],
    includeWeekends: false, boardMode: 'Detailed', view: 'Timeline',
  } : createExampleRoadmap(new Date()));
  return { initial, snapshot, warning, persist: whenEditable(access, () => saveRoadmap) };
}
