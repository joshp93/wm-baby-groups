import type { Borough } from "../lib/schema";

export type SourceType =
  | "html-table"
  | "directory"
  | "image-flyer"
  | "browser"
  | "places";

export interface SourceConfig {
  id: string;
  name: string;
  /** Admin-facing hint: what the site holds and how to read it. */
  description: string;
  url: string;
  type: SourceType;
  /** Deterministic extractor, `agent` for one document, or `browser-agent`. */
  extractor:
    | "birmingham-forward-steps"
    | "agent"
    | "browser-agent"
    | "sandwell-changes"
    | "newbeginnings-community";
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
    description:
      "One page of stay-and-play sessions arranged as ten district tables. Read the tables directly; no clicking needed.",
    url: "https://www.bhamcommunity.nhs.uk/bfs-hubs",
    type: "html-table",
    extractor: "birmingham-forward-steps",
    borough: "Birmingham",
    brief: "briefs/birmingham-forward-steps.md",
    enabled: true,
    notes:
      "Ten district tables of stay-and-play sessions. robots.txt allows the path, crawl-delay 10s.",
  },
  "sandwell-changes-activities": {
    id: "sandwell-changes-activities",
    name: "Changes Activities",
    description:
      "This website contains multiple different pages which include relevant baby group information. This page contains baby groups data we need to scrape. In order to see the details, you need to click on an item.",
    url: "https://sandwellchanges.co.uk/section/changes-activities",
    type: "browser",
    extractor: "browser-agent",
    borough: "Sandwell",
    enabled: true,
    notes: "Blazor table; each row opens a detail panel with venue, postcode and time.",
  },
  "sandwell-changes-ready-to-learn": {
    id: "sandwell-changes-ready-to-learn",
    name: "Ready to Learn",
    description:
      "Another section of the same Changes portal. Click each listed session to open its details.",
    url: "https://sandwellchanges.co.uk/section/ready-to-learn",
    type: "browser",
    extractor: "browser-agent",
    borough: "Sandwell",
    enabled: true,
    notes: "Same table and detail panel as Changes Activities.",
  },
  "sandwell-changes-you-are-3": {
    id: "sandwell-changes-you-are-3",
    name: "You are 3!",
    description:
      "Another section of the same Changes portal. Click each listed session to open its details.",
    url: "https://sandwellchanges.co.uk/section/you-are-3",
    type: "browser",
    extractor: "browser-agent",
    borough: "Sandwell",
    enabled: true,
    notes: "Same table and detail panel as Changes Activities.",
  },
  "sandwell-family-hubs": {
    id: "sandwell-family-hubs",
    name: "Sandwell Family Hubs",
    description:
      "Service pages whose timetable is a printed flyer image. Open each service page and read the timetable image, not just the text.",
    url: "https://www.sandwellfamilyhubs.com/services/",
    type: "image-flyer",
    extractor: "agent",
    borough: "Sandwell",
    brief: "briefs/sandwell-family-hubs.md",
    enabled: true,
    notes:
      "Schedules only exist as JPEG flyers linked from each service page. Needs a vision model.",
  },
  "newbeginnings-community": {
    id: "newbeginnings-community",
    name: "New Beginnings Community",
    description:
      "An independent hub's under-5 programme. Sessions are printed in prose with day, time, ages and cost. Its Sandwell Changes Programme sessions are left to the Changes portal.",
    url: "https://www.newbeginningscommunity.co.uk/under-5-s-sessions",
    type: "directory",
    extractor: "newbeginnings-community",
    borough: "Sandwell",
    brief: "briefs/newbeginnings-community.md",
    enabled: true,
    notes:
      "Independent hub and Family Hub spoke in Smethwick. Schedules are prose.",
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


