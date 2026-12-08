import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import "./App.css";
import CarLocationPanel from "./components/CarLocationPanel";
import Header from "./components/Header";
import RideRecorder from "./components/RideRecorder";
import trails from "./data/trails.json";
import {
  getCurrentTrailDirection,
  getTrailDirectionSymbol,
} from "./utils/trailDirections";
import {
  getGoogleMapsDirectionsUrl,
  getTrailheadNavigationUrl,
} from "./utils/trailheadNavigation";

const TrailMap = lazy(() => import("./components/Map"));

const CAR_LOCATION_STORAGE_KEY = "trailmatewa-car-location";
const RIDE_HISTORY_STORAGE_KEY = "trailmatewa-ride-history";
const ACTIVE_RIDE_STORAGE_KEY = "trailmatewa-active-ride";
const MAX_SAVED_RIDES = 20;
const MAX_RIDE_GPS_ACCURACY_METERS = 15;
const MIN_RIDE_POINT_DISTANCE_METERS = 5;
const STATIONARY_SPEED_METERS_PER_SECOND = 0.5;
const RIDE_LOCATIONS = [
  "Albany",
  "Bindoon",
  "Collie & Bunbury",
  "Dwellingup",
  "Goat Farm / Greenmount",
  "Jarrahdale / Langford Park",
  "Joondalup",
  "Kalamunda",
  "Margaret River",
  "Nannup Pine Ridge MTB Park",
  "Nannup Tank 7",
  "Pemberton",
];
const trailsByFeatured = [...trails].sort(
  (firstTrail, secondTrail) =>
    Number(Boolean(secondTrail.featured)) -
    Number(Boolean(firstTrail.featured)),
);
const trailsByLocation = new Map(
  RIDE_LOCATIONS.map((location) => [location, []]),
);
trailsByFeatured.forEach((trail) => {
  const locationTrails = trailsByLocation.get(trail.location);
  if (locationTrails) {
    locationTrails.push(trail);
  } else {
    trailsByLocation.set(trail.location, [trail]);
  }
});

function loadStoredData() {
  try {
    const savedCarLocation = JSON.parse(
      localStorage.getItem(CAR_LOCATION_STORAGE_KEY) || "null",
    );
    const rideHistory = JSON.parse(
      localStorage.getItem(RIDE_HISTORY_STORAGE_KEY) || "[]",
    );
    const activeRide = JSON.parse(
      localStorage.getItem(ACTIVE_RIDE_STORAGE_KEY) || "null",
    );

    if (
      savedCarLocation !== null &&
      (!Number.isFinite(savedCarLocation.latitude) ||
        !Number.isFinite(savedCarLocation.longitude))
    ) {
      throw new Error("The saved car location is not valid.");
    }

    if (
      !Array.isArray(rideHistory) ||
      rideHistory.some(
        (ride) =>
          !Number.isFinite(ride.durationSeconds) ||
          !Number.isFinite(ride.distanceMeters) ||
          typeof ride.completedAt !== "string",
      )
    ) {
      throw new Error("The saved ride history is not valid.");
    }

    if (
      activeRide !== null &&
      (activeRide.active !== true ||
        !Number.isFinite(activeRide.startedAt) ||
        !Number.isFinite(activeRide.distanceMeters) ||
        activeRide.distanceMeters < 0 ||
        !Array.isArray(activeRide.breadcrumbs) ||
        activeRide.breadcrumbs.some(
          (point) =>
            !Number.isFinite(point.latitude) ||
            !Number.isFinite(point.longitude),
        ) ||
        (activeRide.carLocation !== null &&
          (!Number.isFinite(activeRide.carLocation?.latitude) ||
            !Number.isFinite(activeRide.carLocation?.longitude))) ||
        (activeRide.currentLocation !== null &&
          (!Number.isFinite(activeRide.currentLocation?.latitude) ||
            !Number.isFinite(activeRide.currentLocation?.longitude)))
      )
    ) {
      throw new Error("The saved active ride is not valid.");
    }

    return {
      savedCarLocation,
      rideHistory: rideHistory.slice(0, MAX_SAVED_RIDES),
      activeRide,
      error: "",
    };
  } catch (error) {
    return {
      savedCarLocation: null,
      rideHistory: [],
      activeRide: null,
      error: `Unable to load saved data: ${error.message}`,
    };
  }
}

function getDistanceInMeters(firstLocation, secondLocation) {
  const earthRadiusInMeters = 6371000;
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDifference = toRadians(
    secondLocation.latitude - firstLocation.latitude,
  );
  const longitudeDifference = toRadians(
    secondLocation.longitude - firstLocation.longitude,
  );
  const firstLatitude = toRadians(firstLocation.latitude);
  const secondLatitude = toRadians(secondLocation.latitude);
  const haversine =
    Math.sin(latitudeDifference / 2) ** 2 +
    Math.cos(firstLatitude) *
      Math.cos(secondLatitude) *
      Math.sin(longitudeDifference / 2) ** 2;

  return (
    earthRadiusInMeters *
    2 *
    Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
  );
}

function getBearingInDegrees(firstLocation, secondLocation) {
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const latitude1 = toRadians(firstLocation.latitude);
  const latitude2 = toRadians(secondLocation.latitude);
  const longitudeDifference = toRadians(
    secondLocation.longitude - firstLocation.longitude,
  );
  const y = Math.sin(longitudeDifference) * Math.cos(latitude2);
  const x =
    Math.cos(latitude1) * Math.sin(latitude2) -
    Math.sin(latitude1) * Math.cos(latitude2) * Math.cos(longitudeDifference);

  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function getDeviceCompassHeading(event) {
  if (Number.isFinite(event.webkitCompassHeading)) {
    return (event.webkitCompassHeading + 360) % 360;
  }

  if (event.absolute && Number.isFinite(event.alpha)) {
    return (360 - event.alpha + 360) % 360;
  }

  return null;
}

function formatTrailLength(lengthInMeters) {
  return lengthInMeters >= 1000
    ? `${(lengthInMeters / 1000).toFixed(1)} km`
    : `${Math.round(lengthInMeters)} m`;
}

function getDifficultyLabel(difficulty) {
  return difficulty === "Difficult" ? "Advanced" : difficulty;
}

function persistStoredData(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return "";
  } catch (error) {
    return `Unable to save data in this browser: ${error.message}`;
  }
}

function App() {
  const [initialStoredData] = useState(loadStoredData);
  const [coordinates, setCoordinates] = useState(null);
  const [deviceHeading, setDeviceHeading] = useState(null);
  const [compassHeading, setCompassHeading] = useState(null);
  const [isDeviceHeadingEnabled, setIsDeviceHeadingEnabled] = useState(false);
  const [savedCarLocation, setSavedCarLocation] = useState(
    initialStoredData.savedCarLocation,
  );
  const [rideHistory, setRideHistory] = useState(initialStoredData.rideHistory);
  const [storageError, setStorageError] = useState(initialStoredData.error);
  const [showSavedCarLocation, setShowSavedCarLocation] = useState(false);
  const [isReturningToCar, setIsReturningToCar] = useState(false);
  const [locationError, setLocationError] = useState("");
  const [headingError, setHeadingError] = useState("");
  const [isLocating, setIsLocating] = useState(false);
  const [currentPage, setCurrentPage] = useState("map");
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [selectedTrailId, setSelectedTrailId] = useState(null);
  const [selectedTrailLocation, setSelectedTrailLocation] = useState(null);
  const [isTrailCardExpanded, setIsTrailCardExpanded] = useState(false);
  const [showCarActions, setShowCarActions] = useState(false);
  const [isRecordingRide, setIsRecordingRide] = useState(false);
  const [isFollowingRide, setIsFollowingRide] = useState(true);
  const [rideStartedAt, setRideStartedAt] = useState(null);
  const [rideDurationSeconds, setRideDurationSeconds] = useState(
    initialStoredData.rideHistory[0]?.durationSeconds ?? 0,
  );
  const [rideDistanceMeters, setRideDistanceMeters] = useState(
    initialStoredData.rideHistory[0]?.distanceMeters ?? 0,
  );
  const [hasCompletedRide, setHasCompletedRide] = useState(
    initialStoredData.rideHistory.length > 0,
  );
  const [ridePoints, setRidePoints] = useState([]);
  const [wakeLockError, setWakeLockError] = useState("");
  const watchId = useRef(null);
  const navigationWatchId = useRef(null);
  const wakeLock = useRef(null);
  const previousRideCoordinates = useRef(null);
  const ridePointCount = useRef(0);
  const rideStartedAtRef = useRef(null);
  const rideDistanceMetersRef = useRef(0);
  const distanceFromCar =
    coordinates && savedCarLocation
      ? getDistanceInMeters(savedCarLocation, coordinates)
      : null;
  const bearingToCar =
    coordinates && savedCarLocation
      ? getBearingInDegrees(coordinates, savedCarLocation)
      : null;
  const carNavigationUrl = getGoogleMapsDirectionsUrl(savedCarLocation);
  const selectedTrail = trails.find((trail) => trail.id === selectedTrailId);
  const selectedTrailDirection = selectedTrail
    ? getCurrentTrailDirection(selectedTrail, currentDate)
    : null;
  const selectedLocationTrails = selectedTrailLocation
    ? (trailsByLocation.get(selectedTrailLocation) ?? [])
    : [];
  const selectedTrailLength = selectedTrail
    ? typeof selectedTrail.distance === "string"
      ? selectedTrail.distance
      : `~${formatTrailLength(selectedTrail.distance * 1000)}`
    : null;
  const trailhead = selectedTrail?.trailhead;
  const trailheadNavigationUrl = getTrailheadNavigationUrl(trailhead);
  const hasTrailheadCoordinates = trailheadNavigationUrl !== null;
  const isProvisionalTrailhead = trailhead?.provisional === true;

  useEffect(() => {
    const now = new Date();
    const nextMidnight = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
    );
    const timeoutId = window.setTimeout(
      () => setCurrentDate(new Date()),
      nextMidnight.getTime() - now.getTime(),
    );

    return () => window.clearTimeout(timeoutId);
  }, [currentDate]);

  const selectTrail = (trailId) => {
    setSelectedTrailId(trailId);
    setSelectedTrailLocation(null);
    setIsTrailCardExpanded(false);
  };

  useEffect(() => {
    if (rideStartedAt === null) return undefined;

    const updateRideDuration = () => {
      setRideDurationSeconds(Math.floor((Date.now() - rideStartedAt) / 1000));
    };

    updateRideDuration();
    const intervalId = setInterval(updateRideDuration, 1000);
    return () => clearInterval(intervalId);
  }, [rideStartedAt]);

  useEffect(() => {
    if (!isRecordingRide || !navigator.wakeLock?.request) return undefined;

    let isCancelled = false;
    let isRequestPending = false;
    const requestWakeLock = async () => {
      if (isRequestPending || wakeLock.current) return;
      isRequestPending = true;
      try {
        const sentinel = await navigator.wakeLock.request("screen");
        if (isCancelled) {
          await sentinel.release();
          return;
        }
        wakeLock.current = sentinel;
        sentinel.addEventListener("release", () => {
          if (wakeLock.current === sentinel) wakeLock.current = null;
        });
        setWakeLockError("");
      } catch (error) {
        if (!isCancelled) {
          setWakeLockError(`Unable to keep the screen awake: ${error.message}`);
        }
      } finally {
        isRequestPending = false;
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && !wakeLock.current) {
        requestWakeLock();
      }
    };

    requestWakeLock();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      isCancelled = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (wakeLock.current) {
        const sentinel = wakeLock.current;
        wakeLock.current = null;
        sentinel.release().catch((error) => {
          console.error("[TrailMate] Unable to release screen wake lock", error);
        });
      }
    };
  }, [isRecordingRide]);

  useEffect(() => {
    if (!navigator.geolocation) return undefined;

    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setCoordinates({
          latitude: coords.latitude,
          longitude: coords.longitude,
        });
        setDeviceHeading(
          Number.isFinite(coords.heading) ? coords.heading : null,
        );
      },
      (error) => {
        setLocationError(error.message || "Unable to retrieve your location.");
      },
      { enableHighAccuracy: true, maximumAge: 30000 },
    );

    return undefined;
  }, []);

  useEffect(
    () => () => {
      if (watchId.current !== null) {
        navigator.geolocation.clearWatch(watchId.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!isReturningToCar || isRecordingRide) return undefined;
    if (!navigator.geolocation) return undefined;

    navigationWatchId.current = navigator.geolocation.watchPosition(
      ({ coords }) => {
        setCoordinates({
          latitude: coords.latitude,
          longitude: coords.longitude,
        });
        setDeviceHeading(
          Number.isFinite(coords.heading) ? coords.heading : null,
        );
      },
      (error) => {
        setLocationError(error.message || "Unable to retrieve your location.");
      },
      { enableHighAccuracy: true },
    );

    return () => {
      if (navigationWatchId.current !== null) {
        navigator.geolocation.clearWatch(navigationWatchId.current);
        navigationWatchId.current = null;
      }
    };
  }, [isRecordingRide, isReturningToCar]);

  useEffect(() => {
    if (!isDeviceHeadingEnabled) return undefined;

    const updateCompassHeading = (event) => {
      const heading = getDeviceCompassHeading(event);
      if (heading !== null) setCompassHeading(heading);
    };

    window.addEventListener("deviceorientation", updateCompassHeading);
    window.addEventListener(
      "deviceorientationabsolute",
      updateCompassHeading,
    );

    return () => {
      window.removeEventListener("deviceorientation", updateCompassHeading);
      window.removeEventListener(
        "deviceorientationabsolute",
        updateCompassHeading,
      );
    };
  }, [isDeviceHeadingEnabled]);

  const enableDeviceHeading = useCallback(() => {
    const orientationApi = window.DeviceOrientationEvent;
    if (!orientationApi) return;

    setHeadingError("");
    if (typeof orientationApi.requestPermission !== "function") {
      setIsDeviceHeadingEnabled(true);
      return;
    }

    orientationApi
      .requestPermission()
      .then((permission) => {
        if (permission === "granted") {
          setIsDeviceHeadingEnabled(true);
        } else {
          setHeadingError(
            "Device heading permission was denied. Using GPS direction when available.",
          );
        }
      })
      .catch((error) => {
        setHeadingError(
          `Unable to access device heading: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
  }, []);

  const enableDeviceHeadingRef = useRef(enableDeviceHeading);
  useEffect(() => {
    enableDeviceHeadingRef.current = enableDeviceHeading;
  }, [enableDeviceHeading]);

  const stopRide = useCallback(() => {
    if (rideStartedAtRef.current !== null) {
      const durationSeconds = Math.floor(
        (Date.now() - rideStartedAtRef.current) / 1000,
      );
      const updatedRideHistory = [
        {
          durationSeconds,
          distanceMeters: rideDistanceMetersRef.current,
          completedAt: new Date().toISOString(),
        },
        ...rideHistory,
      ].slice(0, MAX_SAVED_RIDES);
      setRideDurationSeconds(durationSeconds);
      setHasCompletedRide(true);
      setRideHistory(updatedRideHistory);
      setStorageError(
        persistStoredData(RIDE_HISTORY_STORAGE_KEY, updatedRideHistory),
      );
    }

    if (watchId.current !== null) {
      navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    }

    rideStartedAtRef.current = null;
    previousRideCoordinates.current = null;
    setRideStartedAt(null);
    setIsRecordingRide(false);
    setCurrentPage("ride");
    try {
      localStorage.removeItem(ACTIVE_RIDE_STORAGE_KEY);
    } catch (error) {
      setStorageError(`Unable to clear the saved ride: ${error.message}`);
    }
  }, [rideHistory]);

  const stopRideRef = useRef(stopRide);
  useEffect(() => {
    stopRideRef.current = stopRide;
  }, [stopRide]);

  const startRide = useCallback((rideToResume = null) => {
    if (!navigator.geolocation) {
      setLocationError("Geolocation is not supported by this browser.");
      return;
    }

    const isResumingRide = rideToResume?.active === true;
    if (!isResumingRide) enableDeviceHeadingRef.current();
    setIsFollowingRide(true);
    setLocationError("");
    const restoredPoints = isResumingRide ? rideToResume.breadcrumbs : [];
    const restoredStartTime = isResumingRide ? rideToResume.startedAt : Date.now();
    setRideDistanceMeters(isResumingRide ? rideToResume.distanceMeters : 0);
    rideDistanceMetersRef.current = isResumingRide
      ? rideToResume.distanceMeters
      : 0;
    setRideDurationSeconds(Math.floor((Date.now() - restoredStartTime) / 1000));
    setHasCompletedRide(false);
    setRidePoints(restoredPoints);
    ridePointCount.current = restoredPoints.length;
    previousRideCoordinates.current =
      restoredPoints[restoredPoints.length - 1] ?? null;
    if (isResumingRide) {
      if (rideToResume.currentLocation) {
        setCoordinates(rideToResume.currentLocation);
      }
      if (rideToResume.carLocation) {
        setSavedCarLocation(rideToResume.carLocation);
      }
    } else {
      previousRideCoordinates.current = null;
      setDeviceHeading(null);
      setCompassHeading(null);
    }
    rideStartedAtRef.current = restoredStartTime;
    setRideStartedAt(rideStartedAtRef.current);
    setIsRecordingRide(true);
    setCurrentPage("map");
    setIsTrailCardExpanded(false);
    setShowCarActions(false);

    const watchOptions = { enableHighAccuracy: true };
    const rideWatchId = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        if (rideStartedAtRef.current === null) {
          console.info("[TrailMate] Ignoring GPS update outside active ride");
          return;
        }

        const newCoordinates = {
          latitude: coords.latitude,
          longitude: coords.longitude,
        };
        console.info("[TrailMate] Ride GPS update", {
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
          heading: coords.heading,
          speed: coords.speed,
          timestamp,
        });
        setCoordinates(newCoordinates);
        setDeviceHeading(
          Number.isFinite(coords.heading) ? coords.heading : null,
        );

        const rejectionReasons = [];
        if (!Number.isFinite(coords.accuracy)) {
          rejectionReasons.push("accuracy unavailable");
        } else if (coords.accuracy > MAX_RIDE_GPS_ACCURACY_METERS) {
          rejectionReasons.push("accuracy over 15 metres");
        }
        if (
          Number.isFinite(coords.speed) &&
          coords.speed <= STATIONARY_SPEED_METERS_PER_SECOND
        ) {
          rejectionReasons.push("stationary or very slow GPS speed");
        }
        if (rejectionReasons.length > 0) {
          console.info("[TrailMate] GPS update not recorded", {
            rejectionReasons,
            accuracy: coords.accuracy,
            speed: coords.speed,
          });
          return;
        }

        const previousCoordinates = previousRideCoordinates.current;
        if (previousCoordinates) {
          const segmentDistance = getDistanceInMeters(
            previousCoordinates,
            newCoordinates,
          );
          if (segmentDistance < MIN_RIDE_POINT_DISTANCE_METERS) {
            console.info("[TrailMate] GPS update below movement threshold", {
              segmentDistanceMeters: segmentDistance,
              minimumMeters: MIN_RIDE_POINT_DISTANCE_METERS,
            });
            return;
          }

          rideDistanceMetersRef.current += segmentDistance;
          setRideDistanceMeters(rideDistanceMetersRef.current);
          console.info("[TrailMate] Ride distance updated", {
            segmentDistanceMeters: segmentDistance,
            totalDistanceMeters: rideDistanceMetersRef.current,
          });
        }

        previousRideCoordinates.current = newCoordinates;
        ridePointCount.current += 1;
        setRidePoints((points) => [...points, newCoordinates]);
        console.info("[TrailMate] Breadcrumb point appended", {
          latitude: newCoordinates.latitude,
          longitude: newCoordinates.longitude,
          acceptedPointCount: ridePointCount.current,
        });
      },
      (error) => {
        console.error("[TrailMate] Ride GPS watch error", {
          code: error.code,
          message: error.message,
        });
        setLocationError(error.message || "Unable to retrieve your location.");
        stopRideRef.current();
      },
      watchOptions,
    );
    watchId.current = rideWatchId;
    console.info("[TrailMate] Ride GPS watch started", {
      watchId: rideWatchId,
      options: watchOptions,
    });
  }, []);

  useEffect(() => {
    if (initialStoredData.activeRide === null) return undefined;

    const timeoutId = window.setTimeout(() => {
      if (window.confirm("Resume previous ride?")) {
        startRide(initialStoredData.activeRide);
        return;
      }

      try {
        localStorage.removeItem(ACTIVE_RIDE_STORAGE_KEY);
      } catch (error) {
        setStorageError(`Unable to clear the saved ride: ${error.message}`);
      }
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [initialStoredData.activeRide, startRide]);

  useEffect(() => {
    if (!isRecordingRide) return undefined;

    const activeRide = {
      active: true,
      breadcrumbs: ridePoints,
      distanceMeters: rideDistanceMeters,
      startedAt: rideStartedAt,
      carLocation: savedCarLocation,
      currentLocation: coordinates,
    };
    const error = persistStoredData(ACTIVE_RIDE_STORAGE_KEY, activeRide);
    if (error) {
      const timeoutId = window.setTimeout(() => setStorageError(error), 0);
      return () => window.clearTimeout(timeoutId);
    }

    return undefined;
  }, [
    isRecordingRide,
    ridePoints,
    rideDistanceMeters,
    rideStartedAt,
    savedCarLocation,
    coordinates,
  ]);

  const saveCarLocation = () => {
    if (!coordinates) return;

    setSavedCarLocation(coordinates);
    setStorageError(
      persistStoredData(CAR_LOCATION_STORAGE_KEY, coordinates),
    );
    setShowSavedCarLocation(false);
  };

  const toggleReturnToCar = () => {
    if (!isReturningToCar && !navigator.geolocation) {
      setLocationError("Geolocation is not supported by this browser.");
      return;
    }

    setLocationError("");
    setIsReturningToCar(!isReturningToCar);
    setShowSavedCarLocation(true);
  };

  const findMyLocation = () => {
    if (!navigator.geolocation) {
      setLocationError("Geolocation is not supported by this browser.");
      return;
    }

    enableDeviceHeading();
    setIsLocating(true);
    setLocationError("");
    setCoordinates(null);
    setDeviceHeading(null);
    setCompassHeading(null);

    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setCoordinates({
          latitude: coords.latitude,
          longitude: coords.longitude,
        });
        setDeviceHeading(
          Number.isFinite(coords.heading) ? coords.heading : null,
        );
        setIsLocating(false);
      },
      (error) => {
        setLocationError(error.message || "Unable to retrieve your location.");
        setIsLocating(false);
      },
    );
  };

  const navigationItems = [
    { id: "map", label: "Map", icon: "⌖" },
    { id: "trails", label: "Trails", icon: "⌁" },
    { id: "ride", label: "Ride", icon: "↗" },
    { id: "downloads", label: "Downloads", icon: "↓" },
  ];

  return (
    <main className="trail-app">
      <Suspense fallback={<div className="map-loading">Loading map...</div>}>
        <TrailMap
          coordinates={coordinates}
          savedCarLocation={savedCarLocation}
          isReturningToCar={isReturningToCar}
          isRecordingRide={isRecordingRide}
          isFollowingRide={isFollowingRide}
          onRideFollowChange={setIsFollowingRide}
          selectedTrailId={selectedTrailId}
          currentDate={currentDate}
          onTrailSelect={selectTrail}
          ridePoints={ridePoints}
          deviceHeading={deviceHeading}
          compassHeading={compassHeading}
        />
      </Suspense>

      <Header />

      <div className="map-actions">
        <button
          className="map-action gps-action"
          type="button"
          onClick={findMyLocation}
          disabled={isLocating}
          aria-label={isLocating ? "Finding your location" : "Find my location"}>
          <span aria-hidden="true">{isLocating ? "…" : "⌖"}</span>
        </button>
        <div className="car-action-wrap">
          <button
            className={`map-action car-action${showCarActions ? " is-active" : ""}`}
            type="button"
            onClick={() => setShowCarActions((isOpen) => !isOpen)}
            aria-expanded={showCarActions}
            aria-label="My car">
            <span aria-hidden="true">🚗</span>
          </button>
          {showCarActions && (
            <div className="car-action-popover">
              <div className="popover-heading">
                <strong>My car</strong>
                <button
                  type="button"
                  className="popover-close"
                  onClick={() => setShowCarActions(false)}
                  aria-label="Close My Car panel">
                  ×
                </button>
              </div>
              <CarLocationPanel
                savedCarLocation={savedCarLocation}
                saveCarLocation={saveCarLocation}
                showSavedCarLocation={showSavedCarLocation}
                setShowSavedCarLocation={setShowSavedCarLocation}
                hasCoordinates={Boolean(coordinates)}
                coordinates={coordinates}
                isReturningToCar={isReturningToCar}
                onToggleReturnToCar={toggleReturnToCar}
                bearingToCar={bearingToCar}
                navigationUrl={carNavigationUrl}
              />
              {distanceFromCar !== null && (
                <p className="car-distance">
                  {Math.round(distanceFromCar)} m from your saved car
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {(locationError || storageError || headingError || wakeLockError) && (
        <div className="app-alerts" aria-live="polite">
          {locationError && <p role="alert">{locationError}</p>}
          {storageError && <p role="alert">{storageError}</p>}
          {headingError && <p role="status">{headingError}</p>}
          {wakeLockError && <p role="status">{wakeLockError}</p>}
        </div>
      )}

      {currentPage === "map" && selectedTrail && !isRecordingRide && (
        <section
          className={`trail-card${isTrailCardExpanded ? " is-expanded" : ""}`}
          aria-labelledby="selected-trail-name"
          onClick={(event) => {
            if (!event.target.closest("button, a")) {
              setIsTrailCardExpanded((isExpanded) => !isExpanded);
            }
          }}>
          <button
            className="trail-card-grip"
            type="button"
            aria-expanded={isTrailCardExpanded}
            aria-label={isTrailCardExpanded ? "Collapse trail details" : "Expand trail details"}
            onClick={(event) => {
              event.stopPropagation();
              setIsTrailCardExpanded((isExpanded) => !isExpanded);
            }}
          />
          <div className="trail-card-heading">
            <div className="trail-card-copy">
              <h1 id="selected-trail-name">{selectedTrail.name}</h1>
            </div>
            <button
              className="trail-card-close"
              type="button"
              onClick={() => selectTrail(null)}
              aria-label="Close trail details">
              ×
            </button>
          </div>
          <section
            className="trailhead-details"
            aria-labelledby="selected-trailhead-heading">
            <div className="trailhead-details-heading">
              <h2 id="selected-trailhead-heading">TRAILHEAD</h2>
              <span
                className={`trailhead-status${hasTrailheadCoordinates ? " is-available" : ""}${isProvisionalTrailhead ? " is-provisional" : ""}`}>
                {hasTrailheadCoordinates
                  ? isProvisionalTrailhead
                    ? "Provisional"
                    : "Available"
                  : "Not available"}
              </span>
            </div>
            <p className="trailhead-coordinates">
              <span>Coordinates</span>
              <strong>
                {hasTrailheadCoordinates
                  ? `${trailhead.latitude.toFixed(5)}, ${trailhead.longitude.toFixed(5)}`
                  : "Unavailable"}
              </strong>
            </p>
            {trailheadNavigationUrl && (
              <a
                className="trail-card-button trailhead-navigation"
                href={trailheadNavigationUrl}>
                <span aria-hidden="true">↗</span>
                Navigate to Trailhead
              </a>
            )}
          </section>
          <div className="trail-card-stats">
            <div>
              <span className="trail-stat-label">DIFFICULTY</span>
              <span
                className={`trail-stat-value difficulty-value difficulty-${getDifficultyLabel(selectedTrail.difficulty).toLowerCase()}`}>
                <span
                  className={`difficulty-dot difficulty-${getDifficultyLabel(selectedTrail.difficulty).toLowerCase()}`}
                  aria-hidden="true"
                />
                {getDifficultyLabel(selectedTrail.difficulty)}
              </span>
            </div>
            <div>
              <span className="trail-stat-label">DISTANCE</span>
              <span className="trail-stat-value">{selectedTrailLength}</span>
            </div>
            {selectedTrailDirection && (
              <div>
                <span className="trail-stat-label">TODAY&apos;S DIRECTION</span>
                <span className="trail-stat-value">
                  <span aria-hidden="true">
                    {getTrailDirectionSymbol(selectedTrailDirection)}
                  </span>
                  {selectedTrailDirection === "anti-clockwise"
                    ? "Anti-clockwise"
                    : "Clockwise"}
                </span>
              </div>
            )}
          </div>
          {isTrailCardExpanded && (
            <p
              className="trail-description"
              id="selected-trail-description">
              {selectedTrail.description}
            </p>
          )}
          <button
            className="trail-card-button"
            type="button"
            onClick={startRide}>
            <span aria-hidden="true">↗</span>
            START RIDE
          </button>
        </section>
      )}

      {currentPage === "trails" && (
        <section className="content-sheet trails-sheet" aria-labelledby="locations-title">
          <div className="sheet-heading">
            <div>
              <span className="eyebrow">FIND YOUR NEXT RIDE</span>
              <h1 id="locations-title">Locations</h1>
            </div>
            <span className="trail-count">
              {selectedTrailLocation
                ? `${selectedLocationTrails.length} trails`
                : `${trailsByLocation.size} locations`}
            </span>
          </div>
          {selectedTrailLocation ? (
            <>
              <button
                className="trails-back-button"
                type="button"
                onClick={() => setSelectedTrailLocation(null)}>
                <span aria-hidden="true">←</span>
                All locations
              </button>
              <h2 className="trail-location-heading">
                {selectedTrailLocation}
              </h2>
              {selectedLocationTrails.length > 0 ? (
                <ul className="trail-list">
                  {selectedLocationTrails.map((trail) => (
                    <li key={trail.id}>
                      <button
                        className={`trail-list-item${trail.id === selectedTrailId ? " is-selected" : ""}`}
                        type="button"
                        onClick={() => {
                          selectTrail(trail.id);
                          setCurrentPage("map");
                          setShowCarActions(false);
                        }}>
                        <span className="trail-list-mark" aria-hidden="true">↗</span>
                        <span className="trail-list-copy">
                          <strong>{trail.name}</strong>
                          <small>{getDifficultyLabel(trail.difficulty)}</small>
                        </span>
                        <span className="trail-list-arrow" aria-hidden="true">›</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty-location-message">Trails coming soon</p>
              )}
            </>
          ) : (
            <ul className="trail-location-list">
              {[...trailsByLocation]
                .sort(([firstLocation], [secondLocation]) =>
                  firstLocation.localeCompare(secondLocation),
                )
                .map(([location, locationTrails]) => (
                  <li key={location}>
                    <button
                      className="trail-location-item"
                      type="button"
                      onClick={() => setSelectedTrailLocation(location)}>
                      <span>{location}</span>
                      <span className="trail-location-item-count">
                        {locationTrails.length}{" "}
                        {locationTrails.length === 1 ? "trail" : "trails"}
                      </span>
                      <span className="trail-list-arrow" aria-hidden="true">
                        ›
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </section>
      )}

      {currentPage === "ride" && (
        <section className="content-sheet ride-sheet" aria-labelledby="ride-title">
          <div className="sheet-heading">
            <div>
              <span className="eyebrow">TRACK YOUR SESSION</span>
              <h1 id="ride-title">{isRecordingRide ? "Ride in progress" : "Ride"}</h1>
            </div>
            <span className={`recording-indicator${isRecordingRide ? " is-recording" : ""}`}>
              <span aria-hidden="true" />
              {isRecordingRide ? "RECORDING" : "READY"}
            </span>
          </div>
          <RideRecorder
            hasCompletedRide={hasCompletedRide}
            isRecordingRide={isRecordingRide}
            rideDistanceMeters={rideDistanceMeters}
            rideDurationSeconds={rideDurationSeconds}
            rideHistory={rideHistory}
            startRide={startRide}
            stopRide={stopRide}
          />
        </section>
      )}

      {currentPage === "downloads" && (
        <section className="content-sheet downloads-sheet" aria-labelledby="downloads-title">
          <div className="sheet-heading">
            <div>
              <span className="eyebrow">RIDE OFF THE GRID</span>
              <h1 id="downloads-title">Downloads</h1>
            </div>
          </div>
          <div className="empty-downloads">
            <span className="download-icon" aria-hidden="true">↓</span>
            <h2>Offline maps are coming soon</h2>
            <p>Trail maps are currently available while you’re online.</p>
          </div>
        </section>
      )}

      {isRecordingRide && currentPage === "map" && (
        <button
          className="floating-ride-button"
          type="button"
          onClick={() => setCurrentPage("ride")}
          aria-label="View ride statistics and controls">
          <span aria-hidden="true" />
          Ride
        </button>
      )}

      {!(isRecordingRide && currentPage === "map") && (
        <nav className="bottom-nav" aria-label="Main navigation">
          {navigationItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item${currentPage === item.id ? " is-active" : ""}`}
              aria-current={currentPage === item.id ? "page" : undefined}
              onClick={() => {
                setCurrentPage(item.id);
                setShowCarActions(false);
                if (item.id === "trails") {
                  setSelectedTrailLocation(null);
                }
              }}>
              <span className="nav-icon" aria-hidden="true">{item.icon}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
      )}
    </main>
  );
}

export default App;