# Deploying Workbench on a VPS

## Installing from the public repository

`ShuJ0/plan-s` is public, so the installers and the files they place on the server can be read without a GitHub account:

```sh
# Docker: the server with HTTPS on your domain
curl -fsSL https://raw.githubusercontent.com/ShuJ0/plan-s/main/workbench/deploy/install.sh | sudo sh -s -- --domain maus.example.com
# Podman: rootless, as your own user
curl -fsSL https://raw.githubusercontent.com/ShuJ0/plan-s/main/workbench/deploy/podman/install.sh | sh
```

The Docker installer downloads `deploy/update.sh`, `deploy/update-runner.sh`, `deploy/box/prepare-host.sh`,
`deploy/box/compose.box.yaml`, the seccomp profile `deploy/box/profiles/seccomp-omb-home.json` and the AppArmor profile
`deploy/box/profiles/omb-home-narrow.apparmor` from the same tree: the tag of the installed version, or `main` when
that tag does not have them. The model manifest is
`main/workbench/server/model-manifest/model-manifest.json`; the app also ships a bundled copy
(`BUNDLED_MODEL_MANIFEST`) and keeps using it when the download fails.

The release side is still missing. `https://raw.githubusercontent.com/ShuJ0/plan-s/channels/stable.json` answers 404
until the first release is published and
**Promote to stable** runs once; `releases/latest` and the `ghcr.io/shuj0/workbench` image are empty until that
release exists. An install that finds no stable channel falls back to the newest release and stops at its version check
("The newest Workbench release could not be read"), changing nothing. The anonymous `curl` above and every raw file it
reads work now; the end-to-end install needs that first release and the stable promotion.

### Ubuntu 24.04 browser sandbox

Ubuntu 23.10 and later restrict unprivileged user namespaces with AppArmor, so Chrome's own sandbox cannot start inside a container or on a minimal server. Run Workbench's browser install command; it installs the libraries Chrome needs and an AppArmor profile pinned to the root-owned browser executable:

```sh
sudo openmausbot browser install --with-deps
```

The profile allows user namespaces and the mounts Chrome needs for that one executable, and nothing else. Restart Workbench after installing it. If the host still refuses the sandbox, the browser's diagnosis names the profile and the same link this page is reached from.
