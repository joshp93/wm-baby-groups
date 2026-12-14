import assert from "node:assert/strict";
import test from "node:test";
import {
  newServiceLinks,
  parseFlyerImages,
  parseServiceLinks,
} from "./image-flyer";

const ORIGIN = "https://www.sandwellfamilyhubs.com";

test("finds and dedupes service links, absolute or relative", () => {
  const html = `
    <a href="https://www.sandwellfamilyhubs.com/services/18-baby-club/">Baby Club</a>
    <a href="/services/18-baby-club/">Baby Club again</a>
    <a href="https://www.sandwellfamilyhubs.com/services/184-baby-massage/">Baby Massage</a>
    <a href="/services/?page=2">Next</a>
  `;

  assert.deepEqual(parseServiceLinks(html, ORIGIN), [
    `${ORIGIN}/services/18-baby-club/`,
    `${ORIGIN}/services/184-baby-massage/`,
  ]);
});

test("reports only service links not already collected", () => {
  const known = new Set([
    `${ORIGIN}/services/18-baby-club/`,
    `${ORIGIN}/services/184-baby-massage/`,
  ]);
  const html = `
    <a href="/services/18-baby-club/">Baby Club</a>
    <a href="/services/265-go-play-sandwell/">Go Play</a>
    <a href="/services/?page=2">Next</a>
  `;

  assert.deepEqual(newServiceLinks(known, html, ORIGIN), [
    `${ORIGIN}/services/265-go-play-sandwell/`,
  ]);
});

test("reports nothing new when the index repeats itself", () => {
  const known = new Set([`${ORIGIN}/services/18-baby-club/`]);
  const html = `<a href="/services/18-baby-club/">Baby Club</a>`;

  assert.deepEqual(newServiceLinks(known, html, ORIGIN), []);
});

test("keeps timetable images and drops site chrome", () => {
  const html = `
    <img src="/icons/favicon-32x32.png">
    <img src="/img/banner-family.jpg">
    <img src="/upload/Baby%20Club%2026.jpg">
    <img src="/upload/sessions/Baby massage.jpg">
    <img src="/upload/logo.png">
  `;

  assert.deepEqual(parseFlyerImages(html, ORIGIN), [
    `${ORIGIN}/upload/Baby%20Club%2026.jpg`,
    `${ORIGIN}/upload/sessions/Baby%20massage.jpg`,
  ]);
});

test("also accepts a timetable linked as an anchor", () => {
  const html = `<a href="/upload/sessions/Baby massage.jpg">View the latest timetable here</a>`;
  assert.deepEqual(parseFlyerImages(html, ORIGIN), [
    `${ORIGIN}/upload/sessions/Baby%20massage.jpg`,
  ]);
});
