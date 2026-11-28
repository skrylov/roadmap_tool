export type DriveReference = { id: string; resourcekey?: string };

function isDriveToken(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[^A-Za-z0-9_-]/.test(value);
}

export function parseDriveReference(value: unknown): DriveReference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { id, resourcekey } = value as Record<string, unknown>;
  if (Object.keys(value).some((key) => key !== 'id' && key !== 'resourcekey') ||
    !isDriveToken(id) || (resourcekey !== undefined && !isDriveToken(resourcekey))) return null;
  return { id, resourcekey };
}
