import { StarIcon } from "lucide-react";
import { createRef } from "react";
import { expect, it } from "vite-plus/test";

import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Spinner } from "~/components/ui/spinner";
import { render } from "../../../test/render";
import { iconPaths } from "./paths";

it("keeps SVG refs, labels, fill, classes and absolute stroke sizing for a favorite", async () => {
  const ref = createRef<SVGSVGElement>();
  await using screen = await render(
    <StarIcon
      ref={ref}
      size={16}
      color="gold"
      fill="currentColor"
      strokeWidth={2}
      absoluteStrokeWidth
      className="shrink-0"
      role="img"
      aria-label="Favorite"
    />,
  );
  const svg = screen.container.querySelector("svg.lucide.lucide-star.shrink-0");
  expect(svg).toBe(ref.current);
  expect(svg?.querySelector("path")?.getAttribute("d")).toBe(iconPaths.star);
  expect(svg?.getAttribute("width")).toBe("16");
  expect(svg?.getAttribute("height")).toBe("16");
  expect(svg?.getAttribute("stroke")).toBe("gold");
  expect(svg?.getAttribute("stroke-width")).toBe("3");
  expect(svg?.getAttribute("fill")).toBe("currentColor");
  expect(svg?.hasAttribute("aria-hidden")).toBe(false);
  await expect.element(screen.getByRole("img", { name: "Favorite" })).toBeVisible();
});

it("keeps the refresh animation and the accessible Lucide loading indicator distinct", async () => {
  await using screen = await render(
    <>
      <RefreshIcon refreshing />
      <Spinner />
    </>,
  );
  const refresh = screen.container.querySelector(".lucide-refresh-cw");
  expect(refresh?.querySelector("path")?.getAttribute("d")).toBe(iconPaths.refresh);
  expect(refresh?.classList.contains("motion-safe:visible-animate-spin")).toBe(true);
  await expect.element(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  expect(screen.container.querySelector(".lucide-loader-circle")).not.toBeNull();
});
