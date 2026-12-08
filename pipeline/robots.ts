import { USER_AGENT } from "./config";

export interface RobotsRules {
  canFetch(path: string): boolean;
  crawlDelayMs: number;
  origin: "robots.txt" | "absent";
}

const ALLOW_ALL: RobotsRules = {
  canFetch: () => true,
  crawlDelayMs: 0,
  origin: "absent",
};

interface Rule {
  allow: boolean;
  pattern: string;
}

interface Group {
  agents: string[];
  rules: Rule[];
  crawlDelayMs: number;
}

/**
 * Splits robots.txt into agent groups.
 *
 * @param body Raw robots.txt contents.
 * @returns Parsed groups, in file order.
 */
function parseGroups(body: string): Group[] {
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;

    const colon = line.indexOf(":");
    if (colon === -1) continue;

    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelayMs: 0 };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }

    lastWasAgent = false;
    if (!current) continue;

    if (field === "disallow" && value) {
      current.rules.push({ allow: false, pattern: value });
    } else if (field === "allow" && value) {
      current.rules.push({ allow: true, pattern: value });
    } else if (field === "crawl-delay") {
      const seconds = Number.parseFloat(value);
      if (Number.isFinite(seconds) && seconds >= 0) {
        current.crawlDelayMs = Math.min(seconds * 1000, 60_000);
      }
    }
  }

  return groups;
}

/**
 * Converts a robots.txt path pattern into an anchored regular expression.
 *
 * `*` is a wildcard; everything else, including `?`, is literal. A trailing
 * `$` anchors the end of the URL.
 *
 * @param pattern Pattern as written in robots.txt.
 * @returns A regex that matches a request path.
 */
function patternToRegex(pattern: string): RegExp {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const escaped = body
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");

  return new RegExp(`^${escaped}${anchored ? "$" : ""}`);
}

/**
 * Builds the rule set for the first group that names us, falling back to `*`.
 *
 * @param groups Parsed groups.
 * @param userAgent Our user agent string.
 * @returns Rules that can answer `canFetch`.
 */
function rulesFor(groups: Group[], userAgent: string): RobotsRules {
  const ua = userAgent.toLowerCase();
  const specific = groups.find((group) =>
    group.agents.some((agent) => agent !== "*" && ua.includes(agent)),
  );
  const wildcard = groups.find((group) => group.agents.includes("*"));
  const group = specific ?? wildcard;

  if (!group) return ALLOW_ALL;

  const rules = group.rules.map((rule) => ({
    ...rule,
    regex: patternToRegex(rule.pattern),
  }));

  return {
    origin: "robots.txt",
    crawlDelayMs: group.crawlDelayMs,
    canFetch(path: string): boolean {
      let winner: { allow: boolean; length: number } | null = null;

      for (const rule of rules) {
        if (!rule.regex.test(path)) continue;
        const length = rule.pattern.length;
        if (
          !winner ||
          length > winner.length ||
          (length === winner.length && !rule.allow)
        ) {
          winner = { allow: rule.allow, length };
        }
      }

      return winner?.allow ?? true;
    },
  };
}

/**
 * Builds rules from robots.txt text without touching the network.
 *
 * @param body robots.txt contents.
 * @param userAgent Our user agent string.
 * @returns Rules that can answer `canFetch`.
 */
export function rulesFromText(
  body: string,
  userAgent: string = USER_AGENT,
): RobotsRules {
  return rulesFor(parseGroups(body), userAgent);
}

/**
 * Fetches and parses a host's robots.txt.
 *
 * A missing or unreadable file is treated as "allow", which is the convention
 * crawlers follow.
 *
 * @param origin Scheme and host, e.g. `https://example.org`.
 * @param userAgent Our user agent string.
 * @returns Rules for the host.
 */
export async function loadRobots(
  origin: string,
  userAgent: string = USER_AGENT,
): Promise<RobotsRules> {
  try {
    const response = await fetch(`${origin}/robots.txt`, {
      headers: { "user-agent": userAgent },
      signal: AbortSignal.timeout(15_000),
      redirect: "follow",
    });

    if (!response.ok) return ALLOW_ALL;
    return rulesFromText(await response.text(), userAgent);
  } catch {
    return ALLOW_ALL;
  }
}

export { ALLOW_ALL };
