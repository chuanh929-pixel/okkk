# ASX — Ziga + Pikafish iOS ARM64 build kit

This kit builds a native ARM64 iOS framework from the official Pikafish C++ source, adds a Cocos2d-JS Objective-C reflection adapter, inserts the framework load command into the supplied Ziga executable, and emits an **unsigned IPA** for the owner's own signing workflow.

## Input included

- `input/Ziga.ipa` — the IPA supplied for this conversation.
- Expected bundle layout: `Payload/Ziga.app/Ziga` and `Payload/Ziga.app/src/game.js`.
- Expected bundle ID: `com.zigavn.ctcu`.
- The uploaded executable was inspected in this workspace as Mach-O arm64 with `cryptid = 0` (decrypted). The GitHub workflow checks this again before patching.

Keep the GitHub repository **private** because it contains the uploaded IPA.

## Build from iPhone using GitHub Actions

1. Download and extract this ZIP.
2. Create a **private** repository on GitHub.
3. Upload the source folders and files to the repository root, preserving the directory layout. For a browser-only upload, do **not** upload the 29 MB `input/Ziga.ipa` as a normal repository file (GitHub's web uploader may reject files over 25 MB).
4. In the private repository, create a GitHub Release with tag `ziga-input` and attach the supplied IPA as an asset named exactly `Ziga.ipa`. The workflow downloads this asset automatically. If you use Git push instead, you may commit `input/Ziga.ipa` directly and skip the Release asset.
5. Open the repository's **Actions** tab.
6. Select **Build Ziga + Pikafish (iOS ARM64)** and press **Run workflow**. Keep the release tag as `ziga-input`, unless you used another tag.
7. Wait for the macOS runner. Download the artifact named `Ziga-ASX-Pikafish-iOS-ARM64`.
8. Inside the artifact, use `Ziga-ASX-Pikafish-unsigned.ipa` and sign it with your own iOS signing/sideloading tool (for example, Sideloadly or AltStore). The artifact is deliberately unsigned; the old app signature is invalidated by Mach-O modification.

No GitHub secrets are needed for an unsigned build. The workflow does not upload the IPA anywhere outside the private repository and its Actions artifact.

## What the workflow builds

- `PikafishBridge.framework/PikafishBridge`: iOS arm64 dynamic framework.
- `PikafishBridge.framework/pikafish.nnue`: upstream NNUE network, colocated with the framework executable so Pikafish can resolve its default network.
- `ASXPikafishBridge`: Objective-C class exposing `startEngine`, `sendCommand:`, `pollOutput`, and `stopEngine` to Cocos2d-JS reflection.
- `asx_pikafish_native_adapter.js`: adapts the native UCI stream to `ASX_PIKAFISH.analyze(fen, depth, multiPV, callback)`.
- The floating Cocos overlay and FEN conversion already present in the previous integration kit.
- A Mach-O `LC_LOAD_DYLIB` entry for `@rpath/PikafishBridge.framework/PikafishBridge`.

## Build target and compatibility

- Native target: `arm64-apple-ios15.0`.
- Engine profile: upstream `apple-silicon` architecture selection (Apple Clang `-arch arm64`) with `dotprod=no` for baseline ARM64 compatibility. This is a device ARM64 build, not a simulator binary.
- The build uses the official Pikafish Makefile and its `net` target; it does not substitute another engine.
- The UCI loop runs on a worker thread. Standard input/output stream buffers are redirected while the engine loop is active; the JS thread polls output every 100 ms. The adapter waits for `uciok`, points `EvalFile` at the framework-bundled NNUE file, waits for `readyok`, and only then starts analysis.

## Verification boundaries

The current workspace is Linux and has no Xcode/iOS SDK, so it cannot execute the macOS workflow. The source kit and workflow are prepared, but the resulting iOS framework, iOS app launch, engine startup, NNUE load, and live board integration remain **unverified until the GitHub Actions run and device test complete**.

The packager aborts if the target executable is FairPlay-encrypted, if the expected Ziga bundle paths are absent, or if `insert_dylib` cannot add the load command. It does not claim that every modified third-party app will pass iOS runtime checks.

## GPL-3.0

Pikafish is GPL-3.0. The workflow records the exact upstream commit, includes the upstream source archive and local source patch in the Actions artifact, and places the upstream license/authors files in the framework. If you redistribute the modified app or engine, provide the corresponding source and comply with GPL-3.0 terms.

- Official engine: https://github.com/official-pikafish/Pikafish
- UCI protocol documentation: https://github.com/official-pikafish/Pikafish/wiki/UCI-%26-Commands
- License: https://github.com/official-pikafish/Pikafish/blob/master/Copying.txt

## Files

- `.github/workflows/build-ziga-ios.yml` — macOS GitHub Actions workflow.
- `scripts/build_ios_framework.sh` — upstream source patch, iOS ARM64 compile, static archive, framework link.
- `scripts/patch_ipa.py` — injects framework and JS adapter into Ziga IPA.
- `native/ASXPikafishBridge.mm` — UCI stream bridge.
- `js/asx_pikafish_native_adapter.js` — JSB reflection/UCI adapter.
- `js/asx_pikafish_overlay.js` — floating analysis panel and board-to-FEN conversion.
