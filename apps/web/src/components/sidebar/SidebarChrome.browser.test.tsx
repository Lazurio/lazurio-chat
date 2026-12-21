import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarChromeHeader } from "./SidebarChrome";

it("keeps the app name and translates the home link's destination", async () => {
  await page.viewport(1280, 800);
  await using screen = await render(
    <SidebarProvider>
      <SidebarChromeHeader isElectron={false} />
    </SidebarProvider>,
    { locale: "fr" },
  );
  const home = screen.getByRole("link", { name: "Lazurio Chat · Accueil" });
  await expect.element(home).toBeVisible();
  await expect.element(home).toHaveTextContent("Lazurio Chat");
  await expect.element(home).toHaveAttribute("href", "/");
});
