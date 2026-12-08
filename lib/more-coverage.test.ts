import assert from "node:assert/strict";
import test from "node:test";
import { normalizeMoreCoverage } from "./more-coverage.ts";

test("legacy stories without more_coverage keep an empty list", () => {
  assert.deepEqual(normalizeMoreCoverage(undefined, [{ url: "https://example.org/main" }]), []);
});

test("loader drops invalid, duplicate, and main-source URLs and caps extra links at six", () => {
  const main = [{ url: "https://example.org/main" }];
  const links = [
    { outlet: "Main", url: main[0].url },
    { outlet: "Insecure", url: "http://example.org/insecure" },
    { outlet: "Invalid", url: "javascript:alert(1)" },
    ...Array.from({ length: 8 }, (_, index) => ({ outlet: `Outlet ${index}`, url: `https://example.org/${index}` })),
    { outlet: "Duplicate", url: "https://example.org/0" }
  ];
  assert.deepEqual(normalizeMoreCoverage(links, main),
    Array.from({ length: 6 }, (_, index) => ({ outlet: `Outlet ${index}`, url: `https://example.org/${index}` })));
  assert.deepEqual(normalizeMoreCoverage([{ outlet: "A", url: "https://example.org/a" },
    { outlet: "Again", url: "https://example.org/a" }], main), [{ outlet: "A", url: "https://example.org/a" }]);
});
