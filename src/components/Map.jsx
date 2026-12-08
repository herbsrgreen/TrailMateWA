import { useEffect, useRef, useState } from "react";
import {
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
} from "maplibre-gl";
import mapLibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import trails from "../data/trails.json";
import { getTrailRouteGeometry } from "../data/trailRoutes";
import {
  getCurrentTrailDirection,
  getTrailDirectionRotation,
} from "../utils/trailDirections";
import { getTrailheadNavigationUrl } from "../utils/trailheadNavigation";
import "./Map.css";

const WESTERN_AUSTRALIA_CENTER = [115.86, -31.951];
const CAR_DISTANCE_SOURCE_ID = "car-distance";
const CAR_DISTANCE_LAYER_ID = "car-distance-line";
const MTB_TRAILS_SOURCE_ID = "mtb-trails";
const MTB_TRAILS_LAYER_ID = "mtb-trails-line";
const MTB_TRAIL_DIRECTIONS_LAYER_ID = "mtb-trail-directions";
const MTB_TRAIL_REVERSE_DIRECTIONS_LAYER_ID = "mtb-trail-reverse-directions";
const MTB_TRAIL_LABELS_LAYER_ID = "mtb-trail-labels";
const RIDE_BREADCRUMB_SOURCE_ID = "ride-breadcrumbs";
const RIDE_BREADCRUMB_LAYER_ID = "ride-breadcrumbs-line";
const RIDE_BREADCRUMB_COLOR = "#ff3030";
const CURRENT_LOCATION_ARROW_PATH = "M20 2L36 38 20 29 4 38Z";
const TRAILHEAD_PIN_PATH =
  "M50 4C24 4 5 23 5 49c0 30 45 58 45 58s45-28 45-58C95 23 76 4 50 4Z";
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const TRAIL_DIRECTION_COLORS = {
  easy: "#2e9d45",
  intermediate: "#2878d0",
  difficult: "#111111",
  unrated: "#808080",
};
const MAP_LAYER_STORAGE_KEY = "trailmate-map-layer";
const MAP_LAYERS = [
  { id: "street", label: "Street Map" },
  { id: "satellite", label: "Satellite" },
  { id: "hybrid", label: "Hybrid" },
];
const STREET_MAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const ESRI_IMAGERY_TILES =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const ESRI_LABEL_TILES =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";

setWorkerUrl(mapLibreWorkerUrl);

function getInitialMapLayer() {
  const savedLayer = window.sessionStorage.getItem(MAP_LAYER_STORAGE_KEY);
  return MAP_LAYERS.some(({ id }) => id === savedLayer) ? savedLayer : "street";
}

function getLocationHeading(deviceHeading, compassHeading) {
  return Number.isFinite(deviceHeading) ? deviceHeading : compassHeading;
}

function getRideCameraOptions(mapInstance, position, heading, duration) {
  return {
    center: position,
    zoom: 17,
    bearing: Number.isFinite(heading) ? heading : mapInstance.getBearing(),
    pitch: 60,
    offset: [0, Math.round(mapInstance.getContainer().clientHeight * 0.17)],
    duration,
    essential: true,
  };
}

function getMapStyle(layer) {
  if (layer === "street") return STREET_MAP_STYLE;

  const sources = {
    imagery: {
      type: "raster",
      tiles: [ESRI_IMAGERY_TILES],
      tileSize: 256,
      attribution:
        "Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community",
    },
  };
  const layers = [
    { id: "imagery", type: "raster", source: "imagery" },
  ];

  if (layer === "hybrid") {
    sources.labels = {
      type: "raster",
      tiles: [ESRI_LABEL_TILES],
      tileSize: 256,
      attribution: "Labels © Esri",
    };
    layers.push({ id: "labels", type: "raster", source: "labels" });
  }

  return { version: 8, sources, layers };
}

function getDifficultyColorExpression() {
  return [
    "match",
    ["get", "difficulty"],
    "Easy",
    TRAIL_DIRECTION_COLORS.easy,
    "Moderate",
    TRAIL_DIRECTION_COLORS.intermediate,
    "Blue",
    TRAIL_DIRECTION_COLORS.intermediate,
    "Intermediate",
    TRAIL_DIRECTION_COLORS.intermediate,
    "Difficult",
    TRAIL_DIRECTION_COLORS.difficult,
    "Advanced",
    TRAIL_DIRECTION_COLORS.difficult,
    "Unrated",
    TRAIL_DIRECTION_COLORS.unrated,
    TRAIL_DIRECTION_COLORS.unrated,
  ];
}

function getTrailDirectionImageExpression() {
  return [
    "match",
    ["get", "difficulty"],
    "Easy",
    "trail-direction-easy",
    "Moderate",
    "trail-direction-intermediate",
    "Blue",
    "trail-direction-intermediate",
    "Intermediate",
    "trail-direction-intermediate",
    "Difficult",
    "trail-direction-difficult",
    "Advanced",
    "trail-direction-difficult",
    "trail-direction-unrated",
  ];
}

function addTrailDirectionImages(map) {
  Object.entries(TRAIL_DIRECTION_COLORS).forEach(([difficulty, color]) => {
    const canvas = document.createElement("canvas");
    canvas.width = 24;
    canvas.height = 24;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Unable to create trail direction arrow image.");
    }

    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(6, 6);
    context.lineTo(17, 12);
    context.lineTo(6, 18);
    context.strokeStyle = "#ffffff";
    context.lineWidth = 5;
    context.stroke();
    context.strokeStyle = color;
    context.lineWidth = 3;
    context.stroke();
    map.addImage(
      `trail-direction-${difficulty}`,
      context.getImageData(0, 0, canvas.width, canvas.height),
    );
  });
}

function updateConnectionLine(map, coordinates, savedCarLocation) {
  const source = map.getSource(CAR_DISTANCE_SOURCE_ID);
  if (!source || typeof source.setData !== "function") return;

  const hasBothLocations = coordinates && savedCarLocation;
  source.setData({
    type: "FeatureCollection",
    features: hasBothLocations
      ? [
          {
            type: "Feature",
            geometry: {
              type: "LineString",
              coordinates: [
                [coordinates.longitude, coordinates.latitude],
                [savedCarLocation.longitude, savedCarLocation.latitude],
              ],
            },
            properties: {},
          },
        ]
      : [],
  });
}

function getRideBreadcrumbsGeoJson(points) {
  const coordinates = points.map(({ latitude, longitude }) => [
    longitude,
    latitude,
  ]);
  return {
    type: "FeatureCollection",
    features:
      coordinates.length >= 2
        ? [
            {
              type: "Feature",
              geometry: { type: "LineString", coordinates },
              properties: {},
            },
          ]
        : [],
  };
}

function updateRideBreadcrumbs(map, points) {
  const source = map.getSource(RIDE_BREADCRUMB_SOURCE_ID);
  if (!source || typeof source.setData !== "function") return;

  source.setData(getRideBreadcrumbsGeoJson(points));
}

function createCurrentLocationArrowElement() {
  const element = document.createElement("div");
  element.className = "user-location-marker";
  element.style.width = "36px";
  element.style.height = "36px";
  element.style.pointerEvents = "none";
  element.setAttribute("role", "img");
  element.setAttribute("aria-label", "Current GPS location");

  const arrow = document.createElementNS(SVG_NAMESPACE, "svg");
  arrow.classList.add("user-location-arrow");
  arrow.setAttribute("viewBox", "0 0 40 40");
  arrow.setAttribute("width", "36");
  arrow.setAttribute("height", "36");
  arrow.style.transformOrigin = "center";
  arrow.style.filter = "drop-shadow(0 1px 2px rgb(0 0 0 / 50%))";
  arrow.style.display = "none";

  const path = document.createElementNS(SVG_NAMESPACE, "path");
  path.setAttribute("d", CURRENT_LOCATION_ARROW_PATH);
  path.setAttribute("fill", "#168bff");
  path.setAttribute("stroke", "#ffffff");
  path.setAttribute("stroke-width", "3");
  path.setAttribute("stroke-linejoin", "round");

  arrow.append(path);
  const dot = document.createElement("span");
  dot.className = "current-location-dot";
  dot.setAttribute("aria-hidden", "true");
  element.append(dot, arrow);

  return { element, arrow, dot };
}

function fitToTrail(map, trailId) {
  const trail = trails.find((feature) => feature.id === trailId);
  if (!trail) return;

  if (trail.route) {
    const geometry = getTrailRouteGeometry(trail.route);
    const coordinates =
      geometry.type === "LineString"
        ? geometry.coordinates
        : geometry.coordinates.flat();
    const bounds = coordinates.reduce(
      (trailBounds, coordinate) => trailBounds.extend(coordinate),
      new LngLatBounds(),
    );
    const trailhead = trail.trailhead;
    if (
      Number.isFinite(trailhead?.latitude) &&
      Number.isFinite(trailhead?.longitude)
    ) {
      bounds.extend([trailhead.longitude, trailhead.latitude]);
    }
    const boundsCoordinates = bounds.toArray();
    console.info("[TrailMate] Fitting selected trail route", {
      trailName: trail.name,
      route: trail.route,
      routeCoordinateCount: coordinates.length,
      bounds: boundsCoordinates,
    });
    map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
    map.once("moveend", () => {
      console.info("[TrailMate] Selected trail camera settled", {
        trailName: trail.name,
        routeCoordinateCount: coordinates.length,
        bounds: boundsCoordinates,
        finalMapCenter: map.getCenter().toArray(),
      });
    });
    map.fitBounds(bounds, {
      padding: { top: 80, right: 20, bottom: 100, left: 20 },
      maxZoom: 15,
      duration: 800,
    });
    return;
  }

  const trailhead = trail.trailhead;
  if (
    !Number.isFinite(trailhead.latitude) ||
    !Number.isFinite(trailhead.longitude)
  ) {
    return;
  }

  map.flyTo({
    center: [trailhead.longitude, trailhead.latitude],
    zoom: 14,
    padding: { top: 130, right: 32, bottom: 250, left: 32 },
    duration: 800,
  });
}

function getTrailsGeoJson(date) {
  return {
    type: "FeatureCollection",
    features: trails.flatMap((trail) => {
      const features = [];
      if (trail.route) {
        const direction = getCurrentTrailDirection(trail, date);
        features.push({
          type: "Feature",
          properties: {
            id: trail.id,
            difficulty: trail.difficulty,
            directionality: trail.directionality ?? "one-way",
            directionRotation: getTrailDirectionRotation(trail, direction),
            label: "",
          },
          geometry: getTrailRouteGeometry(trail.route),
        });
      }

      const trailhead = trail.trailhead;
      if (
        trailhead &&
        Number.isFinite(trailhead.latitude) &&
        Number.isFinite(trailhead.longitude)
      ) {
        features.push({
          type: "Feature",
          properties: {
            id: trail.id,
            difficulty: trail.difficulty,
            label: `${trail.name} · ${trail.trailhead?.label ?? "Trailhead"}`,
          },
          geometry: {
            type: "Point",
            coordinates: [trailhead.longitude, trailhead.latitude],
          },
        });
      }

      return features;
    }),
  };
}

function addTrailInteractions(mapInstance, layerId, onTrailSelectRef) {
  const handleClick = (event) => {
    const trailId = event.features?.[0]?.properties?.id;
    if (typeof trailId === "string") {
      onTrailSelectRef.current(trailId);
    }
  };
  const handleMouseEnter = () => {
    mapInstance.getCanvas().style.cursor = "pointer";
  };
  const handleMouseLeave = () => {
    mapInstance.getCanvas().style.cursor = "";
  };
  mapInstance.on("click", layerId, handleClick);
  mapInstance.on("mouseenter", layerId, handleMouseEnter);
  mapInstance.on("mouseleave", layerId, handleMouseLeave);

  return () => {
    mapInstance.off("click", layerId, handleClick);
    mapInstance.off("mouseenter", layerId, handleMouseEnter);
    mapInstance.off("mouseleave", layerId, handleMouseLeave);
  };
}

function createTrailheadPopupElement(trail) {
  const content = document.createElement("div");
  content.className = "trailhead-popup";

  const title = document.createElement("strong");
  title.textContent = trail.name;

  const coordinates = document.createElement("p");
  coordinates.textContent = `${trail.trailhead.provisional ? "Provisional trailhead" : "Trailhead"}: ${trail.trailhead.latitude.toFixed(5)}, ${trail.trailhead.longitude.toFixed(5)}`;

  const navigationUrl = getTrailheadNavigationUrl(trail.trailhead);
  const navigationLink = document.createElement("a");
  navigationLink.className = "trailhead-popup-navigation";
  navigationLink.href = navigationUrl;
  navigationLink.textContent = "Navigate to Trailhead";

  content.append(title, coordinates, navigationLink);
  return content;
}

function createTrailheadMarkerElement(
  label,
  trailId,
  onTrailSelectRef,
  onTrailheadMarkerClick,
) {
  const element = document.createElement("div");
  element.style.width = "50px";
  element.style.height = "60px";
  element.style.cursor = "pointer";
  element.tabIndex = 0;
  element.setAttribute("role", "button");
  element.setAttribute("aria-label", label);

  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("viewBox", "0 0 100 110");
  svg.setAttribute("width", "50");
  svg.setAttribute("height", "60");

  const pin = document.createElementNS(SVG_NAMESPACE, "path");
  pin.setAttribute("d", TRAILHEAD_PIN_PATH);
  pin.setAttribute("fill", "#173d31");
  pin.setAttribute("stroke", "#ffffff");
  pin.setAttribute("stroke-width", "6");

  const center = document.createElementNS(SVG_NAMESPACE, "circle");
  center.setAttribute("cx", "50");
  center.setAttribute("cy", "47");
  center.setAttribute("r", "17");
  center.setAttribute("fill", "#d7ed75");

  svg.append(pin, center);
  element.append(svg);

  const selectTrail = (event) => {
    event.stopPropagation();
    onTrailSelectRef.current(trailId);
    onTrailheadMarkerClick(trailId);
  };
  element.addEventListener("click", selectTrail);
  element.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectTrail(event);
    }
  });

  return element;
}

function setTrailheadMarkerSize(element, selected) {
  const width = selected ? 62 : 50;
  const height = selected ? 74 : 60;
  element.style.width = `${width}px`;
  element.style.height = `${height}px`;
  const svg = element.querySelector("svg");
  svg.setAttribute("width", `${width}`);
  svg.setAttribute("height", `${height}`);
}

function Map({
  coordinates,
  savedCarLocation,
  isReturningToCar,
  isRecordingRide,
  isFollowingRide,
  onRideFollowChange,
  selectedTrailId,
  currentDate,
  onTrailSelect,
  ridePoints,
  deviceHeading,
  compassHeading,
}) {
  const mapContainer = useRef(null);
  const map = useRef(null);
  const currentLocationMarker = useRef(null);
  const currentLocationArrow = useRef(null);
  const carLocationMarker = useRef(null);
  const wasRecordingRide = useRef(false);
  const trailheadMarkers = useRef([]);
  const trailheadPopup = useRef(null);
  const removeTrailInteractions = useRef(null);
  const ridePointsRef = useRef(ridePoints);
  const locations = useRef({
    coordinates,
    savedCarLocation,
    isReturningToCar,
    isRecordingRide,
    deviceHeading,
    compassHeading,
  });
  const onTrailSelectRef = useRef(onTrailSelect);
  const selectedTrailIdRef = useRef(selectedTrailId);
  const currentDateRef = useRef(currentDate);
  const [mapLayer, setMapLayer] = useState(getInitialMapLayer);
  const mapLayerRef = useRef(mapLayer);
  const [isLayerPickerOpen, setIsLayerPickerOpen] = useState(false);
  const [mapError, setMapError] = useState("");

  useEffect(() => {
    mapLayerRef.current = mapLayer;
    window.sessionStorage.setItem(MAP_LAYER_STORAGE_KEY, mapLayer);
  }, [mapLayer]);

  useEffect(() => {
    const mapInstance = map.current;
    if (mapInstance) {
      mapInstance.setStyle(getMapStyle(mapLayer), { diff: false });
    }
  }, [mapLayer]);

  useEffect(() => {
    onTrailSelectRef.current = onTrailSelect;
  }, [onTrailSelect]);

  useEffect(() => {
    currentDateRef.current = currentDate;
    const source = map.current?.getSource(MTB_TRAILS_SOURCE_ID);
    if (source && typeof source.setData === "function") {
      source.setData(getTrailsGeoJson(currentDate));
    }
  }, [currentDate]);

  useEffect(() => {
    ridePointsRef.current = ridePoints;
    if (map.current) {
      updateRideBreadcrumbs(map.current, ridePoints);
    }
  }, [ridePoints]);

  useEffect(() => {
    if (!mapContainer.current || map.current) return undefined;
    const trailheadMarkerList = trailheadMarkers.current;

    const mapInstance = new MapLibreMap({
      container: mapContainer.current,
      style: getMapStyle(mapLayerRef.current),
      center: WESTERN_AUSTRALIA_CENTER,
      zoom: 11,
    });

    mapInstance.addControl(new NavigationControl(), "top-right");
    const pauseRideFollowing = (event) => {
      if (
        locations.current.isRecordingRide &&
        (event.type === "touchstart" ||
          event.type === "pointerdown" ||
          event.originalEvent)
      ) {
        onRideFollowChange(false);
      }
    };
    const mapInteractionContainer = mapInstance.getContainer();
    mapInteractionContainer.addEventListener("pointerdown", pauseRideFollowing);
    mapInteractionContainer.addEventListener("touchstart", pauseRideFollowing, {
      passive: true,
    });
    mapInstance.on("dragstart", pauseRideFollowing);
    mapInstance.on("zoomstart", pauseRideFollowing);
    mapInstance.on("rotatestart", pauseRideFollowing);
    mapInstance.on("pitchstart", pauseRideFollowing);
    mapInstance.on("error", (event) => {
      if (event.error) setMapError(event.error.message);
    });
    mapInstance.on("rotate", () => {
      const heading = getLocationHeading(
        locations.current.deviceHeading,
        locations.current.compassHeading,
      );
      const arrow = currentLocationArrow.current?.arrow;
      if (arrow && Number.isFinite(heading)) {
        const rotation =
          heading -
          (locations.current.isRecordingRide ? mapInstance.getBearing() : 0);
        arrow.style.transform = `rotate(${rotation}deg)`;
      }
    });
    let didInitialStyleLoad = false;
    mapInstance.on("style.load", () => {
      let trailFeatures;
      try {
        trailFeatures = getTrailsGeoJson(currentDateRef.current);
      } catch (error) {
        setMapError(`Unable to load trail routes: ${error.message}`);
        return;
      }

      mapInstance.addSource(MTB_TRAILS_SOURCE_ID, {
        type: "geojson",
        data: trailFeatures,
      });
      mapInstance.addLayer({
        id: MTB_TRAILS_LAYER_ID,
        type: "line",
        source: MTB_TRAILS_SOURCE_ID,
        filter: [
          "any",
          ["==", ["geometry-type"], "LineString"],
          ["==", ["geometry-type"], "MultiLineString"],
        ],
        layout: {
          "line-cap": "round",
          "line-join": "round",
          visibility: selectedTrailIdRef.current ? "visible" : "none",
        },
        paint: {
          "line-color": getDifficultyColorExpression(),
          "line-width": [
            "case",
            ["==", ["get", "id"], selectedTrailIdRef.current],
            3,
            2,
          ],
          "line-opacity": 1,
        },
      });
      try {
        addTrailDirectionImages(mapInstance);
      } catch (error) {
        setMapError(`Unable to render trail direction arrows: ${error.message}`);
        return;
      }
      const selectedRouteFilter = [
        "all",
        [
          "any",
          ["==", ["geometry-type"], "LineString"],
          ["==", ["geometry-type"], "MultiLineString"],
        ],
        ["==", ["get", "id"], selectedTrailIdRef.current ?? ""],
      ];
      const directionLayout = {
        "symbol-placement": "line",
        "symbol-spacing": 90,
        "icon-image": getTrailDirectionImageExpression(),
        "icon-size": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          0.5,
          12,
          0.65,
          15,
          0.8,
          18,
          0.9,
        ],
        "icon-rotation-alignment": "map",
        "icon-rotate": ["get", "directionRotation"],
        "icon-keep-upright": false,
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "icon-padding": 2,
        visibility: selectedTrailIdRef.current ? "visible" : "none",
      };
      mapInstance.addLayer({
        id: MTB_TRAIL_DIRECTIONS_LAYER_ID,
        type: "symbol",
        source: MTB_TRAILS_SOURCE_ID,
        filter: selectedRouteFilter,
        layout: directionLayout,
        paint: {
          "icon-translate": [0, 3],
        },
      });
      mapInstance.addLayer({
        id: MTB_TRAIL_REVERSE_DIRECTIONS_LAYER_ID,
        type: "symbol",
        source: MTB_TRAILS_SOURCE_ID,
        filter: [
          "all",
          ...selectedRouteFilter.slice(1),
          ["==", ["get", "directionality"], "two-way"],
        ],
        layout: {
          ...directionLayout,
          "icon-rotate": ["+", ["get", "directionRotation"], 180],
        },
        paint: {
          "icon-translate": [0, -3],
        },
      });
      mapInstance.addSource(RIDE_BREADCRUMB_SOURCE_ID, {
        type: "geojson",
        data: getRideBreadcrumbsGeoJson(ridePointsRef.current),
      });
      mapInstance.addLayer({
        id: RIDE_BREADCRUMB_LAYER_ID,
        type: "line",
        source: RIDE_BREADCRUMB_SOURCE_ID,
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": RIDE_BREADCRUMB_COLOR,
          "line-width": 6,
          "line-opacity": 0.95,
        },
      });
      trailFeatures.features.forEach((feature) => {
        if (feature.geometry.type !== "Point") return;

        const { id, label } = feature.properties;
        if (typeof id !== "string") return;

        const openTrailheadPopup = (trailId) => {
          const trail = trails.find((candidate) => candidate.id === trailId);
          if (!trail?.trailhead) return;
          const navigationUrl = getTrailheadNavigationUrl(trail.trailhead);
          if (!navigationUrl) return;

          trailheadPopup.current?.remove();
          trailheadPopup.current = new Popup({
            closeButton: true,
            closeOnClick: true,
            offset: 18,
            maxWidth: "260px",
          })
            .setLngLat(feature.geometry.coordinates)
            .setDOMContent(createTrailheadPopupElement(trail))
            .addTo(mapInstance);
        };
        const element = createTrailheadMarkerElement(
          label,
          id,
          onTrailSelectRef,
          openTrailheadPopup,
        );
        element.style.display =
          id === selectedTrailIdRef.current ? "" : "none";
        setTrailheadMarkerSize(
          element,
          id === selectedTrailIdRef.current,
        );
        const marker = new Marker({ element, anchor: "bottom" })
          .setLngLat(feature.geometry.coordinates)
          .addTo(mapInstance);
        trailheadMarkerList.push([id, { marker, element }]);
      });
      mapInstance.addLayer({
        id: MTB_TRAIL_LABELS_LAYER_ID,
        type: "symbol",
        source: MTB_TRAILS_SOURCE_ID,
        filter: [
          "all",
          ["==", ["geometry-type"], "Point"],
          ["==", ["get", "id"], selectedTrailIdRef.current],
        ],
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
          "text-size": 13,
          "text-anchor": "top",
          "text-offset": [0, 1.2],
          "text-allow-overlap": true,
          "text-ignore-placement": true,
          visibility: selectedTrailIdRef.current ? "visible" : "none",
        },
        paint: {
          "text-color": "#183b2c",
          "text-halo-color": "#ffffff",
          "text-halo-width": 2,
          "text-halo-blur": 0.5,
        },
      });
      removeTrailInteractions.current?.();
      const removeTrailLayerInteractions = [
        addTrailInteractions(mapInstance, MTB_TRAILS_LAYER_ID, onTrailSelectRef),
        addTrailInteractions(
          mapInstance,
          MTB_TRAIL_LABELS_LAYER_ID,
          onTrailSelectRef,
        ),
      ];
      removeTrailInteractions.current = () => {
        removeTrailLayerInteractions.forEach((removeInteraction) =>
          removeInteraction(),
        );
      };
      mapInstance.addSource(CAR_DISTANCE_SOURCE_ID, {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: [],
        },
      });
      mapInstance.addLayer({
        id: CAR_DISTANCE_LAYER_ID,
        type: "line",
        source: CAR_DISTANCE_SOURCE_ID,
        layout: {
          visibility:
            selectedTrailIdRef.current || locations.current.isReturningToCar
              ? "visible"
              : "none",
        },
        paint: {
          "line-color": "#168bff",
          "line-width": 4,
          "line-opacity": 0.85,
        },
      });
      updateConnectionLine(
        mapInstance,
        locations.current.coordinates,
        locations.current.savedCarLocation,
      );

      if (!didInitialStyleLoad) {
        didInitialStyleLoad = true;
        if (
          locations.current.isRecordingRide &&
          locations.current.coordinates
        ) {
          const { latitude, longitude } = locations.current.coordinates;
          mapInstance.jumpTo(
            getRideCameraOptions(
              mapInstance,
              [longitude, latitude],
              getLocationHeading(
                locations.current.deviceHeading,
                locations.current.compassHeading,
              ),
              0,
            ),
          );
          wasRecordingRide.current = true;
        } else if (selectedTrailIdRef.current) {
          fitToTrail(mapInstance, selectedTrailIdRef.current);
        } else if (locations.current.coordinates) {
          const { latitude, longitude } = locations.current.coordinates;
          mapInstance.flyTo({ center: [longitude, latitude], zoom: 14 });
        }
      }
    });
    map.current = mapInstance;

    return () => {
      mapInteractionContainer.removeEventListener(
        "pointerdown",
        pauseRideFollowing,
      );
      mapInteractionContainer.removeEventListener(
        "touchstart",
        pauseRideFollowing,
      );
      removeTrailInteractions.current?.();
      removeTrailInteractions.current = null;
      trailheadPopup.current?.remove();
      trailheadPopup.current = null;
      currentLocationMarker.current?.remove();
      currentLocationMarker.current = null;
      currentLocationArrow.current = null;
      carLocationMarker.current?.remove();
      carLocationMarker.current = null;
      trailheadMarkerList.forEach(([, { marker }]) => marker.remove());
      trailheadMarkerList.length = 0;
      mapInstance.remove();
      map.current = null;
    };
  }, [onRideFollowChange]);

  useEffect(() => {
    selectedTrailIdRef.current = selectedTrailId;
    const mapInstance = map.current;
    if (!mapInstance || !mapInstance.getLayer(MTB_TRAILS_LAYER_ID)) return;

    mapInstance.setPaintProperty(MTB_TRAILS_LAYER_ID, "line-width", [
      "case",
      ["==", ["get", "id"], selectedTrailId],
      9,
      5,
    ]);
    mapInstance.setPaintProperty(
      MTB_TRAILS_LAYER_ID,
      "line-color",
      getDifficultyColorExpression(),
    );
    const trailVisibility = selectedTrailId ? "visible" : "none";
    const selectedRouteFilter = [
      "all",
      [
        "any",
        ["==", ["geometry-type"], "LineString"],
        ["==", ["geometry-type"], "MultiLineString"],
      ],
      ["==", ["get", "id"], selectedTrailId ?? ""],
    ];
    [MTB_TRAIL_DIRECTIONS_LAYER_ID, MTB_TRAIL_REVERSE_DIRECTIONS_LAYER_ID]
      .forEach((layerId) => {
        mapInstance.setFilter(
          layerId,
          layerId === MTB_TRAIL_REVERSE_DIRECTIONS_LAYER_ID
            ? [
                "all",
                ...selectedRouteFilter.slice(1),
                ["==", ["get", "directionality"], "two-way"],
              ]
            : selectedRouteFilter,
        );
        mapInstance.setLayoutProperty(layerId, "visibility", trailVisibility);
      });
    mapInstance.setLayoutProperty(
      MTB_TRAILS_LAYER_ID,
      "visibility",
      trailVisibility,
    );
    mapInstance.setLayoutProperty(
      MTB_TRAIL_LABELS_LAYER_ID,
      "visibility",
      trailVisibility,
    );
    if (mapInstance.getLayer(CAR_DISTANCE_LAYER_ID)) {
      mapInstance.setLayoutProperty(
        CAR_DISTANCE_LAYER_ID,
        "visibility",
        selectedTrailId || isReturningToCar ? "visible" : "none",
      );
    }
    trailheadMarkers.current.forEach(([trailId, { element }]) => {
      element.style.display = trailId === selectedTrailId ? "" : "none";
      setTrailheadMarkerSize(element, trailId === selectedTrailId);
    });
    if (mapInstance.getLayer(MTB_TRAIL_LABELS_LAYER_ID)) {
      mapInstance.setFilter(MTB_TRAIL_LABELS_LAYER_ID, [
        "all",
        ["==", ["geometry-type"], "Point"],
        ["==", ["get", "id"], selectedTrailId],
      ]);
    }
    if (selectedTrailId) {
      fitToTrail(mapInstance, selectedTrailId);
    }
  }, [isReturningToCar, selectedTrailId]);

  useEffect(() => {
    const mapInstance = map.current;
    locations.current = {
      coordinates,
      savedCarLocation,
      isReturningToCar,
      isRecordingRide,
      deviceHeading,
      compassHeading,
    };
    if (!mapInstance) return;

    if (coordinates) {
      const currentPosition = [coordinates.longitude, coordinates.latitude];
      if (isReturningToCar && savedCarLocation) {
        const bounds = new LngLatBounds()
          .extend(currentPosition)
          .extend([savedCarLocation.longitude, savedCarLocation.latitude]);
        mapInstance.fitBounds(bounds, {
          padding: 80,
          maxZoom: 16,
          duration: 500,
        });
      } else if (isRecordingRide) {
        if (isFollowingRide) {
          mapInstance.easeTo(
            getRideCameraOptions(
              mapInstance,
              currentPosition,
              getLocationHeading(deviceHeading, compassHeading),
              wasRecordingRide.current ? 500 : 0,
            ),
          );
        }
        wasRecordingRide.current = true;
      } else if (wasRecordingRide.current) {
        mapInstance.easeTo({
          center: currentPosition,
          zoom: selectedTrailId ? mapInstance.getZoom() : 14,
          bearing: 0,
          pitch: 0,
          offset: [0, 0],
          duration: 500,
          essential: true,
        });
        wasRecordingRide.current = false;
      } else {
        if (!selectedTrailId) {
          mapInstance.flyTo({ center: currentPosition, zoom: 14 });
        }
      }

      if (currentLocationMarker.current) {
        currentLocationMarker.current.setLngLat(currentPosition);
      } else {
        const { element, arrow, dot } = createCurrentLocationArrowElement();
        currentLocationMarker.current = new Marker({
          element,
          anchor: "center",
        })
          .setLngLat(currentPosition)
          .addTo(mapInstance);
        currentLocationArrow.current = { arrow, dot, element };
      }

      if (currentLocationArrow.current) {
        const heading = getLocationHeading(deviceHeading, compassHeading);
        const { arrow, dot, element } = currentLocationArrow.current;
        const hasHeading = Number.isFinite(heading);
        console.info("[TrailMate] Applying location marker heading", {
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
          gpsHeading: deviceHeading,
          compassHeading,
          appliedHeading: hasHeading ? heading : null,
          arrowVisible: hasHeading,
        });
        arrow.style.display = hasHeading ? "block" : "none";
        dot.style.display = hasHeading ? "none" : "block";
        if (hasHeading) {
          const rotation =
            heading - (isRecordingRide ? mapInstance.getBearing() : 0);
          arrow.style.transform = `rotate(${rotation}deg)`;
          element.setAttribute(
            "aria-label",
            "Current GPS location and direction",
          );
        } else {
          element.setAttribute("aria-label", "Current GPS location");
        }
      }
    } else {
      if (!isRecordingRide) {
        wasRecordingRide.current = false;
      }
      currentLocationMarker.current?.remove();
      currentLocationMarker.current = null;
      currentLocationArrow.current = null;
    }

    if (!savedCarLocation || (!selectedTrailId && !isReturningToCar)) {
      carLocationMarker.current?.remove();
      carLocationMarker.current = null;
      return;
    }

    const carPosition = [
      savedCarLocation.longitude,
      savedCarLocation.latitude,
    ];

    if (carLocationMarker.current) {
      carLocationMarker.current.setLngLat(carPosition);
    } else {
      const carIcon = document.createElement("div");
      carIcon.className = "car-map-marker";
      carIcon.textContent = "🚗";
      carIcon.setAttribute("role", "img");
      carIcon.setAttribute("aria-label", "Saved car location");
      carLocationMarker.current = new Marker({ element: carIcon })
        .setLngLat(carPosition)
        .addTo(mapInstance);
    }
  }, [
    coordinates,
    compassHeading,
    deviceHeading,
    isFollowingRide,
    isReturningToCar,
    isRecordingRide,
    savedCarLocation,
    selectedTrailId,
  ]);

  useEffect(() => {
    if (map.current) {
      updateConnectionLine(map.current, coordinates, savedCarLocation);
    }
  }, [coordinates, isRecordingRide, savedCarLocation]);

  return (
    <div className="map-shell">
      <div
        className="map-container"
        ref={mapContainer}
        aria-label="Map of mountain bike trails in Western Australia"
      />
      {isRecordingRide && !isFollowingRide && (
        <button
          className="ride-recenter-button"
          type="button"
          onClick={() => onRideFollowChange(true)}
        >
          Recenter
        </button>
      )}
      <div className="map-layer-picker">
        {isLayerPickerOpen && (
          <div
            id="map-layer-options"
            className="map-layer-options"
            role="group"
            aria-label="Map layer"
          >
            {MAP_LAYERS.map(({ id, label }) => (
              <button
                key={id}
                className={`map-layer-option${mapLayer === id ? " is-active" : ""}`}
                type="button"
                aria-pressed={mapLayer === id}
                onClick={() => {
                  setMapLayer(id);
                  setIsLayerPickerOpen(false);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <button
          className="map-layer-toggle"
          type="button"
          aria-expanded={isLayerPickerOpen}
          aria-controls="map-layer-options"
          onClick={() => setIsLayerPickerOpen((isOpen) => !isOpen)}
        >
          <span aria-hidden="true">▱</span>
          Layers
        </button>
      </div>
      {mapError && (
        <p className="map-error" role="alert">
          Map error: {mapError}
        </p>
      )}
    </div>
  );
}

export default Map;
