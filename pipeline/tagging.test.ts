import assert from "node:assert/strict";
import test from "node:test";
import { tagListing } from "./tagging";

test("tags stay-and-play variants, including ampersands", () => {
  assert.deepEqual(tagListing({ title: "Stay and Play", description: "" }), [
    "Stay & play",
  ]);
  assert.deepEqual(tagListing({ title: "Stay & Play", description: "" }), [
    "Stay & play",
  ]);
});

test("tags a named toddler group as stay and play", () => {
  assert.deepEqual(
    tagListing({ title: "Moorpool Toddler Group", description: "" }),
    ["Stay & play"],
  );
});

test("tags rhyme sessions", () => {
  assert.deepEqual(
    tagListing({ title: "Baby Rhymetime", description: "" }),
    ["Rhyme time"],
  );
});

test("tags from the description as well as the title", () => {
  const tags = tagListing({
    title: "Little Explorers",
    description: "Outdoor forest school for toddlers",
  });
  assert.ok(tags.includes("Outdoor"));
});

test("adds factual tags from the record", () => {
  const tags = tagListing({
    title: "Baby Club",
    description: "",
    termTimeOnly: true,
    isFree: true,
  });
  assert.deepEqual(tags.sort(), ["Free", "Term time only"]);
});

test("tags from the source's own category", () => {
  const tags = tagListing({
    title: "Little Dwellings",
    description: "",
    category: "Stay and Play",
  });
  assert.deepEqual(tags, ["Stay & play"]);
});

test("tags breastfeeding support from the text or BfN name", () => {
  assert.deepEqual(
    tagListing({
      title: "Brunswick Babies",
      description: "Sandwell BfN (term time) Breastfeeding Support Groups",
    }),
    ["Breastfeeding support"],
  );
  assert.deepEqual(
    tagListing({ title: "Little Ferns", description: "BfN support group" }),
    ["Breastfeeding support"],
  );
});

test("returns nothing when the text matches no vocabulary", () => {
  assert.deepEqual(tagListing({ title: "Coffee Morning", description: "" }), []);
});
