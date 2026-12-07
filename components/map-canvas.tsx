"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import type { FeatureCollection, Point } from "geojson";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef } from "react";
import type { ListingFeatureProperties } from "@/lib/geojson";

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

interface MapCanvasProps {
  features: FeatureCollection<Point, ListingFeatureProperties>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

/**
 * Renders the MapLibre map and keeps its data and selection in sync with
 * React state.
 *
 * @param props Map data, the selected listing id and the selection callback.
 * @returns The map container.
 */
export function MapCanvas({ features, selectedId, onSelect }: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const dataRef = useRef(features);
  const onSelectRef = useRef(onSelect);

  useEffect(() => {
    dataRef.current = features;
    onSelectRef.current = onSelect;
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
          const id = event.features?.[0]?.properties?.id;
          if (typeof id === "string") onSelectRef.current(id);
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
      });

      resizeObserver = new ResizeObserver(() => {
        if (!map) return;
        const center = map.getCenter();
        map.resize();
        map.setCenter(center);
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
    if (!map || !selectedId) return;

    const feature = dataRef.current.features.find(
      (candidate) => candidate.properties?.id === selectedId,
    );
    if (!feature) return;

    const isNarrow = window.innerWidth < 1024;

    map.flyTo({
      center: feature.geometry.coordinates as [number, number],
      zoom: Math.max(map.getZoom(), 15.2),
      duration: 700,
      offset: isNarrow ? [0, -150] : [190, 0],
    });
  }, [selectedId]);

  return <div ref={containerRef} className="h-full w-full" />;
}
