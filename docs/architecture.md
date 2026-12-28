# SplitSound architecture

SplitSound has two standalone clients. The Mac menu routes applications. The Chrome action routes individual tabs. No server, shared daemon, or native messaging bridge is required. Use one owner per stream. When splitting Chrome tabs, leave Chrome on the system output in the Mac mixer.

## Repository map

| Directory | Ownership |
| --- | --- |
| [macOS/Audio](../macOS/Audio) | Core Audio process taps, private aggregates, stereo conversion, buffering and hardware output |
| [macOS/Routing](../macOS/Routing) | Application and device discovery, route lifecycle, preferences and recovery |
| [macOS/Interface](../macOS/Interface) | SwiftUI menu bar, settings, onboarding and diagnostics |
| [macOS/Configuration](../macOS/Configuration) | Bundle metadata and distribution settings |
| [chrome/src](../chrome/src) | TypeScript routing policy and browser adapter contracts |
| [chrome/extension](../chrome/extension) | Loadable Manifest V3 package, including the JavaScript version of the routing policy |
| [tests](../tests) | Deterministic routing checks and hardware validation |
| [docs](.) | Architecture, privacy, support, and release requirements |

## Audio paths

```mermaid
flowchart LR
    A[Mac app processes] --> B[Private process tap]
    B --> C[Preallocated queues]
    C --> D[Resampler and gain]
    D --> E[Selected HAL output]
    F[Chrome tab] --> G[Tab capture]
    G --> H[Offscreen Web Audio mixer]
    H --> I[Selected browser sink]
```

## Boundaries

The Mac UI issues commands to a serialized coordinator. Only that coordinator mutates live routes. It publishes value snapshots for SwiftUI. Hardware listeners signal changes, and a slower health check catches missed events. Core Audio callbacks exchange samples through bounded single-producer, single-consumer queues. They never wait for the UI, allocate memory, or perform I/O to disk or the network.

Chrome's popup requests a user-initiated capture token through the service worker. The offscreen page owns live streams and serializes mixer operations so closing the popup or restarting the worker need not end playback. The worker handles browser permissions, badges and session warnings. Settings store device suggestions separately from live state.

## Lifecycle and invariants

1. An explicit selection starts capture. Saved choices never start capture automatically.
2. Prepare a silent replacement output, validate it and then transfer gain. Keep the previous output on failure.
3. A lost output suspends its route. Discard live audio while suspended. Reconnect only to the same stable device identifier when enabled. Preserve gain and mute.
4. Treat a changed process set separately from a changed output. Refresh the tap or report that the source needs attention.
5. Restore and Quit release the selected resources. Capture loss can return audio to the default device. Never present routing as a privacy guarantee.

## Extension points

Add native device behavior in Audio and route policy in Routing. Keep view logic out of audio callbacks. For the extension, change the TypeScript policy and its shipped JavaScript together. Run the corresponding cases in tests before packaging either client. Never place credentials, provisioning material, user traces or recordings in this repository.
