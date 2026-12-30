# The message composer on a phone

On a computer and an iPad the composer is upstream's, unchanged. On a phone it has a layout of this project's own, modelled on the ChatGPT app, because upstream's web composer is not made for a phone yet. **It is temporary: take it out once upstream has a good composer for phones.**

| State   | What it looks like                                                                                                                                                                                                                |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| At rest | One row: plus, the hint in the middle, the microphone. Without voice input, sending stays there. While work runs, Stop does. Longer text, an attachment and a question of the agent keep the composer open.                       |
| Writing | The text, and under it plus, the model with its effort, and the microphone, which sending replaces once there is something to send.                                                                                               |
| Effort  | A tap on the model opens a slider over the composer and leaves the keyboard open. The model's name above it opens the picker. A model without levels of effort opens the picker at once.                                          |
| Models  | Upstream's picker, as a sheet from below. The levels the slider has are left out. Closing it returns to the text if someone was writing.                                                                                          |
| Attach  | A tap on the plus opens a sheet from below with large rows: Camera, Photos, Files and, where the environment can keep one, Secret. Each opens its own picker of the phone. Closing it returns to the text if someone was writing. |

A phone is what `PHONE_MEDIA_QUERY` in `apps/web/src/hooks/useMediaQuery.ts` says, the same as the `phone` variant of `index.css`.

## Where it is

All of it is in `apps/web/src/lazurio`: `PhoneComposer.tsx` (the slider, the sheet's heading and end, and when to fold), `PhoneAttach.tsx` (what to attach), `phoneComposer.module.css` (the layout, through upstream's own data attributes) and `phoneComposer.browser.test.tsx`. Upstream's files only call it:

- `components/chat/ChatComposer.tsx`
  - `isComposerCollapsedMobile`: attachments and an open picker keep the composer open, and `forceExpandedOnMobile` no longer does, so a new chat rests in one row too.
  - `phoneSlot`: the microphone or sending, in the row at rest and in the footer.
  - The plus in the row at rest, `data-phone-composer-plus`.
  - `useFoldAfterPress`: upstream folds when the text loses the focus, which moves the button under a mouse before its click. Here folding waits until the press has ended.
  - `keepComposerFocus` on the footer's controls.
  - `openAttachPicker` on the file input, which asks the phone for the camera, the photos or the files.
- `components/chat/ComposerAttachmentStrip.tsx`: `ComposerAttachButton` is `PhoneAttachButton` on a phone.
- `components/chat/ComposerControlsBar.tsx`: `usePhoneModelPicker` around the picker's `onOpenChange` and `footer`, the slider beside it, and the effort always as a word.

Upstream's second row at rest, with the model, is still rendered and hidden by the styles.

## When a new upstream version comes

1. Look at upstream's composer at 390 × 844 with a touch screen. If it is good on a phone, remove ours: delete the four files, this page and its link in the [documentation index](../README.md), and take upstream's `ChatComposer.tsx`, `ComposerControlsBar.tsx` and `ComposerAttachmentStrip.tsx` for the places above. The phone's hint, "Ask anything...", is upstream's. No data is involved.
2. Otherwise run `phoneComposer.browser.test.tsx`. The styles depend on upstream's data attributes and on the order of elements in the row at rest and in the footer, so a changed layout shows there first.

What stays in the composer after the removal is described where it belongs: the [hidden permission choice](../../apps/web/src/lazurio/fullAccess.ts), the states without a usable provider and the note about a recording that was not kept.
