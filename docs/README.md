# Lazurio Chat documentation

Lazurio Chat is an unofficial fork based on the T3 Code source code. It is independent of T3 Tools, Inc. and is not endorsed or maintained by that company.

Start with the [project overview and attribution](../README.md). For source work, follow the [working rules](../AGENTS.md) and [source update procedure](../UPSTREAM.md). For sensitive reports, read the [security policy](../SECURITY.md).

Upstream documentation describes the original project. Do not treat upstream download links, service addresses, installation steps, or update instructions as guidance for Lazurio Chat.

## In a Lazurio Environment

Lazurio installs Lazurio Chat in an Environment and updates it. The deployment pins the exact version, so the machine policy turns `t3 update` and the update in the app off. This holds instead of the update steps in upstream's [background service guide](./user/background-service.md).

An Environment that ran the earlier distribution, Lazurio Chat (Alpha) from [`Lazurio/t3code`](https://github.com/Lazurio/t3code), moves over by an ordinary update of its own data, and its chats stay. The move is one-way. If the new version does not start, its launcher goes back to the previous version and the data from before the update. Once the new version has started, the way is forward, to a newer release.

Links between Environments go one way: Personal to Work to Team. The server refuses every other link itself; see [link direction between environments](./internals/lazurio-link-direction.md).

The Browser panel and the agents' browser tools use the browser that the whole Environment shares, with its sign-ins; see [the Environment's browser in the panel](./internals/lazurio-environment-browser.md).

The terminal is hidden, on a computer and on a phone, and with it project scripts, which run in it. One switch for the whole Environment shows it: Settings → General → For advanced users.

On a phone the message composer has a layout of this project's own until upstream has a good one; see [the message composer on a phone](./internals/lazurio-phone-composer.md).

In Lazurio, Usage on a phone is one page: what is left of the limits and when they reset, then the tokens and the cost. The choice of environments and providers stays on a computer.

The first start after an update of a database larger than the memory reads ahead of the migration's steps; see [reading ahead of a large migration](./internals/lazurio-migration-read-ahead.md).

Report a fault in [this repository's issues](https://github.com/Lazurio/lazurio-chat/issues), without names, conversations, addresses or tokens. Vulnerabilities go through the [security policy](../SECURITY.md).

## License and trademarks

The upstream source carries the [MIT License](../LICENSE) and the notice “Copyright (c) 2026 T3 Tools Inc.” See the [upstream trademark policy](../TRADEMARK.md).
