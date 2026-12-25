---
title: Wawona
order: 1
blurb: >-
  Rootless, portable Wayland compositor with a shared Rust core, native host
  backends, and Exact UI for platform-native interfaces.
years: 2025-present
images:
  - /wawona_slider/wawona_nested_plasma.avif
  - /wawona_slider/wawona_nested_xfce.avif
  - /wawona_slider/wawona_nested_cosmic.avif
  - /wawona_slider/wawona-macos_weston.avif
  - /wawona_slider/wawona-ios-sway_landscape.avif
  - /wawona_slider/wawona-android-sway_landscape.avif
imageAlts:
  - "Wawona nesting a KDE Plasma Linux desktop session on macOS"
  - "Wawona nesting an XFCE Linux desktop session on macOS"
  - "Wawona nesting a COSMIC Linux desktop session on macOS"
  - "Historical Wawona experiment running Weston on macOS"
  - "Wawona running sway in landscape on iOS"
  - "Wawona running sway in landscape on Android"
links:
  - label: GitHub
    href: https://github.com/Wawona/Wawona
  - label: wawona.io
    href: https://wawona.io
  - label: Wawona Ports
    href: https://github.com/Wawona/Ports
  - label: Tech Over Tea interview
    href: https://www.youtube.com/watch?v=PqGbxKLtnQg
---

Wawona is a rootless, portable Wayland compositor. Its shared Rust core composites Wayland clients. Platform-specific native backends connect the Rust core to host protocols where implemented, through Wawona's application programming interface (API) and application binary interface (ABI). Exact UI targets platform-native interfaces. Wawona now uses Rust-based build infrastructure instead of Nix.

The project targets all Apple platforms, Android and Wear OS, the web, Windows, Linux on desktop and mobile, and AsteroidOS on watches. These are development targets, not a list of released builds. See the <a href="https://wawona.io/compatibility/" target="_blank" rel="noopener noreferrer">compatibility atlas</a> for platform-specific evidence. The gallery includes earlier experiments; Weston is not bundled in current Wawona.

[Wawona Ports](https://github.com/Wawona/Ports) maintains build recipes, Darwin patches, and runtime checks for Wayland and X11 libraries and toolkits. Wawona was founded and is led by Alex Spaulding and is open source under the MIT license.

On [Tech Over Tea](https://www.youtube.com/watch?v=PqGbxKLtnQg), Alex talks about building a Wayland compositor for macOS and iOS.
