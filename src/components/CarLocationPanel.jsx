function CarLocationPanel({
  savedCarLocation,
  saveCarLocation,
  showSavedCarLocation,
  setShowSavedCarLocation,
  hasCoordinates,
  coordinates,
  isReturningToCar,
  onToggleReturnToCar,
  bearingToCar,
  navigationUrl,
}) {
  return (
    <section>
      <button onClick={saveCarLocation} disabled={!hasCoordinates}>
        🚗 Save Car Location
      </button>

      <button
        onClick={() => setShowSavedCarLocation(true)}
        disabled={!savedCarLocation}>
        🚗 Show Saved Car Location
      </button>

      <button
        type="button"
        onClick={onToggleReturnToCar}
        disabled={!savedCarLocation}
        aria-pressed={isReturningToCar}>
        {isReturningToCar ? "Stop Returning To Car" : "Return To Car"}
      </button>

      <a
        className="car-navigation-button"
        href={navigationUrl ?? undefined}
        target="_blank"
        rel="noreferrer"
        aria-disabled={!navigationUrl}
        tabIndex={navigationUrl ? undefined : -1}>
        Navigate To Car
      </a>

      {savedCarLocation && <p aria-live="polite">Car Location Saved</p>}
      {showSavedCarLocation && savedCarLocation && (
        <p aria-live="polite">
          Saved car location — Latitude: {savedCarLocation.latitude}, Longitude:{" "}
          {savedCarLocation.longitude}
        </p>
      )}
      {isReturningToCar && coordinates && savedCarLocation && (
        <>
          <p aria-live="polite">
            Rider location — Latitude: {coordinates.latitude}, Longitude:{" "}
            {coordinates.longitude}
          </p>
          <p aria-live="polite">
            Car location — Latitude: {savedCarLocation.latitude}, Longitude:{" "}
            {savedCarLocation.longitude}
          </p>
          {bearingToCar !== null && (
            <p aria-live="polite">
              Bearing toward car: {Math.round(bearingToCar)}°
            </p>
          )}
        </>
      )}
    </section>
  );
}

export default CarLocationPanel;
