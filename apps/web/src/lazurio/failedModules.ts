const askAnew = (url: string): Promise<unknown> => fetch(url, { cache: "reload" });

// Safari keeps the failed answer to a `modulepreload` link, such as the gateway's 401 once the sign-in
// has expired, and uses it again even after the reload that signs the person in. Asking anew makes it
// forget that answer, also when the reload cuts the new request short.
export function forgetFailedModules(ask = askAnew): void {
  window.addEventListener(
    "error",
    ({ target }) => {
      if (!(target instanceof HTMLLinkElement) || target.rel !== "modulepreload") return;
      // Whoever imports the part reports that it is still missing.
      ask(target.href).catch(() => {});
    },
    // The error of a link does not bubble.
    true,
  );
}
