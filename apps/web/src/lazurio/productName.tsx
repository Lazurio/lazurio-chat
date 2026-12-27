import * as gt from "gt-react";
import { createElement, useMemo, type ComponentProps, type ReactNode } from "react";
import { WEB_APP_BASE_NAME } from "../branding.logic";
export * from "gt-react";

declare const __UPSTREAM_REFERENCES__: string[];
const upstream = new Set(__UPSTREAM_REFERENCES__);

function name(text: string) {
  if (!text.includes("T3")) return text;
  return text.replaceAll("T3 Code", WEB_APP_BASE_NAME).replaceAll("T3-Code", "Lazurio-Chat");
}

// Only walk catalog data and message trees. Values and formatting options live outside them.
function nameTree(tree: unknown): unknown {
  if (typeof tree === "string") return name(tree);
  if (Array.isArray(tree)) return tree.map(nameTree);
  if (tree && typeof tree === "object") {
    return Object.fromEntries(Object.entries(tree).map(([key, value]) => [key, nameTree(value)]));
  }
  return tree;
}

export function nameCatalog(catalog: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(catalog).map(([key, tree]) => [key, upstream.has(key) ? tree : nameTree(tree)]),
  );
}

// English renders straight from the source. Never walk into a Var or another React element.
function nameChildren(child: ReactNode): ReactNode {
  if (Array.isArray(child)) return child.map(nameChildren);
  return typeof child === "string" && !upstream.has(child) ? name(child) : child;
}

export function T(props: ComponentProps<typeof gt.T>) {
  const children = gt.useLocale() === "en" ? nameChildren(props.children) : props.children;
  return createElement(gt.T, props, children);
}

export const mSource = ((
  message: string | gt.Msg | null | undefined,
  values?: Record<string, unknown>,
) => {
  if (typeof message === "string") return upstream.has(message) ? message : name(message);
  if (message == null || upstream.has(message.$_hash)) return gt.mSource(message, values);
  return gt.mSource({ ...message, tree: nameTree(message.tree) as gt.Msg["tree"] }, values);
}) as gt.M;

export function useMessages() {
  const resolve = gt.useMessages();
  return gt.useLocale() === "en" ? mSource : resolve;
}

export async function getMessages() {
  return gt.getLocale() === "en" ? mSource : gt.getMessages();
}

// GT 12 compiles simple tags to a site plus separate values. Other tags (including plurals)
// can use msg to split the source tree from the values before formatting it.
type CompiledTag = { $_tree: unknown; $_hash: string };
function englishTag(render: gt.GT): gt.GT {
  return ((first: gt.GTOptions | TemplateStringsArray | CompiledTag, ...holes: unknown[]) => {
    if ("$_tree" in first) {
      const site = upstream.has(first.$_hash)
        ? first
        : { ...first, $_tree: nameTree(first.$_tree) };
      return Reflect.apply(render, undefined, [site, ...holes]);
    }
    if ("raw" in first) return mSource(Reflect.apply(gt.msg, undefined, [first, ...holes]));
    return (strings: TemplateStringsArray, ...values: unknown[]) =>
      mSource(Reflect.apply(gt.msg(first), undefined, [strings, ...values]));
  }) as gt.GT;
}

export function useGT() {
  const render = gt.useGT();
  const locale = gt.useLocale();
  return useMemo(() => (locale === "en" ? englishTag(render) : render), [locale, render]);
}
