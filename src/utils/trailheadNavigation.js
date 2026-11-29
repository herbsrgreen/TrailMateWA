export function getTrailheadNavigationUrl(trailhead) {
  if (
    !Number.isFinite(trailhead?.latitude) ||
    !Number.isFinite(trailhead?.longitude)
  ) {
    return null;
  }

  return `https://www.google.com/maps/dir/?api=1&destination=${trailhead.latitude},${trailhead.longitude}`;
}
