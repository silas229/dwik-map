import { expect, it } from "vitest";
import { latest, normalizePropertyExpression } from "@maplibre/maplibre-gl-style-spec";
import style from "./style.json";

it("keeps the glow underneath land instead of on land borders", () => {
  const land = style.layers.findIndex(layer => layer.id === "dwik-land");
  const glow = style.layers.findIndex(layer => layer.id === "coastline-glow");
  const borders = style.layers.findIndex(layer => layer.id === "dwik-borders");
  expect(glow).toBeGreaterThanOrEqual(0);
  expect(glow).toBeLessThan(land);
  expect(land).toBeLessThan(borders);
  expect(style.layers.some(layer => layer.id === "dwik-borders-glow")).toBe(false);
});

it("visibly increases the rendered border width while keeping it bounded", () => {
  const layer = style.layers.find(layer => layer.id === "dwik-borders")!;
  const width = layer.paint["line-width"] as { type: "exponential"; stops: [number, number][] };
  const expression = normalizePropertyExpression(width, latest.paint_line["line-width"]);
  const at = (zoom: number): number => expression.evaluate({ zoom });
  expect(at(7) - at(4)).toBeGreaterThanOrEqual(1);
  expect(at(10)).toBeGreaterThan(at(7));
  expect(at(20)).toBeLessThanOrEqual(6);
});
