export function driveSharingMode(search: string): 'scenarios' | 'mock' | undefined {
  const flag = new URLSearchParams(search).get('drive-sharing');
  if (flag === 'mock' || flag === 'scenarios') return flag;
}
