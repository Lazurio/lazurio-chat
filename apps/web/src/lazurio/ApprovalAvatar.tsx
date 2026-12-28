import type { PullRequestActor } from "@t3tools/contracts/pullRequest";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { personName } from "./approvals.logic";

const hues = [262, 290, 315, 345, 20, 160, 190, 230];

function avatarHue(login: string) {
  let hash = 7;
  for (const ch of login.toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hues[(Math.imul(hash ^ (hash >>> 15), 39) >>> 13) % hues.length];
}

function initials(name: string) {
  const words = name.split(/\s+/);
  const first = [...(words[0] || "?")];
  const last = words.at(-1) ?? "";
  return (
    words.length === 1
      ? first.slice(0, 2).join("")
      : first
          .slice(0, 1)
          .concat([...last].slice(0, 1))
          .join("")
  ).toUpperCase();
}

export function ApprovalAvatar({
  actor,
  small = false,
}: {
  actor: PullRequestActor | null;
  small?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = actor?.avatarUrl;
  const size = small ? "size-6 text-2xs" : "size-8 text-xs";
  if (url && url !== failed) {
    return (
      <img
        alt=""
        src={url}
        loading="lazy"
        className={cn("shrink-0 rounded-full object-cover", size)}
        onError={() => setFailed(url)}
      />
    );
  }
  const hue = avatarHue(actor?.login ?? "ghost");
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full leading-none font-medium select-none",
        size,
      )}
      style={{
        backgroundColor: `light-dark(oklch(0.92 0.06 ${hue}), oklch(0.38 0.1 ${hue}))`,
        color: `light-dark(oklch(0.38 0.1 ${hue}), oklch(0.92 0.06 ${hue}))`,
      }}
    >
      {initials(personName(actor))}
    </span>
  );
}
