import { T, useGT } from "gt-react";
import { CameraIcon, FileIcon, ImageIcon, KeyRoundIcon, XIcon } from "lucide-react";

import { composerFloatingLayerProps } from "~/components/chat/composerEventScope";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import styles from "./phoneComposer.module.css";

export type AttachSource = "camera" | "photos" | "files";

/** Opens the picker of one source. A browser allows it only within the tap itself. */
export function openAttachPicker(input: HTMLInputElement | null, source: AttachSource) {
  if (!input) return;
  input.accept = { camera: "image/*", photos: "image/*,video/*", files: "" }[source];
  input.multiple = source !== "camera";
  if (source === "camera") input.setAttribute("capture", "environment");
  else input.removeAttribute("capture");
  input.click();
}

/** The plus of the phone's composer. The styles turn T3's menu into a sheet from below. */
export function PhoneAttachButton({
  onOpenPicker,
  onAddSecret,
}: {
  readonly onOpenPicker: (source: AttachSource) => void;
  /** Present when the environment can keep a password out of the chat. */
  readonly onAddSecret?: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={<Button type="button" variant="ghost" size="icon-sm" aria-label={gt`Attach`} />}
      />
      <MenuPopup {...composerFloatingLayerProps}>
        <div className={styles.attach}>
          {/* The menu itself has the name of its button. */}
          <div className={styles.sheetHead} aria-hidden="true">
            <h2>{gt`Attach`}</h2>
          </div>
          <MenuItem onClick={() => onOpenPicker("camera")}>
            <CameraIcon />
            <T context="attach menu item, takes a picture">Camera</T>
          </MenuItem>
          <MenuItem onClick={() => onOpenPicker("photos")}>
            <ImageIcon />
            <T context="attach menu item, opens the phone's photos">Photos</T>
          </MenuItem>
          <MenuItem onClick={() => onOpenPicker("files")}>
            <FileIcon />
            <T context="attach menu item, opens the phone's files">Files</T>
          </MenuItem>
          {onAddSecret ? (
            <MenuItem onClick={onAddSecret}>
              <KeyRoundIcon />
              <span>
                <T context="attach menu item, adds a password or a key to the message">Secret</T>
                <small>
                  <T>A password or a key. It does not show in the chat.</T>
                </small>
              </span>
            </MenuItem>
          ) : null}
          {/* Drawn in the head. Last here, so that the arrow keys start with what to attach. */}
          <div className={styles.attachClose}>
            <MenuItem aria-label={gt`Close`}>
              <XIcon />
            </MenuItem>
          </div>
        </div>
      </MenuPopup>
    </Menu>
  );
}
