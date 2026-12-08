export function getGoogleMapsDirectionsUrl(destination) {
  if (
    !Number.isFinite(destination?.latitude) ||
    !Number.isFinite(destination?.longitude)
  ) {
    return null;
  }

  return `https://www.google.com/maps/dir/?api=1&destination=${destination.latitude},${destination.longitude}`;
}

export function getTrailheadNavigationUrl(trailhead) {
  return getGoogleMapsDirectionsUrl(trailhead);
}
