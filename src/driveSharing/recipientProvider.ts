import { DriveAccessError, DriveNetworkError, DriveServiceError, DriveUnavailableError } from '../driveProvider';
import type { SharedRoadmapProvider } from '../sharedRoadmap';
import type { SharingService } from './service';

export function withPublicDriveRetrieval(service: SharingService, provider: SharedRoadmapProvider): SharingService {
  return {
    ...service,
    async retrieve(fileId, authorization) {
      if (authorization) return service.retrieve(fileId, authorization);
      try {
        return { ok: true, value: await provider(fileId) };
      } catch (error) {
        return { ok: false, reason: error instanceof DriveAccessError ? 'restricted'
          : error instanceof DriveNetworkError ? 'network'
          : error instanceof DriveUnavailableError ? 'unavailable'
          : error instanceof DriveServiceError ? 'service' : 'invalid' };
      }
    },
  };
}
