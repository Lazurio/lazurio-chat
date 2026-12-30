# Link direction between environments

This project's addition to upstream's [peer links](05_remote.md#peer-links). A link lets one environment's agents work in another with the access of whoever linked it. Lazurio environments have tiers, and links between them go one way: Personal to Work to Team. The server refuses every other link itself, so the rule holds whatever client, agent or CLI asks.

| Tier of this environment                                       | May link to                                                                          | Accepts links |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------- |
| unmanaged: no identity file                                    | any environment, as upstream                                                         | as upstream   |
| Personal                                                       | Work, or an environment that states no tier (a Work environment on an older version) | no            |
| Work                                                           | Team, and only one that states it                                                    | yes           |
| Team                                                           | none                                                                                 | yes           |
| unknown: an identity file that is unreadable or not understood | none                                                                                 | no            |

With any identity file, linking _through_ another environment is refused on both sides: a code obtained that way skips the direct sign-in that the rule relies on.

## Where the tier comes from

The host keeps `/etc/lazurio/lazurio.machine.json`; the server reads it once at startup and never writes it. Only `schema_version` (`lazurio.machine.v1`), `machine.kind` and `owner.assignment.kind` count. A missing file means unmanaged. Any other failure means unknown and is logged once with the path, never the contents. A change of tier takes effect on restart.

The descriptor states a known tier in the optional `lazurioEnvironmentTier`. A client or server that does not know a tier reads the descriptor as if it stated none.

## Where it is enforced

The rule is in [`linkDirection.ts`](../../apps/server/src/lazurio/linkDirection.ts). It comes in addition to the managed policy's `linkedEnvironments` limit and the user's setting; none of them lifts another.

- Outbound, in `peer/PeerLinks.ts`: `link` checks the target before it sends the pairing code, and `resolve`, the only place that hands out a stored link's token, checks it on every use. A link stored before the rule applied stays listed and can be unlinked, but no longer works.
- Inbound, in `auth/McpOAuth.ts` and `auth/EnvironmentAuth.ts`: registration, codes for links, their exchange, and sessions issued to links earlier. Pairing of people's own clients and approval of outside agents are unaffected.
- Through, in `peer/PeerClientPairing.ts`, on the asking and the answering side.
- Wiring, in `environment/ServerEnvironment.ts` (descriptor and capabilities), `server.ts` and `cli/environment.ts` (the layer).
- Offers, in the web app's `state/peerLinks.ts` and `components/settings/EnvironmentsMap.tsx` and in `client-runtime`'s `environmentsMap.ts`: linking back and linking through are not offered where the server would always refuse them.

Without the layer the direction defaults to unmanaged. Keep it provided wherever `PeerLinks` or `EnvironmentAuth` runs for a real environment.

## Origin and removal

Adapted from `Lazurio/t3code` at `3936b8742b0c0b8f763cd2f586d790c855c235c5`, reduced to the direction rule. Remove it when upstream can restrict which environments may link to which by a policy the host controls, or when Lazurio no longer orders its environments into tiers. Removal needs no data migration: links stored before keep their format.
