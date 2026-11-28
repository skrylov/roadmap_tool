import { createExampleRoadmap } from './exampleRoadmap';
import { serializeRoadmap } from './persistence';
import type { SharedRoadmapProvider } from './sharedRoadmap';

export const loadDemoRoadmap: SharedRoadmapProvider = async (id) => {
  await new Promise((resolve) => setTimeout(resolve, id === 'slow' ? 7000 : 600));
  if (id === 'invalid') return new Blob(['{"version":1,"items":null}']);
  if (id !== 'demo' && id !== 'slow') throw new Error('Demo roadmap unavailable');

  const example = createExampleRoadmap(new Date());
  return new Blob([serializeRoadmap({ ...example, name: 'Shared example roadmap' })]);
};
