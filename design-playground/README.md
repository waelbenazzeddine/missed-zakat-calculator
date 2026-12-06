# Taharri design playground

Start the playground from the repository root.

```sh
npm run dev -- design-playground --host 127.0.0.1 --port 4174 --strictPort
```

Open [the local playground](http://127.0.0.1:4174/). Run `npm ci` first if the repository dependencies are missing. The playground uses its own Vite root and local fonts.

## Compare the studies

- Change **Specimen ground** to inspect the marks in positive and reverse. Choose a Latin wordmark and an Arabic monogram independently to try them in the preview header. Both start unselected.
- Keep the same screen and switch between **Worksheet**, **Side rail**, and **Split view**. Worksheet keeps the task in one reading column. Side rail places the steps at reading start and collapses to a top strip on mobile. Split view gives dates or the result their own space beside the evidence and stacks them on mobile.
- Use **Desktop + mobile** to compare both widths with the same composition, screen, and lettering. **العربية** previews translated content with mirrored layout. The sample dates and amounts come from `tests/browser/assisted.spec.ts`. The previews use fixed inputs and report values.
- Compare the 22-second Primary sweep and the 28-second Dark drift on the palette sheet or in the preview header. Light is static. Motion pauses offscreen and follows the browser’s reduced-motion preference.

The seven swatches use the supplied hex values. The brown specimen ground is darkened for small ivory labels, and animated preview headers use a dark overlay for text contrast. Forms, workflow controls, and financial tables use stable fills.

Archivo and Noto Sans Arabic are bundled under the SIL Open Font License. License texts are in `fonts/`.
