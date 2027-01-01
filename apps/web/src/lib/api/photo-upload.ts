/** True for the cover and dish photo uploads, the only requests allowed a body over 1 MiB. */
export function isPhotoUpload(method: string, path: readonly string[]): boolean {
  if (method !== 'POST') return false;
  const joined = path.join('/');
  return (
    joined === 'partner/restaurant/photo' || /^partner\/menu\/items\/[^/]+\/photo$/.test(joined)
  );
}
