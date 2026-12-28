# Web icons

The web client uses the drawings from [Lazurio Platform](https://github.com/Lazurio/LazurioPlatform/blob/2bec96248a7cf43d16a729a7bc1f89056911f3d0/apps/web/src/icons/paths.ts).
The 85 SVG path strings in `paths.ts` are unchanged. They come from the Chat prototype.
They are free for anyone to use under the [MIT License](./LICENSE.txt). One of them, `key`, is
Lucide's own drawing and keeps Lucide's notice in the same file. So do the shapes of the phone's
tiles in [TileIcon.tsx](../TileIcon.tsx), which come from Iconoir. The file travels with the source
and as a separate asset in the web build. The generated third-party notices still cover the
installed Lucide package.

## Resolution

The exact `lucide-react` path in [the web tsconfig](../../../tsconfig.json) applies to TypeScript,
Vite and both Vitest projects. Vite already enables `resolve.tsconfigPaths`. The bridge imports the
package's ESM entry by subpath to avoid resolving itself. Its declarations come from the same package.
The unit runner lets Node load that entry directly so resetting a module does not transform the
whole icon library again.
The mobile and desktop projects have no new alias.

- `drawings.tsx` maps canonical names to paths. Lucide renders the SVG, including its classes,
  accessibility attributes, children and ref. The default stroke is 1.65 on a 24-unit grid.
- `lucide.ts` exports those components under the package's public spellings. Explicit exports
  override the wildcard fallback. A quotation uses Lucide's quotation marks because the prototype's
  `quote` is a price quotation. The checked shield represents `ShieldCheck`. A pending approval
  keeps its unmarked shield. Loading spinners and distinct closed, merged or draft states keep
  their own drawings.
- Icons people pick for a project stay Lucide's own: [lucideIconByName.ts](../../lib/lucideIconByName.ts)
  reads the package's ESM entry. One Lazurio drawing stands for several Lucide names, so two projects
  told apart by `file` and `file-text` would look the same.
- Keep the modules free of side effects. The local package marker lets the bundler skip the rest of
  Lucide for named imports. Without it the picker can move into the startup bundle.

## Updating or removing the bridge

When updating Lucide, compare the canonical names in its `dist/esm/icons/index.js` and aliases
in `dist/esm/lucide-react.js`. Update the mapping and re-exports together. Run
`pnpm --dir apps/web exec vp test run src/lazurio/icons` and `pnpm --dir apps/web run build`.
Verify the license asset in `dist/assets`, run `node apps/web/scripts/verify-eager-chunks.ts`
and check that the full catalog stays in the lazy picker chunk.

Remove the path in the web tsconfig, the unit project's Lucide external in the Vite config,
the import in `lucideIconByName.ts` and this directory together if the client returns to the
package defaults or upstream supplies the same artwork.
