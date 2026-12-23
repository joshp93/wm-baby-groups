"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import type { FeatureCollection, Point } from "geojson";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef } from "react";
import {
  buildRadiusFeature,
  type ListingFeatureProperties,
} from "@/lib/geojson";
import type { LocationFilter } from "@/lib/types";

const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";

/** Centre of the West Midlands metropolitan county, used before the fit runs. */
const REGION_CENTER: [number, number] = [-1.9, 52.48];

/** Fallback bounds, used when the dataset is empty. */
const REGION_BOUNDS: [[number, number], [number, number]] = [
  [-2.24, 52.35],
  [-1.44, 52.64],
];

interface Box {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

/**
 * Computes the bounding box of every feature.
 *
 * @param features Features to measure.
 * @returns Longitude and latitude extents.
 */
function boundsOf(
  features: FeatureCollection<Point, ListingFeatureProperties>,
): Box {
  if (features.features.length === 0) {
    return {
      minLng: REGION_BOUNDS[0][0],
      minLat: REGION_BOUNDS[0][1],
      maxLng: REGION_BOUNDS[1][0],
      maxLat: REGION_BOUNDS[1][1],
    };
  }

  return features.features.reduce<Box>(
    (box, feature) => {
      const [lng, lat] = feature.geometry.coordinates;
      return {
        minLng: Math.min(box.minLng, lng),
        minLat: Math.min(box.minLat, lat),
        maxLng: Math.max(box.maxLng, lng),
        maxLat: Math.max(box.maxLat, lat),
      };
    },
    {
      minLng: Number.POSITIVE_INFINITY,
      minLat: Number.POSITIVE_INFINITY,
      maxLng: Number.NEGATIVE_INFINITY,
      maxLat: Number.NEGATIVE_INFINITY,
    },
  );
}

/**
 * Frames the dataset at a sensible zoom for the current viewport.
 *
 * The latitude span is widened to match the container's aspect ratio, so a
 * portrait phone fits the region across its width instead of zooming out to
 * include half of Staffordshire.
 *
 * @param map The map instance.
 * @param container The map element.
 * @param features Features to frame.
 */
function fitToData(
  map: MapLibreMap,
  container: HTMLElement,
  features: FeatureCollection<Point, ListingFeatureProperties>,
): void {
  const box = boundsOf(features);
  const lngSpan = Math.max(0.2, box.maxLng - box.minLng);
  const latSpan = Math.max(0.12, box.maxLat - box.minLat);
  const aspect = container.clientHeight / Math.max(1, container.clientWidth);
  const midLat = (box.minLat + box.maxLat) / 2;

  // Mercator stretches latitude by 1/cos(lat), so the degree span that matches
  // the container's aspect ratio is narrower than the raw ratio suggests.
  const latToLng = Math.cos((midLat * Math.PI) / 180);
  const paddedLat = Math.max(latSpan, lngSpan * aspect * latToLng);

  map.fitBounds(
    [
      [box.minLng, midLat - paddedLat / 2],
      [box.maxLng, midLat + paddedLat / 2],
    ],
    { padding: 28, maxZoom: 12, duration: 0 },
  );
}

const EMPTY_FEATURES: FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

interface MapCanvasProps {
  features: FeatureCollection<Point, ListingFeatureProperties>;
  selectedId: string | null;
  location: LocationFilter | null;
  radiusMiles: number;
  onSelect: (id: string | null) => void;
  /** Called with every listing id when a click hits several at one location. */
  onAmbiguous: (ids: string[]) => void;
}

/**
 * Draws or clears the search radius overlay on the map.
 *
 * @param map Map instance whose sources have loaded.
 * @param location Selected address, or null to clear.
 * @param radiusMiles Search radius in miles.
 * @param fit Whether to frame the radius.
 */
function applySearchRadius(
  map: MapLibreMap,
  location: LocationFilter | null,
  radiusMiles: number,
  fit: boolean,
): void {
  const radiusSource = map.getSource("search-radius") as
    | GeoJSONSource
    | undefined;
  const centreSource = map.getSource("search-centre") as
    | GeoJSONSource
    | undefined;
  if (!radiusSource || !centreSource) return;

  if (!location) {
    radiusSource.setData(EMPTY_FEATURES);
    centreSource.setData(EMPTY_FEATURES);
    return;
  }

  const circle = buildRadiusFeature(location, radiusMiles);
  radiusSource.setData(circle);
  centreSource.setData({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Point",
          coordinates: [location.lng, location.lat],
        },
      },
    ],
  });

  if (!fit) return;
  const ring = circle.features[0].geometry.coordinates[0];
  const lngs = ring.map(([lng]) => lng);
  const lats = ring.map(([, lat]) => lat);
  map.fitBounds(
    [
      [Math.min(...lngs), Math.min(...lats)],
      [Math.max(...lngs), Math.max(...lats)],
    ],
    { padding: 48, maxZoom: 14, duration: 700 },
  );
}

/**
 * Renders the MapLibre map and keeps its data and selection in sync with
 * React state.
 *
 * @param props Map data, the selected listing id and the selection callback.
 * @returns The map container.
 */
export function MapCanvas({
  features,
  selectedId,
  location,
  radiusMiles,
  onSelect,
  onAmbiguous,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const dataRef = useRef(features);
  const locationRef = useRef(location);
  const radiusRef = useRef(radiusMiles);
  const onSelectRef = useRef(onSelect);
  const onAmbiguousRef = useRef(onAmbiguous);

  useEffect(() => {
    dataRef.current = features;
    locationRef.current = location;
    radiusRef.current = radiusMiles;
    onSelectRef.current = onSelect;
    onAmbiguousRef.current = onAmbiguous;
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let map: MapLibreMap | null = null;
    let resizeObserver: ResizeObserver | null = null;

    void (async () => {
      const maplibregl = await import("maplibre-gl");
      if (cancelled) return;

      maplibregl.setWorkerUrl(
        new URL(
          "/vendor/maplibre-gl/maplibre-gl-worker.mjs",
          window.location.origin,
        ).href,
      );

      map = new maplibregl.Map({
        container,
        style: STYLE_URL,
        center: REGION_CENTER,
        zoom: 9,
        minZoom: 8,
        maxZoom: 17,
        attributionControl: false,
      });
      mapRef.current = map;
      map.addControl(
        new maplibregl.NavigationControl({ showCompass: false }),
        "top-right",
      );
      map.addControl(
        new maplibregl.AttributionControl({ compact: true }),
        "bottom-right",
      );

      if (container.clientWidth >= 1024) {
        map.addControl(
          new maplibregl.ScaleControl({ unit: "metric" }),
          "bottom-left",
        );
      }

      map.on("load", () => {
        if (!map) return;

        fitToData(map, container, dataRef.current);

        map.addSource("search-radius", {
          type: "geojson",
          data: EMPTY_FEATURES,
        });
        map.addLayer({
          id: "search-radius-fill",
          type: "fill",
          source: "search-radius",
          paint: {
            "fill-color": "#0f766e",
            "fill-opacity": 0.1,
          },
        });
        map.addLayer({
          id: "search-radius-line",
          type: "line",
          source: "search-radius",
          paint: {
            "line-color": "#0f766e",
            "line-width": 2,
            "line-opacity": 0.7,
          },
        });
        map.addSource("search-centre", {
          type: "geojson",
          data: EMPTY_FEATURES,
        });
        map.addLayer({
          id: "search-centre",
          type: "circle",
          source: "search-centre",
          paint: {
            "circle-radius": 5,
            "circle-color": "#0f766e",
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 2,
          },
        });

        map.addSource("listings", {
          type: "geojson",
          data: dataRef.current,
          cluster: true,
          clusterMaxZoom: 14,
          clusterRadius: 46,
          promoteId: "id",
        });

        map.addLayer({
          id: "clusters",
          type: "circle",
          source: "listings",
          filter: ["has", "point_count"],
          paint: {
            "circle-color": "#0f766e",
            "circle-opacity": 0.92,
            "circle-radius": ["step", ["get", "point_count"], 17, 5, 21, 15, 26],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 3,
          },
        });

        map.addLayer({
          id: "cluster-count",
          type: "symbol",
          source: "listings",
          filter: ["has", "point_count"],
          layout: {
            "text-field": "{point_count_abbreviated}",
            "text-font": ["Noto Sans Bold"],
            "text-size": 12,
          },
          paint: { "text-color": "#ffffff" },
        });

        map.addLayer({
          id: "unclustered",
          type: "circle",
          source: "listings",
          filter: ["!", ["has", "point_count"]],
          paint: {
            "circle-color": ["get", "colour"],
            "circle-radius": 8.5,
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 2.5,
          },
        });

        map.addLayer({
          id: "listing-selected",
          type: "circle",
          source: "listings",
          filter: ["==", ["get", "id"], ""],
          paint: {
            "circle-color": ["get", "colour"],
            "circle-opacity": 0.2,
            "circle-radius": 18,
            "circle-stroke-color": ["get", "colour"],
            "circle-stroke-width": 3,
          },
        });

        map.on("click", "clusters", (event) => {
          const feature = event.features?.[0];
          if (!feature || !map) return;
          const clusterId = feature.properties?.cluster_id as number;

          void (map.getSource("listings") as GeoJSONSource)
            .getClusterExpansionZoom(clusterId)
            .then((zoom) => {
              map?.easeTo({
                center: (feature.geometry as Point).coordinates as [
                  number,
                  number,
                ],
                zoom,
              });
            });
        });

        map.on("click", "unclustered", (event) => {
          const clicked = event.features?.[0];
          if (!clicked) return;
          const clickedId = clicked.properties?.id;
          const coordinates = (clicked.geometry as Point).coordinates;
          const locationKey = `${coordinates[0].toFixed(5)},${coordinates[1].toFixed(5)}`;
          const ids = new Set<string>();

          for (const feature of dataRef.current.features) {
            const [lng, lat] = feature.geometry.coordinates;
            if (`${lng.toFixed(5)},${lat.toFixed(5)}` !== locationKey) continue;
            const id = feature.properties?.id;
            if (typeof id === "string") ids.add(id);
          }
          if (ids.size === 0 && typeof clickedId === "string") ids.add(clickedId);

          const matches = [...ids];
          if (matches.length > 1) onAmbiguousRef.current(matches);
          else if (matches.length === 1) onSelectRef.current(matches[0]);
        });

        map.on("click", (event) => {
          const hits = map?.queryRenderedFeatures(event.point, {
            layers: ["clusters", "unclustered"],
          });
          if (!hits || hits.length === 0) onSelectRef.current(null);
        });

        for (const layer of ["clusters", "unclustered"]) {
          map.on("mouseenter", layer, () => {
            if (map) map.getCanvas().style.cursor = "pointer";
          });
          map.on("mouseleave", layer, () => {
            if (map) map.getCanvas().style.cursor = "";
          });
        }

        applySearchRadius(
          map,
          locationRef.current,
          radiusRef.current,
          true,
        );
      });

      resizeObserver = new ResizeObserver(() => {
        if (!map) return;
        const center = map.getCenter();
        const moving = map.isMoving();
        map.resize();
        if (!moving && !map.isMoving()) map.setCenter(center);
      });
      resizeObserver.observe(container);
    })();

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const source = mapRef.current?.getSource("listings") as
      | GeoJSONSource
      | undefined;
    source?.setData(features);
  }, [features]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getLayer("listing-selected")) return;
    map.setFilter("listing-selected", ["==", ["get", "id"], selectedId ?? ""]);
  }, [selectedId, features]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    applySearchRadius(map, location, radiusMiles, true);
  }, [location, radiusMiles]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedId) return;

    const feature = dataRef.current.features.find(
      (candidate) => candidate.properties?.id === selectedId,
    );
    if (!feature) return;

    const isNarrow = window.innerWidth < 1024;
    const frame = window.requestAnimationFrame(() => {
      if (!mapRef.current) return;
      map.resize();
      map.flyTo({
        center: feature.geometry.coordinates as [number, number],
        zoom: Math.max(map.getZoom(), 15.2),
        duration: 700,
        offset: isNarrow ? [0, -150] : [190, 0],
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [selectedId]);

  return <div ref={containerRef} className="h-full w-full" />;
}
