import type { Borough } from "../lib/schema";

export type SourceType = "html-table" | "directory" | "image-flyer" | "places";

export interface SourceConfig {
  id: string;
  name: string;
  url: string;
  type: SourceType;
  /** Deterministic extractor, or `agent` to run the brief against a model. */
  extractor: "birmingham-forward-steps" | "agent";
  /** Used when geocoding cannot determine the borough. */
  borough?: Borough;
  brief?: string;
  enabled: boolean;
  notes?: string;
}

/**
 * The source registry. Adding a source is a human decision: it records where
 * the data comes from and how it may be used.
 */
export const SOURCES: Record<string, SourceConfig> = {
  "birmingham-forward-steps": {
    id: "birmingham-forward-steps",
    name: "Birmingham Forward Steps",
    url: "https://www.bhamcommunity.nhs.uk/bfs-hubs",
    type: "html-table",
    extractor: "birmingham-forward-steps",
    borough: "Birmingham",
    brief: "briefs/birmingham-forward-steps.md",
    enabled: true,
    notes:
      "Ten district tables of stay-and-play sessions. robots.txt allows the path, crawl-delay 10s.",
  },
  "sandwell-family-hubs": {
    id: "sandwell-family-hubs",
    name: "Sandwell Family Hubs",
    url: "https://www.sandwellfamilyhubs.com/services/",
    type: "image-flyer",
    extractor: "agent",
    borough: "Sandwell",
    brief: "briefs/sandwell-family-hubs.md",
    enabled: false,
    notes:
      "Schedules only exist as JPEG flyers linked from each service page. Needs a vision model.",
  },
};

/**
 * Looks up a source by id.
 *
 * @param id Source identifier.
 * @returns The source, or undefined.
 */
export function getSource(id: string): SourceConfig | undefined {
  return SOURCES[id];
}
